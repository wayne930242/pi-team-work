/**
 * The one-line ttt status the prompt carries, read only from local files:
 * the workspace's project, config, local, and cycle files (wherever ttt keeps
 * them; see paths.ts) and the decision record. No network; decoded files are
 * cached by mtime and size.
 */

import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { decode } from "@toon-format/toon";
import { type Decision, readDecision } from "./decisions.ts";
import { ITSAPLAN_KEY_ENV } from "./itsaplan.ts";
import { legacyPaths, type TttPaths } from "./paths.ts";
import { type Project, workspaceDir } from "./project.ts";
import { capLine, knownSource, safeDate, safeId, safePath } from "./sanitize.ts";

export interface WorkspaceStatus {
	/** The `.ttt` directory. */
	dir: string;
	source: string;
	/** The repo, project, team key, or board the workspace takes tickets from. */
	target?: string;
	user?: string;
	currentUserDisplayName?: string;
	inProgress: string[];
	/** Forge label roles not mapped in config; undefined for other sources. */
	missingLabels?: string[];
	/** A shared project.toon is here, but your personal ttt config is not. */
	personalMissing?: boolean;
}

export type ProjectState =
	| { kind: "workspace"; workspace: WorkspaceStatus }
	| { kind: "unreadable"; dir: string }
	| { kind: "recorded"; decision: Decision & { state: "configured" } }
	| { kind: "declined"; at: string }
	| { kind: "undecided" };

type Doc = Record<string, unknown>;

const isRecord = (value: unknown): value is Doc => typeof value === "object" && value !== null && !Array.isArray(value);
const str = (value: unknown) => (typeof value === "string" && value.trim() !== "" ? value : undefined);

const cache = new Map<string, { stamp: string; doc: Doc | undefined }>();

/** Decodes a toon file, reusing the last decode while its mtime and size are unchanged. */
function readToon(path: string): Doc | undefined {
	let stamp: string;
	try {
		const s = statSync(path);
		stamp = `${s.mtimeMs}:${s.size}`;
	} catch {
		cache.delete(path);
		return undefined;
	}
	const hit = cache.get(path);
	if (hit?.stamp === stamp) return hit.doc;
	let doc: Doc | undefined;
	try {
		const value = decode(readFileSync(path, "utf8"));
		doc = isRecord(value) ? value : undefined;
	} catch {
		doc = undefined;
	}
	cache.set(path, { stamp, doc });
	return doc;
}

function firstTeamKey(teams: Doc): string | undefined {
	const first = Object.values(teams).find(isRecord);
	return first ? (str(first.id) ?? str(first.name)) : undefined;
}

const describesWorkspace = (doc: Doc | undefined): doc is Doc => Boolean(doc && (isRecord(doc.source) || isRecord(doc.teams)));

/**
 * Reads the workspace `dir` from its files, merged as ttt merges them: a
 * shared project.toon gives the source, target, and team over the personal
 * config.toon; local.toon gives the user. Undefined when neither file
 * describes a workspace.
 */
export function readWorkspace(dir: string, paths: TttPaths = legacyPaths(dir)): WorkspaceStatus | undefined {
	const shared = readToon(paths.project);
	const project = describesWorkspace(shared) ? shared : undefined;
	const config = readToon(paths.config);
	if (!project && !describesWorkspace(config)) return undefined;
	const settings = config ?? {};
	const localDoc = readToon(paths.local);
	const local = localDoc ?? {};
	const cycle = readToon(paths.cycle) ?? {};
	const sourceDoc = project && isRecord(project.source) ? project.source : isRecord(settings.source) ? settings.source : {};
	const teams: Doc = { ...(isRecord(settings.teams) ? settings.teams : {}), ...(project && isRecord(project.teams) ? project.teams : {}) };
	// ttt reads a config without source.type as Linear.
	const source = str(sourceDoc.type) ?? "linear";

	let target: string | undefined;
	let missingLabels: string[] | undefined;
	if (source === "github" || source === "gitlab") {
		const forge = isRecord(sourceDoc[source]) ? (sourceDoc[source] as Doc) : {};
		target = str(source === "github" ? forge.repo : forge.project);
		const labels = isRecord(forge.labels) ? forge.labels : {};
		missingLabels = (["in_progress", "in_review"] as const).filter((role) => !str(labels[role])).map((role) => role.replace("_", "-"));
	} else if (source === "itsaplan") {
		target = isRecord(sourceDoc.itsaplan) ? str(sourceDoc.itsaplan.project) : undefined;
	} else {
		const team = (project ? str(project.team) : undefined) ?? str(local.team);
		const entry = team ? teams[team] : undefined;
		target = isRecord(entry) ? (str(entry.id) ?? team) : (team ?? firstTeamKey(teams));
	}

	const current = Array.isArray(local.current_user) ? local.current_user.map(String) : str(local.current_user) ? [String(local.current_user)] : [];
	const users = isRecord(settings.users) ? settings.users : {};
	const names = new Set<string>();
	let user: string | undefined;
	const plan = source === "itsaplan";
	for (const key of current) {
		if (!plan) names.add(key);
		const entry = users[key];
		if (isRecord(entry)) {
			for (const field of plan ? ["email"] : ["id", "email", "displayName"]) {
				const value = str(entry[field]);
				if (value) names.add(plan ? value.toLowerCase() : value);
			}
			user ??= str(entry.id) ?? key;
		} else user ??= key;
	}

	// A multi-user workspace has no single person to name in a comment.
	const entry = current.length === 1 ? users[current[0]!] : undefined;
	const name = isRecord(entry) ? str(source === "github" || source === "gitlab" ? entry.login : entry.displayName) : undefined;
	const tasks = Array.isArray(cycle.tasks) ? cycle.tasks.filter(isRecord) : [];
	const inProgress = tasks
		.filter((t) => t.localStatus === "in-progress")
		.filter((t) => {
			const assignee = str(t.assignee);
			return !assignee || current.length === 0 || names.has(plan ? assignee.toLowerCase() : assignee);
		})
		.map((t) => String(t.id));

	return {
		dir,
		source,
		...(target ? { target } : {}),
		...(user ? { user } : {}),
		...(name && !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(name) ? { currentUserDisplayName: name } : {}),
		inProgress,
		...(missingLabels ? { missingLabels } : {}),
		...(project && !localDoc ? { personalMissing: true } : {}),
	};
}

/** The workspace's source settings: a shared project.toon's over the personal config's. */
const sourceOf = (paths: TttPaths): Doc | undefined => [readToon(paths.project)?.source, readToon(paths.config)?.source].find(isRecord);

/** The instance and project of an It's a Plan workspace. Its ticket ids are numbers that each instance counts for itself. */
export function planScope(paths: TttPaths): { instance: string; project: string } | undefined {
	const plan = sourceOf(paths)?.itsaplan;
	const instance = isRecord(plan) ? str(plan.base_url) : undefined, project = isRecord(plan) ? str(plan.project) : undefined;
	return instance && project ? { instance, project } : undefined;
}

/**
 * The variable an It's a Plan workspace reads its API key from; undefined when local.toon, which names it,
 * is missing or unusable. Read anew each time: a kept decode could name the variable of before.
 */
export function planKeyName(paths: TttPaths): string | undefined {
	try {
		const local = decode(readFileSync(paths.local, "utf8"));
		return isRecord(local) ? str(local.itsaplan_api_key_env ?? ITSAPLAN_KEY_ENV) : undefined;
	} catch {
		return undefined;
	}
}

/**
 * The fields of a configured user that ttt may name an assignee by. It names an It's a Plan assignee by
 * email alone, so there a display name or username that reads like another member's email must not count.
 */
function nameFields(paths: TttPaths): readonly string[] {
	return sourceOf(paths)?.type === "itsaplan" ? ["email"] : ["id", "email", "login", "displayName"];
}

/** Every name the one current user goes by at the source, folded; empty when there is none, or more than one. */
export function currentUserNames(paths: TttPaths): string[] {
	const current = readToon(paths.local)?.current_user, keys = Array.isArray(current) ? current.map(String) : str(current) ? [String(current)] : [];
	if (keys.length !== 1) return [];
	const users = readToon(paths.config)?.users, entry = isRecord(users) ? users[keys[0]!] : undefined;
	return isRecord(entry) ? nameFields(paths).flatMap((field) => str(entry[field])?.toLowerCase() ?? []) : [];
}

/** Listing uses all configured accounts, unlike writes that require one person. */
export function listingNames(paths: TttPaths, current: unknown): string[] | undefined {
	const keys = Array.isArray(current) ? current : [current];
	const users = readToon(paths.config)?.users;
	if (!keys.length || !isRecord(users)) return undefined;
	const names = new Set<string>(), fields = nameFields(paths);
	for (const key of keys) {
		const entry = typeof key === "string" ? users[key] : undefined;
		if (!isRecord(entry)) return undefined;
		const values = fields.flatMap(field => str(entry[field])?.toLowerCase() ?? []);
		if (!values.length) return undefined;
		for (const value of values) names.add(value);
	}
	return [...names];
}

/** Where the workspace `dir`'s files are; without one, the legacy layout. */
export type PathsLookup = (dir: string) => Promise<TttPaths>;

/** A workspace visible from `cwd` wins; else the project's recorded decision; else undecided. */
export async function projectState(env: NodeJS.ProcessEnv, cwd: string, project: Project, lookup?: PathsLookup): Promise<ProjectState> {
	const found = workspaceDir(env, cwd, true);
	if (found && existsSync(found.dir)) {
		const workspace = readWorkspace(found.dir, lookup ? await lookup(found.dir) : undefined);
		return workspace ? { kind: "workspace", workspace } : { kind: "unreadable", dir: found.dir };
	}
	const decision = readDecision(env, project.key);
	if (decision?.state === "declined") return { kind: "declined", at: decision.at };
	if (decision?.state === "configured") return { kind: "recorded", decision };
	return { kind: "undecided" };
}

function sourceLabel(source: string): string {
	switch (knownSource(source)) {
		case "local":
			return "local board";
		case "linear":
			return "linear team";
		case "trello":
			return "trello board";
		case "itsaplan":
			return "itsaplan project";
		case "github":
			return "github";
		case "gitlab":
			return "gitlab";
		default:
			return "unknown source";
	}
}

/** The workspace's source and target, encoded: `github owner/repo`, `local board MP`. */
export function workspaceTarget(w: WorkspaceStatus): string {
	return [sourceLabel(w.source), safeId(w.target)].filter(Boolean).join(" ");
}

/** Every value from .ttt or the record is encoded here (sanitize.ts), so none can read as an instruction. */
export function statusLine(state: ProjectState): string {
	return capLine(render(state));
}

function render(state: ProjectState): string {
	switch (state.kind) {
		case "undecided":
			return "ttt: undecided";
		case "declined":
			return `ttt: not set up (declined ${safeDate(state.at) ?? "on an unknown date"})`;
		case "unreadable":
			return `ttt: ${safePath(state.dir)} has no readable config.toon`;
		case "recorded": {
			const { source, target, at } = state.decision;
			return `ttt: set up (${[sourceLabel(source), safeId(target)].filter(Boolean).join(" ")}, ${safeDate(at) ?? "unknown date"}) · no .ttt workspace in this folder`;
		}
		case "workspace": {
			const w = state.workspace;
			const parts = [`ttt: ${workspaceTarget(w)}`];
			const user = safeId(w.user);
			if (w.personalMissing) parts.push("you: not set up (run ttt init)");
			else if (user) parts.push(`you: ${user}`);
			const ids = w.inProgress;
			const shown = ids.slice(0, 3).map((id) => safeId(id) ?? "?");
			parts.push(ids.length === 0 ? "in progress: none" : `in progress: ${ids.length} (${[...shown, ...(ids.length > 3 ? ["…"] : [])].join(", ")})`);
			if (w.missingLabels && knownSource(w.source) && (w.source === "github" || w.source === "gitlab")) {
				parts.push(w.missingLabels.length === 0 ? "labels ok" : `labels missing: ${w.missingLabels.join(", ")} (team_work action=labels)`);
			}
			return parts.join(" · ");
		}
	}
}
