/**
 * Runs ttt (team-toon-tack) and checks, once per workspace, that the
 * installed ttt offers the machine interface the actions use. Nothing here
 * calls a tracker's API: every read and write goes through ttt.
 */

import { execFile } from "node:child_process";
import { decode } from "@toon-format/toon";

export const REQUIRED_TTT = "3.18.0";
export const REQUIRED_FEATURES = ["show-toon", "handoff"] as const;
export const UPGRADE = `npm i -g team-toon-tack@^${REQUIRED_TTT}`;

/** A refusal the agent should read and act on; nothing was written past the step it names. */
export class TeamWorkRefusal extends Error {
	constructor(message: string) {
		super(message);
		this.name = "TeamWorkRefusal";
	}
}

export interface RunResult {
	code: number;
	stdout: string;
	stderr: string;
}

export interface RunOptions {
	cwd: string;
	env: NodeJS.ProcessEnv;
	signal?: AbortSignal;
}

export type Runner = (bin: string, args: string[], options: RunOptions) => Promise<RunResult>;

const TIMEOUT_MS = 180_000;

/** Runs a program without a shell and with stdin closed, so nothing can wait on a prompt. */
export const spawnRunner: Runner = (bin, args, { cwd, env, signal }) =>
	new Promise((resolve, reject) => {
		const child = execFile(
			bin,
			args,
			{ cwd, env, signal, timeout: TIMEOUT_MS, maxBuffer: 32 * 1024 * 1024, encoding: "utf8" },
			(error, stdout, stderr) => {
				if (error && typeof error.code !== "number") {
					if (error.code === "ENOENT") reject(new TeamWorkRefusal(`${bin} was not found.`));
					else if (error.killed) reject(new TeamWorkRefusal(`${bin} ${args[0] ?? ""} did not finish within ${TIMEOUT_MS / 1000} s.`));
					else reject(error);
					return;
				}
				resolve({ code: error ? Number(error.code) : 0, stdout, stderr });
			},
		);
		child.stdin?.end();
	});

export interface Workspace {
	source: string;
	name?: string;
	project?: string;
	key?: string;
	auth?: string;
	capabilities: Record<string, boolean>;
}

export interface Capabilities {
	ttt: string;
	features: string[];
	sources: string[];
	workspace: Workspace | null;
}

/** The output of a failed run, for a refusal: stderr first, stdout when stderr is empty. */
export function outputOf(result: RunResult): string {
	const text = (result.stderr.trim() || result.stdout.trim()).replace(/^Error:\s*/, "");
	return text || `exit ${result.code}`;
}

/** -1, 0, or 1. A prerelease sorts before its release; missing parts are 0. */
export function compareVersions(a: string, b: string): number {
	const parse = (v: string) => {
		const [core = "", pre] = v.trim().replace(/^v/, "").split("-", 2);
		const nums = core.split(".").map((n) => Number.parseInt(n, 10) || 0);
		return { nums: [nums[0] ?? 0, nums[1] ?? 0, nums[2] ?? 0], pre: pre !== undefined };
	};
	const x = parse(a);
	const y = parse(b);
	for (let i = 0; i < 3; i++) {
		const d = (x.nums[i] ?? 0) - (y.nums[i] ?? 0);
		if (d !== 0) return d < 0 ? -1 : 1;
	}
	if (x.pre === y.pre) return 0;
	return x.pre ? -1 : 1;
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function stringList(value: unknown): string[] {
	return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
}

export function parseCapabilities(text: string): Capabilities | undefined {
	let doc: unknown;
	try {
		doc = decode(text);
	} catch {
		return undefined;
	}
	if (!isRecord(doc) || typeof doc.ttt !== "string") return undefined;
	const ws = doc.workspace;
	let workspace: Workspace | null = null;
	if (isRecord(ws) && typeof ws.source === "string") {
		const caps = isRecord(ws.capabilities) ? ws.capabilities : {};
		workspace = {
			source: ws.source,
			...(typeof ws.name === "string" ? { name: ws.name } : {}),
			...(typeof ws.project === "string" ? { project: ws.project } : {}),
			...(typeof ws.key === "string" ? { key: ws.key } : {}),
			...(typeof ws.auth === "string" ? { auth: ws.auth } : {}),
			capabilities: Object.fromEntries(Object.entries(caps).filter(([, v]) => typeof v === "boolean")) as Record<string, boolean>,
		};
	}
	return { ttt: doc.ttt, features: stringList(doc.features), sources: stringList(doc.sources), workspace };
}

export interface Ttt {
	readonly bin: string;
	readonly cwd: string;
	/** Runs ttt and returns whatever it printed and its exit code. */
	run(args: string[]): Promise<RunResult>;
	/** Runs ttt and refuses with its output when it exits non-zero. */
	ok(args: string[], what: string): Promise<RunResult>;
	/** Runs a program other than ttt (git) in the same folder. */
	exec(bin: string, args: string[]): Promise<RunResult>;
}

export function createTtt(runner: Runner, env: NodeJS.ProcessEnv, cwd: string, signal?: AbortSignal): Ttt {
	const bin = env.TTT_BIN?.trim() || "ttt";
	const childEnv = { ...env, NO_COLOR: "1" };
	const exec = (program: string, args: string[]) => runner(program, args, { cwd, env: childEnv, signal });
	const run = async (args: string[]) => {
		try {
			return await exec(bin, args);
		} catch (error) {
			if (error instanceof TeamWorkRefusal && error.message === `${bin} was not found.`) {
				throw new TeamWorkRefusal(`ttt was not found (${bin}). Install it with \`${UPGRADE}\`, or set TTT_BIN to its path.`);
			}
			throw error;
		}
	};
	return {
		bin,
		cwd,
		run,
		exec,
		async ok(args, what) {
			const result = await run(args);
			if (result.code !== 0) throw new TeamWorkRefusal(`${what} refused: ${outputOf(result)}`);
			return result;
		},
	};
}

/** Reads the installed ttt's version, features, and sources without requiring a workspace. */
export async function readCapabilities(ttt: Ttt): Promise<Capabilities> {
	const result = await ttt.run(["capabilities", "--toon"]);
	const caps = result.code === 0 ? parseCapabilities(result.stdout) : undefined;
	if (!caps) {
		const version = await ttt.run(["--version"]).then(
			(r) => r.stdout.match(/\d+\.\d+\.\d+\S*/)?.[0],
			() => undefined,
		);
		throw new TeamWorkRefusal(
			`ttt ${version ?? "(version unknown)"} has no \`ttt capabilities --toon\`; team_work needs ttt >= ${REQUIRED_TTT}. Upgrade with \`${UPGRADE}\`.`,
		);
	}
	const missing = REQUIRED_FEATURES.filter((f) => !caps.features.includes(f));
	if (compareVersions(caps.ttt, REQUIRED_TTT) < 0 || missing.length > 0) {
		const lacking = missing.length > 0 ? ` (it lacks ${missing.join(", ")})` : "";
		throw new TeamWorkRefusal(`ttt ${caps.ttt} is too old for team_work${lacking}: it needs ttt >= ${REQUIRED_TTT}. Upgrade with \`${UPGRADE}\`.`);
	}
	return caps;
}

/** Ticket actions additionally require a workspace whose source the installed ttt supports. */
export async function checkCapabilities(ttt: Ttt): Promise<Capabilities> {
	const caps = await readCapabilities(ttt);
	if (!caps.workspace) {
		throw new TeamWorkRefusal(
			`No ttt workspace at ${ttt.cwd}: run \`ttt init\` there first (without a terminal: \`ttt init --source <type> -y\` with its flags, see \`ttt init --help\`).`,
		);
	}
	if (!caps.sources.includes(caps.workspace.source)) {
		throw new TeamWorkRefusal(
			`The workspace's source ${caps.workspace.source} is not one ttt ${caps.ttt} supports (${caps.sources.join(", ")}). Upgrade with \`${UPGRADE}\`.`,
		);
	}
	return caps;
}
