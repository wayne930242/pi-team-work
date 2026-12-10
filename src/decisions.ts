/**
 * The per-project record of whether the user wants ticket tracking. It lives
 * in the user's agent dir, never in the repository, so a "no" leaves no file
 * behind. One JSON file, keyed by project folder, written atomically 0600.
 */

import { chmodSync, mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";

export type Decision =
	| { state: "declined"; at: string }
	| {
			state: "configured";
			source: string;
			/** The repo, project, team, or board ttt was set up with, when known. */
			target?: string;
			/** The `.ttt` directory setup wrote. */
			workspace?: string;
			/** The folder ttt keeps your personal config.toon and local.toon in, when not the workspace (ttt >= 3.21). */
			personal?: string;
			at: string;
	  };

interface DecisionFile {
	version: 1;
	projects: Record<string, Decision>;
}

/** Team Work's private state under the active pi agent directory. */
export function teamWorkDir(env: NodeJS.ProcessEnv): string {
	const home = env.HOME?.trim() || homedir();
	const configured = env.PI_CODING_AGENT_DIR?.trim();
	const agentDir = configured ? resolve(configured.replace(/^~(?=$|\/)/, home)) : join(home, ".pi", "agent");
	return join(agentDir, "team-work");
}

export function decisionsPath(env: NodeJS.ProcessEnv): string {
	return join(teamWorkDir(env), "projects.json");
}

/** A project's key: its real path, so a symlinked tmp or home folder names one project. */
export function projectKey(path: string): string {
	try {
		return realpathSync(path);
	} catch {
		return resolve(path);
	}
}

function isDecision(value: unknown): value is Decision {
	if (typeof value !== "object" || value === null) return false;
	const v = value as Record<string, unknown>;
	if (typeof v.at !== "string") return false;
	return v.state === "declined" || (v.state === "configured" && typeof v.source === "string");
}

function load(env: NodeJS.ProcessEnv): DecisionFile {
	let text: string;
	try {
		text = readFileSync(decisionsPath(env), "utf8");
	} catch {
		return { version: 1, projects: {} };
	}
	let doc: unknown;
	try {
		doc = JSON.parse(text);
	} catch {
		throw new Error(`${decisionsPath(env)} is not valid JSON: fix or delete it.`);
	}
	const projects = (doc as { projects?: unknown })?.projects;
	const out: Record<string, Decision> = {};
	if (typeof projects === "object" && projects !== null) {
		for (const [key, value] of Object.entries(projects)) if (isDecision(value)) out[key] = value;
	}
	return { version: 1, projects: out };
}

export function readDecision(env: NodeJS.ProcessEnv, project: string): Decision | undefined {
	return load(env).projects[projectKey(project)];
}

/** Sets the project's decision, or removes it with `undefined`; the other projects stay. */
export function writeDecision(env: NodeJS.ProcessEnv, project: string, decision: Decision | undefined): void {
	const path = decisionsPath(env);
	const doc = load(env);
	const key = projectKey(project);
	if (decision) doc.projects[key] = decision;
	else delete doc.projects[key];
	mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
	const tmp = `${path}.${process.pid}.${Date.now()}.tmp`;
	writeFileSync(tmp, `${JSON.stringify(doc, null, "\t")}\n`, { mode: 0o600 });
	chmodSync(tmp, 0o600);
	renameSync(tmp, path);
}

/** Today in the local time zone, YYYY-MM-DD. */
export function today(now = new Date()): string {
	const pad = (n: number) => String(n).padStart(2, "0");
	return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}
