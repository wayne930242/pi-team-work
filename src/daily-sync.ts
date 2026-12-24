/**
 * One `ttt sync` per project and device when the last one is over a day old,
 * so that the work store learns which tickets were closed elsewhere. It is
 * the plain sync, which reads the source and never writes to it. A sync that
 * failed is tried again after an hour. The note of the last one is private,
 * under the agent folder.
 */

import { createHash, randomUUID } from "node:crypto";
import { closeSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DAY, HOUR, oneLine, record } from "./around.ts";
import { teamWorkDir } from "./decisions.ts";
import { outputOf, type RunResult } from "./ttt.ts";

/** Longer than any sync may take: a lock this old was left by a process that ended. */
const LOCK_MS = 15 * 60_000;

export interface SyncOptions {
	env: NodeJS.ProcessEnv;
	/** The project's key (its main checkout). */
	key: string;
	features: readonly string[];
	source: string | undefined;
	now(): number;
	run(): Promise<RunResult>;
}

function lock(file: string): boolean {
	for (let tries = 0; tries < 2; tries++) {
		try {
			closeSync(openSync(file, "wx", 0o600));
			return true;
		} catch {
			try {
				if (Date.now() - statSync(file).mtimeMs < LOCK_MS) return false;
				rmSync(file, { force: true });
			} catch { /* Its holder just finished. */ }
		}
	}
	return false;
}

/** "synced", why it failed, or undefined when none was due. */
export async function dailySync(o: SyncOptions): Promise<string | undefined> {
	// Without a work store there is nothing to refresh, and a local board is its own source.
	if (!o.features.includes("work-store") || o.source === undefined || o.source === "local") return undefined;
	const dir = join(teamWorkDir(o.env), "sync"), file = join(dir, `${createHash("sha256").update(o.key).digest("hex").slice(0, 16)}.json`);
	const read = () => { try { return record(JSON.parse(readFileSync(file, "utf8"))); } catch { return {}; } };
	const recent = (at: unknown, ms: number) => typeof at === "number" && at <= o.now() && o.now() - at < ms;
	const due = () => ((last) => !recent(last.synced, DAY) && !recent(last.tried, HOUR))(read());
	const write = (last: object) => {
		const temp = `${file}.${randomUUID()}.tmp`;
		writeFileSync(temp, `${JSON.stringify({ v: 1, ...last })}\n`, { mode: 0o600 });
		renameSync(temp, file);
	};
	if (!due()) return undefined;
	const held = `${file}.lock`;
	try {
		mkdirSync(dir, { recursive: true, mode: 0o700 });
		if (!lock(held)) return undefined;
	} catch {
		return undefined; // Without a place for the note every call would sync.
	}
	try {
		if (!due()) return undefined;
		const tried = o.now();
		write({ ...read(), tried });
		const result = await o.run();
		if (result.code !== 0) return `ttt sync failed: ${oneLine(outputOf(result), 200)}`;
		write({ tried, synced: tried });
		return "synced";
	} catch (error) {
		return `ttt sync failed: ${oneLine(error instanceof Error ? error.message : String(error), 200)}`;
	} finally {
		rmSync(held, { force: true });
	}
}
