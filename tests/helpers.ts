import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { ExtensionAPI, ExtensionToolContext, ToolDefinition } from "@earendil-works/pi-coding-agent";
import { encode } from "@toon-format/toon";
import { createTeamWork } from "../src/index.ts";
import { type Runner, spawnRunner } from "../src/ttt.ts";
import "./temp.ts";

export const FIXTURES = fileURLToPath(new URL("./fixtures/", import.meta.url));
export const FAKE_TTT = join(FIXTURES, "fake-ttt.mjs");

export interface Rule {
	match: string[];
	stdout?: string;
	stderr?: string;
	code?: number;
}

export interface Call {
	argv: string[];
	cwd: string;
	sbVars: string[];
	toonDir: string | null;
	linearToonDir: string | null;
}

export function capsToon(overrides: Record<string, unknown> = {}): string {
	return encode({
		ttt: "3.18.0",
		features: ["capabilities", "show-toon", "comment-file", "handoff"],
		sources: ["linear", "trello", "local", "github", "gitlab"],
		workspace: {
			source: "github",
			name: "GitHub",
			project: "wayne930242/skald",
			key: "SKALD",
			auth: "cli",
			capabilities: { claims: true, reviews: true, cancels: true },
		},
		...overrides,
	});
}

export const CAPS: Rule = { match: ["capabilities", "--toon"], stdout: capsToon() };

export interface TicketFields {
	priority?: number;
	id?: string;
	title?: string;
	status?: string;
	state?: string;
	assignees?: string[];
	localStatus?: string;
	description?: string;
}

/** A `ttt show <id> --remote --toon` document as ttt prints it. */
export function showToon(ticket: TicketFields = {}, handoffs: Record<string, unknown>[] = []): string {
	return encode({
		ticket: {
			id: ticket.id ?? "SKALD-42",
			title: ticket.title ?? "Fix the dice roller",
			status: ticket.status ?? "Open",
			state: ticket.state ?? "open",
			...(ticket.priority !== undefined ? { priority: ticket.priority } : {}),
			labels: [],
			assignees: ticket.assignees ?? [],
			url: "https://github.com/wayne930242/skald/issues/42",
			...(ticket.localStatus ? { localStatus: ticket.localStatus } : {}),
			description: ticket.description ?? "The roller drops modifiers.",
		},
		comments: [],
		handoffs,
	});
}

export function handoffBlock(fields: Record<string, unknown> = {}): Record<string, unknown> {
	return {
		ticket: "SKALD-42",
		by: "wayne930242",
		at: "2026-11-30T10:00:00+08:00",
		branch: "feat/skald-42",
		head: "2b3c4d5e",
		tests: [],
		blockers: [],
		next: "Merge after the boss reads the preview",
		...fields,
	};
}

export interface Fake {
	dir: string;
	/** A private agent dir, so the decision record never touches the real one. */
	agentDir: string;
	env: NodeJS.ProcessEnv;
	calls(): Call[];
	/** The calls other than the capability check and the version probe. */
	work(): string[][];
}

export function fakeTtt(rules: Rule[], extraEnv: NodeJS.ProcessEnv = {}): Fake {
	const dir = mkdtempSync(join(tmpdir(), "fake-ttt-"));
	writeFileSync(join(dir, "rules.json"), JSON.stringify(rules));
	writeFileSync(join(dir, "calls.jsonl"), "");
	const calls = () =>
		readFileSync(join(dir, "calls.jsonl"), "utf8")
			.split("\n")
			.filter(Boolean)
			.map((line) => JSON.parse(line) as Call);
	const agentDir = mkdtempSync(join(tmpdir(), "team-work-agent-"));
	return {
		dir,
		agentDir,
		env: { PATH: process.env.PATH, HOME: process.env.HOME, TTT_BIN: FAKE_TTT, FAKE_TTT_DIR: dir, PI_CODING_AGENT_DIR: agentDir, ...extraEnv },
		calls,
		work: () =>
			calls()
				.map((c) => c.argv)
				.filter((argv) => argv[0] !== "capabilities" && !(argv.length === 1 && argv[0] === "--version")),
	};
}

/** Runs gh and glab as the fake too, with the program name as argv[0], so rules match ["gh", "label", "list"]. */
export const routingRunner: Runner = (bin, args, options) =>
	bin === "gh" || bin === "glab" ? spawnRunner(FAKE_TTT, [bin, ...args], options) : spawnRunner(bin, args, options);

export interface FiredCtx {
	cwd: string;
	hasUI?: boolean;
	sessionId?: string;
	branch?: Record<string, unknown>[];
}

/** A tool another extension registered, as far as pi tells: its name and the file it came from. */
export interface OtherTool {
	name: string;
	path: string;
}

export interface Fired {
	sections: Record<string, string>;
	result: { message?: { customType: string; content: string; display: boolean } } | undefined;
	status: Record<string, string | undefined>;
}

export interface Pi {
	on(channel: string, fn: (payload: Record<string, unknown>) => void): void;
	emit(channel: string, payload: Record<string, unknown>): void;
	tool: ToolDefinition;
	/** Every event subscription the extension made. */
	subscriptions: string[];
	/** Fires before_agent_start as pi does, with fresh or given prompt sections. */
	beforeAgentStart(ctx: FiredCtx, options?: { messageType?: "user" | "custom"; sections?: Record<string, string> }): Promise<Fired>;
	tools: string[];
	/** Runs the tool once, as pi does. */
	call(params: Record<string, unknown>, ui?: UiSetup): Promise<{ text: string; details: Record<string, unknown> }>;
	confirms: { title: string; message: string }[];
}

export interface UiSetup {
	hasUI?: boolean;
	answer?: boolean;
	cwd?: string;
	/** The session's entries so far. */
	branch?: Record<string, unknown>[];
	/** Runs while the confirmation is open, between planning and running: to change files under setup's feet. */
	duringConfirm?: () => void;
	/** The call's abort signal, as pi gives it. */
	signal?: AbortSignal;
}

/** Loads the extension against a minimal pi that records what it registers. */
export function loadPi(env: NodeJS.ProcessEnv, extension = createTeamWork({ env }), others: OtherTool[] = []): Pi {
	const subscriptions: string[] = [];
	const tools: ToolDefinition[] = [];
	const confirms: { title: string; message: string }[] = [];
	const handlers = new Map<string, ((event: unknown, ctx: unknown) => unknown)[]>();
	const record = (kind: string) => (name: string) => subscriptions.push(`${kind}:${name}`);
	const listeners = new Map<string, Set<(p: Record<string, unknown>) => void>>();
	const bus = {
		on(name: string, fn: (p: Record<string, unknown>) => void) {
			const subs = listeners.get(name) ?? new Set();
			subs.add(fn); listeners.set(name, subs);
			return () => subs.delete(fn);
		},
		emit(name: string, payload: Record<string, unknown>) { for (const fn of listeners.get(name) ?? []) fn(payload); },
	};
	const pi = {
		registerTool: (definition: ToolDefinition) => tools.push(definition),
		getAllTools: () => others.map(({ name, path }) => ({ name, sourceInfo: { path, source: path, scope: "user", origin: "package" } })),
		on: (name: string, handler: (event: unknown, ctx: unknown) => unknown) => {
			subscriptions.push(`on:${name}`);
			handlers.set(name, [...(handlers.get(name) ?? []), handler]);
		},
		events: { on(name: string, fn: (p: Record<string, unknown>) => void) { record("events.on")(name); return bus.on(name, fn); }, emit: bus.emit },
		registerCommand: record("command"),
		registerShortcut: record("shortcut"),
		registerFlag: record("flag"),
		registerMessageRenderer: record("renderer"),
	} as unknown as ExtensionAPI;
	extension(pi);
	const tool = tools[0];
	assert.ok(tool, "the extension registered no tool");
	return {
		tool,
		on: bus.on,
		emit: bus.emit,
		subscriptions,
		tools: tools.map((t) => t.name),
		confirms,
		async beforeAgentStart(fired, options = {}) {
			const sections = { ...(options.sections ?? {}) };
			const status: Record<string, string | undefined> = {};
			const event = { type: "before_agent_start", messageType: options.messageType ?? "user", prompt: "hi", systemPrompt: "", systemPromptOptions: { sections } };
			const ctx = {
				cwd: fired.cwd,
				hasUI: fired.hasUI ?? true,
				ui: { setStatus: (key: string, text: string | undefined) => void (status[key] = text), notify: () => {} },
				sessionManager: { getSessionId: () => fired.sessionId ?? "session-1", getBranch: () => fired.branch ?? [] },
			};
			let result: Fired["result"];
			for (const handler of handlers.get("before_agent_start") ?? []) {
				result = ((await handler(event, ctx)) as Fired["result"]) ?? result;
			}
			return { sections, result, status };
		},
		async call(params, ui = {}) {
			const ctx = {
				cwd: ui.cwd ?? tmpdir(),
				sessionManager: { getSessionId: () => "session-1", getBranch: () => ui.branch ?? [] },
				hasUI: ui.hasUI ?? true,
				ui: {
					confirm: async (title: string, message: string) => {
						confirms.push({ title, message });
						ui.duringConfirm?.();
						return ui.answer ?? false;
					},
					notify: () => {},
				},
			} as unknown as ExtensionToolContext;
			const result = await tool.execute("call-1", params as never, ui.signal, undefined, ctx);
			const first = result.content[0];
			return { text: first?.type === "text" ? first.text : "", details: result.details as Record<string, unknown> };
		},
	};
}

/** A clone with a bare origin, one pushed branch, and helpers to move it. */
export function gitRepo(branch = "feat/skald-42") {
	const root = mkdtempSync(join(tmpdir(), "team-work-git-"));
	const origin = join(root, "origin.git");
	const work = join(root, "work");
	const git = (cwd: string, ...args: string[]) =>
		execFileSync("git", args, {
			cwd,
			encoding: "utf8",
			stdio: ["ignore", "pipe", "pipe"],
			env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" },
		}).trim();
	git(root, "init", "-q", "--bare", origin);
	git(root, "clone", "-q", origin, work);
	const commit = (name: string) => {
		writeFileSync(join(work, name), name);
		git(work, "add", name);
		git(work, "commit", "-q", "-m", name);
		return git(work, "rev-parse", "HEAD");
	};
	commit("base");
	git(work, "checkout", "-q", "-b", branch);
	return {
		root,
		work,
		git,
		commit,
		push: (force = false) => git(work, "push", "-q", ...(force ? ["--force"] : []), "origin", `HEAD:refs/heads/${branch}`),
	};
}
