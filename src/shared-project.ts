/**
 * A team's shared `.ttt/project.toon` (ttt >= 3.21): the source and target
 * every member uses. It comes from the repository, so it is validated as
 * strictly as ttt validates it before any of it reaches a confirmation or an
 * argument, and personal setup never changes it.
 */

import { createHash } from "node:crypto";
import { lstatSync, readFileSync } from "node:fs";
import { decode } from "@toon-format/toon";
import { ITSAPLAN_PROJECT, itsaplanUrl } from "./itsaplan.ts";
import { type KnownSource, knownSource } from "./sanitize.ts";
import { TeamWorkRefusal } from "./ttt.ts";

const MAX_BYTES = 128 * 1024;
/** ttt's project-settings.ts rules for a forge host and repo or project path. */
const HOST = /^[a-z\d](?:[a-z\d.-]*[a-z\d])?(?::\d{1,5})?$/;
const FORGE_PATH = /^[\w.-]+(?:\/[\w.-]+)+$/;
/** Team keys and ids: a local key, a Linear UUID, a Trello board id. */
const TEAM_ID = /^[A-Za-z0-9][\w.-]{0,63}$/;

export type SharedProject =
	| { source: "github" | "gitlab"; host: string; target: string }
	| { source: "itsaplan"; target: string; baseUrl: string; webUrl?: string }
	| { source: Exclude<KnownSource, "github" | "gitlab" | "itsaplan">; target: string; teamName?: string };

export const DEFAULT_HOST: Record<"github" | "gitlab", string> = { github: "github.com", gitlab: "gitlab.com" };

/** One line naming the shared target, for confirmations and the prompt. */
export function describeShared(shared: SharedProject): string {
	switch (shared.source) {
		case "github":
		case "gitlab":
			return `${shared.source} ${shared.host}/${shared.target}`;
		case "local":
			return `local board ${shared.target}`;
		case "linear":
			return `linear team ${shared.target}`;
		case "trello":
			return `trello board ${shared.target}`;
		case "itsaplan":
			return `itsaplan project ${shared.target} at ${shared.baseUrl}`;
	}
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

function invalid(file: string, what: string): TeamWorkRefusal {
	return new TeamWorkRefusal(`setup: ${file} is not valid (${what}); ttt refuses it too. Ask whoever shared it to fix it; nothing ran.`);
}

/**
 * One reading of `project.toon`: whether it exists and a hash of what it
 * holds. setup decides from one snapshot and compares a second one just
 * before ttt runs, so a file that appears, changes, or goes meanwhile stops
 * the run.
 */
export interface SharedSnapshot {
	exists: boolean;
	/** sha256 of the bytes, or of the file's kind and size when it is not a small regular file. */
	hash?: string;
	/** The text, when it is a regular file under 128 KiB. */
	text?: string;
}

export function snapshotShared(file: string): SharedSnapshot {
	let stat: ReturnType<typeof lstatSync>;
	try {
		stat = lstatSync(file);
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return { exists: false };
		return { exists: true, hash: `unreadable:${(error as NodeJS.ErrnoException).code ?? "?"}` };
	}
	if (!stat.isFile() || stat.size > MAX_BYTES) return { exists: true, hash: `irregular:${stat.mode}:${stat.size}` };
	try {
		const bytes = readFileSync(file);
		return { exists: true, hash: createHash("sha256").update(bytes).digest("hex"), text: bytes.toString("utf8") };
	} catch (error) {
		return { exists: true, hash: `unreadable:${(error as NodeJS.ErrnoException).code ?? "?"}` };
	}
}

export function sameSnapshot(a: SharedSnapshot, b: SharedSnapshot): boolean {
	return a.exists === b.exists && a.hash === b.hash;
}

/** Validates the snapshot's `project.toon`; a refusal for anything ttt would not accept either. */
export function parseSharedProject(snapshot: SharedSnapshot, file: string): SharedProject {
	if (!snapshot.exists) throw invalid(file, "missing");
	const text = snapshot.text;
	if (text === undefined) throw invalid(file, "not a readable regular file under 128 KiB");
	let doc: unknown;
	try {
		doc = decode(text);
	} catch {
		throw invalid(file, "not TOON");
	}
	if (!isRecord(doc) || !isRecord(doc.source)) throw invalid(file, "no source");
	const source = knownSource(doc.source.type);
	if (!source) throw invalid(file, "unknown source");
	if (source === "github" || source === "gitlab") {
		const forge = doc.source[source];
		if (!isRecord(forge)) throw invalid(file, `no ${source} settings`);
		const host = typeof forge.host === "string" ? forge.host.toLowerCase() : DEFAULT_HOST[source];
		const target = source === "github" ? forge.repo : forge.project;
		if (!HOST.test(host)) throw invalid(file, "bad host");
		if (typeof target !== "string" || !FORGE_PATH.test(target) || target.split("/").some((p) => p === "." || p === "..") || (source === "github" && target.split("/").length !== 2)) {
			throw invalid(file, source === "github" ? "bad repo" : "bad project");
		}
		return { source, host, target };
	}
	if (source === "itsaplan") {
		const plan = doc.source.itsaplan;
		if (!isRecord(plan)) throw invalid(file, "no itsaplan settings");
		const { project, base_url, web_url, key } = plan;
		if (typeof project !== "string" || !ITSAPLAN_PROJECT.test(project)) throw invalid(file, "bad itsaplan project");
		if (key !== undefined && (typeof key !== "string" || !/^[A-Z][A-Z0-9]*$/.test(key))) throw invalid(file, "bad itsaplan key");
		// ttt only accepts the canonical URLs it writes to project.toon.
		try {
			if (typeof base_url === "string" && itsaplanUrl("baseUrl", base_url) === base_url &&
				(web_url === undefined || (typeof web_url === "string" && itsaplanUrl("webUrl", web_url) === web_url))) {
				return { source, target: project, baseUrl: base_url, ...(web_url === undefined ? {} : { webUrl: web_url }) };
			}
		} catch {
			// Report the shared file, never its rejected URL.
		}
		throw invalid(file, "bad itsaplan URL");
	}
	const key = doc.team;
	const team = typeof key === "string" && isRecord(doc.teams) ? doc.teams[key] : undefined;
	if (!isRecord(team) || typeof team.id !== "string" || !TEAM_ID.test(team.id)) throw invalid(file, "bad team");
	return { source, target: team.id, ...(typeof team.name === "string" ? { teamName: team.name } : {}) };
}
