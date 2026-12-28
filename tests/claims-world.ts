/**
 * A project, its tracker, sb, and a code host for `claims` and `release`:
 * git is real (a bare origin and dated commits), everything else is a table
 * the test fills in. A call nobody expects fails the test, so nothing here
 * can reach a tracker.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { encode } from "@toon-format/toon";
import { createTeamWork } from "../src/index.ts";
import { type Runner, type RunResult, spawnRunner } from "../src/ttt.ts";
import { capsToon, loadPi } from "./helpers.ts";

export const DAY = 24 * 3600_000;
export const NOW = Date.parse("2026-12-24T12:00:00Z");
export const ago = (days: number) => new Date(NOW - days * DAY).toISOString();
export const FEATURES = ["show-toon", "handoff", "comment-read", "json", "work-store", "create-item"];

export interface FakeTicket {
	id: string;
	status: string;
	title?: string;
	assignees?: string[];
	description?: string;
	parent?: string;
	/** Days since each comment. */
	notes?: number[];
	handoffs?: Record<string, unknown>[];
}

type Owner = Record<string, unknown>;
export interface SbState {
	owners: Record<string, Record<string, unknown>>;
	items: Record<string, unknown>[] | "down";
	/** What a second question about the ticket answers, when it differs. */
	later?: Record<string, Record<string, unknown>>;
	down?: boolean;
	/** An sb from before `owner --here`, which refuses the option. */
	old?: boolean;
	/** Another device, asked as sb's holder asks it: an answer after five seconds, kept as it was given for fifteen, so many tickets a minute. */
	box?: Box;
}
export interface Box {
	limit: number;
	/** The tickets a main there works on. */
	holds?: string[];
	/** It is offline: nothing is ever answered. */
	silent?: boolean;
	/** How long one call of sb's CLI takes. */
	callMs?: number;
}

export const main = (over: Owner = {}): Owner => ({ kind: "main", relation: "doing", match: "ticket", session: "other", name: "other main", state: "idle", evidence: [{ source: "todo", todo: 4 }], ...over });
/** The local store's record of the user's own claim at the source: nobody's session. */
export const userClaim = (item = "p_userclaim22"): Owner => ({ kind: "pool", relation: "claimed", match: "ticket", item, evidence: [{ source: "pool", state: "claimed" }] });

/** That record as sb's pool lists it: held by a person at the source. */
export const userRecord = (ticket: string, item = "p_userclaim22") => ({ v: 1, id: item, state: "claimed", holder: { kind: "user", user: "me" }, task: { subject: `${ticket}: work`, metadata: { ticket } }, history: [] });

/** An item sb gave back `days` ago. */
export function givenBack(ticket: string, days: number, over: Record<string, unknown> = {}): Record<string, unknown> {
	const at = NOW - days * DAY;
	return {
		v: 1, id: "p_givenback22", state: "open", movedUid: "t_givenback22", task: { subject: `${ticket}: work`, metadata: { ticket } }, posted: { by: "session:old", at },
		history: [{ at, what: "posted", by: "session:old", why: "given back by sb: no answer and no change for a day after it asked" }], ...over,
	};
}

export function git(cwd: string, args: string[], at?: string): string {
	const who = { GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };
	return execFileSync("git", ["-c", "protocol.file.allow=always", ...args], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, ...who, ...(at ? { GIT_AUTHOR_DATE: at, GIT_COMMITTER_DATE: at } : {}) } }).trim();
}

/** A clone with a bare origin; `branch` pushes one with a commit of `days` ago and drops every local trace of it. */
export function project() {
	const root = realpathSync(mkdtempSync(join(tmpdir(), "team-work-claims-")));
	const make = (name: string) => {
		const origin = join(root, `${name}.git`), work = join(root, name);
		git(root, ["init", "-q", "--bare", "-b", "main", origin]);
		git(root, ["clone", "-q", origin, work]);
		git(work, ["commit", "-q", "--allow-empty", "-m", "base"], ago(100));
		git(work, ["push", "-q", "origin", "HEAD:refs/heads/main"]);
		const branch = (ref: string, days: number, keep: "remote" | "local" | "both" = "remote") => {
			git(work, ["checkout", "-q", "--detach", "origin/main"]);
			git(work, ["commit", "-q", "--allow-empty", "-m", ref], ago(days));
			if (keep !== "remote") git(work, ["branch", "-f", ref]);
			if (keep !== "local") {
				git(work, ["push", "-q", "origin", `HEAD:refs/heads/${ref}`]);
				git(work, ["update-ref", "-d", `refs/remotes/origin/${ref}`]);
			}
			git(work, ["checkout", "-q", "--detach", "origin/main"]);
		};
		return { origin, work, branch };
	};
	return { root, make, ...make("work") };
}

/** A second remote of the clone, someone's fork, with one branch of `days` ago that was fetched or not. */
export function fork(repo: ReturnType<typeof project>, ref: string, days: number, fetched: boolean) {
	const other = repo.make("fork");
	other.branch(ref, days);
	git(repo.work, ["remote", "add", "fork", other.origin]);
	if (fetched) git(repo.work, ["fetch", "-q", "fork"]);
	return other;
}

/** A submodule and a linked worktree of the project, whose own clone of it has a commit nobody pushed. */
export function clones(repo: ReturnType<typeof project>, ref: string, days: number) {
	const app = repo.make("app"), linked = join(repo.root, "linked");
	git(repo.work, ["submodule", "add", "-q", app.origin, "apps/app"]);
	git(repo.work, ["commit", "-qm", "app"], ago(90));
	git(repo.work, ["worktree", "add", "-q", "--detach", linked]);
	git(linked, ["submodule", "update", "-q", "--init"]);
	git(join(linked, "apps/app"), ["commit", "-q", "--allow-empty", "-m", ref], ago(days));
	git(join(linked, "apps/app"), ["branch", ref]);
	return { app, linked };
}

export interface WorldOptions {
	tickets?: FakeTicket[];
	sb?: Partial<SbState> | "none";
	features?: string[];
	source?: string;
	config?: Record<string, unknown>;
	/** A refusal of one `ttt` command, by its first word. */
	fail?: Record<string, RunResult>;
	/** Open requests by branch, as gh or glab print them. */
	requests?: Record<string, unknown[]>;
	git?: ReturnType<typeof project>;
}

const ok = (stdout = ""): RunResult => ({ code: 0, stdout, stderr: "" });

export function world(options: WorldOptions = {}) {
	const repo = options.git ?? project();
	const tickets = new Map((options.tickets ?? []).map((t) => [t.id, { ...t }]));
	const state: SbState = { owners: {}, items: [], ...(options.sb === "none" ? {} : options.sb) };
	state.owners = { ...state.owners };
	const ttt = join(repo.work, ".ttt");
	mkdirSync(ttt, { recursive: true });
	const users = { me: { id: "u-1", email: "me@example.com", displayName: "Me" } };
	writeFileSync(join(ttt, "config.toon"), encode({ source: { type: options.source ?? "linear" }, teams: { mp: { id: "MP" } }, users, current_cycle: { id: "c", name: "Cycle" } }));
	writeFileSync(join(ttt, "local.toon"), encode({ current_user: "me", team: "mp" }));
	const agentDir = join(repo.root, "agent");
	const sbRoot = join(agentDir, "npm", "node_modules", "pi-straw-boss"), cli = join(sbRoot, "dist", "server", "cli.mjs");
	if (options.sb !== "none") {
		for (const dir of ["src", join("dist", "server")]) mkdirSync(join(sbRoot, dir), { recursive: true });
		writeFileSync(join(sbRoot, "package.json"), JSON.stringify({ name: "pi-straw-boss", version: "0.187.0" }));
		writeFileSync(cli, "");
	}
	const calls: string[][] = [], gits: string[][] = [], slept: number[] = [], asked = new Map<string, number>();
	let passed = 0;
	const now = () => NOW + passed, sent: { id: string; at: number; held: boolean }[] = [];
	/** What sb says of the box for one ticket, by the rules of its holder (src/link/holdowner.ts). */
	const boxSays = (box: Box, id: string): Record<string, unknown> => {
		const why = (w: string) => ({ unknown: [{ device: "box-2", why: w }] });
		let last = sent.findLast((s) => s.id === id && now() - s.at < 15_000);
		if (!last) {
			if (sent.filter((s) => now() - s.at < 60_000).length >= box.limit) return why("rate limited");
			sent.push((last = { id, at: now(), held: box.holds?.includes(id) ?? false }));
		}
		if (now() - last.at < 5000) return why("pending");
		return box.silent ? why("no answer") : { peers: [last.held ? { device: "box-2", hit: true, name: "m", relation: "doing" } : { device: "box-2", hit: false }] };
	};
	/** Runs before a ttt or sb call is answered, to change the world under the action. */
	const hooks: { before?: (argv: string[]) => void; /** Runs as the action begins to wait. */ sleeping?: (ms: number) => void } = {};
	const envelope = (command: string, data: unknown) => ok(JSON.stringify({ v: 1, command, ok: true, data }));

	const runner: Runner = async (bin, argv, run) => {
		run.signal?.throwIfAborted();
		if (bin === "git") gits.push(argv);
		if (bin === "git") return spawnRunner("git", ["-c", "protocol.file.allow=always", ...argv], run);
		const line = argv[0] === cli ? ["sb", ...argv.slice(1)] : bin === "gh" || bin === "glab" ? [bin, ...argv] : argv;
		hooks.before?.(line);
		calls.push(line);
		if (line[0] === "sb") {
			if (state.down) return { code: 1, stdout: "", stderr: "no sb server is running" };
			if (line[1] === "pool") return state.items === "down" ? { code: 1, stdout: "", stderr: "x" } : ok(JSON.stringify(state.items));
			const id = line[2]!, here = line.includes("--here");
			if (here && state.old) return { code: 2, stdout: "", stderr: "unknown option --here" };
			passed += state.box?.callMs ?? 0;
			const n = (asked.get(id) ?? 0) + (here ? 0 : 1);
			asked.set(id, n);
			const { peers, unknown, ...own } = (n > 1 ? state.later?.[id] : undefined) ?? state.owners[id] ?? {};
			const others = here ? {} : state.box ? boxSays(state.box, id) : { ...(peers ? { peers } : {}), ...(unknown ? { unknown } : {}) };
			return ok(JSON.stringify({ ticket: id, at: new Date(now()).toISOString(), conflict: false, owners: [], ...own, ...others }));
		}
		if (bin === "gh" || bin === "glab") {
			const branch = argv[argv.indexOf(bin === "gh" ? "--head" : "--source-branch") + 1]!;
			const found = options.requests?.[branch];
			return found ? ok(JSON.stringify(found)) : { code: 1, stdout: "", stderr: "not logged in" };
		}
		const failed = options.fail?.[argv[0]!];
		if (failed) return failed;
		switch (argv[0]) {
			case "--version": return ok("team-toon-tack v4.2.1\n");
			case "capabilities": return ok(capsToon({ ttt: "4.2.1", features: options.features ?? FEATURES, ...(options.source === "itsaplan" ? { sources: ["itsaplan"] } : {}), workspace: { source: options.source ?? "linear", capabilities: { priorities: true } } }));
			case "config":
				if (argv[1] === "paths") return ok(JSON.stringify(Object.fromEntries(["project.toon", "config.toon", "local.toon", ".env", "cache.toon", "cycle.toon"].map((f) => [f === ".env" ? "env" : f.split(".")[0], join(ttt, f)]))));
				return envelope("config show", { source: options.source ?? "linear", team: "mp", teams: ["mp"], currentUser: "me", statusSource: "remote", statusTransitions: { todo: ["Todo", "Ready"], in_progress: "In Progress", testing: "In Review", done: "Done" }, ...options.config });
			case "sync": return ok("synced");
			case "comments": return ok(encode({ ticket: argv[1], comments: [] }));
			case "claim": return ok(`Claimed ${argv[1]}`);
			case "order": return ok("");
			case "show": {
				if (argv.includes("--toon")) {
					const t = tickets.get(argv[1]!);
					if (!t) return { code: 7, stdout: "", stderr: `${argv[1]} not found` };
					return ok(encode({
						ticket: { id: t.id, title: t.title ?? "Page", status: t.status, state: t.status === "Done" ? "closed" : "open", labels: [], assignees: t.assignees ?? ["me@example.com"], url: "", description: t.description ?? "" },
						comments: (t.notes ?? []).map((days, i) => ({ id: `c${i}`, user: "me", createdAt: ago(days), body: "note" })), handoffs: t.handoffs ?? [],
					}));
				}
				const status = argv[argv.indexOf("--status") + 1]!;
				const found = [...tickets.values()].filter((t) => t.status.includes(status));
				return envelope("show", { remote: true, count: found.length, tickets: found.map((t) => ({ id: t.id, title: t.title ?? "Page", status: t.status, localStatus: "pending", labels: [], priority: 0, ...(t.parent ? { parentIssueId: t.parent } : {}) })) });
			}
			case "status": {
				const t = tickets.get(argv[1]!)!, from = t.status;
				t.status = "Todo";
				return envelope("status", { ticket: { id: t.id, status: "Todo" }, set: "todo", changed: { localStatus: null, status: from === "Todo" ? null : { from, to: "Todo" } } });
			}
			default: throw Error(`unexpected ${basename(bin)} ${argv.join(" ")}`);
		}
	};
	const env: NodeJS.ProcessEnv = { PATH: process.env.PATH, HOME: join(repo.root, "home"), TTT_BIN: "ttt", PI_CODING_AGENT_DIR: agentDir };
	const extension = createTeamWork({ runner, env, now, sleep: async (ms, signal) => {
		hooks.sleeping?.(ms);
		signal?.throwIfAborted();
		slept.push(ms);
		passed += ms;
	} });
	const pi = loadPi(env, extension, options.sb === "none" ? [] : [{ name: "board_read", path: join(sbRoot, "src", "index.ts") }]);
	return {
		repo, pi, calls, gits, state, tickets, hooks, slept, agentDir, sent,
		/** How long the action took on its own clock. */
		took: () => passed,
		call: (params: Record<string, unknown>, ui: { branch?: Record<string, unknown>[]; signal?: AbortSignal } = {}) => pi.call(params, { cwd: repo.work, ...ui }),
		/** The calls that change something at the source. */
		writes: () => calls.filter(([a, b]) => a !== "sb" && !["show", "capabilities", "--version", "config", "comments", "sync", "gh", "glab"].includes(a!) && !(a === "order" && b === "list")),
	};
}
