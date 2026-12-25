/** The open merge requests of one branch, only listed, through the code host's own CLI (gh, glab). */

import { isRecord, type Ttt } from "./ttt.ts";
import type { Remote } from "./project.ts";

export interface OpenRequest {
	number: number;
	touched: number;
}

/**
 * undefined: not read (another host, no CLI, no login, or an answer of another
 * shape). Only the host of the project's own origin is asked: gh and glab may
 * send a token from the environment to whatever host they are pointed at. The
 * host is always named, or GH_HOST would choose it.
 */
export async function openRequests(ttt: Ttt, remote: Remote | undefined, branch: string, home: Remote | undefined): Promise<OpenRequest[] | undefined> {
	if (!remote || remote.host !== home?.host || branch.startsWith("-")) return undefined;
	const { host, path } = remote;
	const ask: [string, string[]] | undefined = host.includes("github")
		? ["gh", ["pr", "list", "--repo", `${host}/${path}`, "--head", branch, "--state", "open", "--json", "number,updatedAt"]]
		: host.includes("gitlab") ? ["glab", ["mr", "list", "--repo", `https://${host}/${path}`, "--source-branch", branch, "--output", "json"]] : undefined;
	if (!ask) return undefined;
	try {
		const run = await ttt.exec(ask[0], ask[1], { env: { GH_PROMPT_DISABLED: "1", GLAB_CHECK_UPDATE: "false" }, timeout: 30_000 });
		const doc: unknown = run.code === 0 ? JSON.parse(run.stdout.trim() || "[]") : undefined;
		if (!Array.isArray(doc)) return undefined;
		const read = doc.map((r) => (isRecord(r) ? { number: Number(r.number ?? r.iid), touched: Date.parse(String(r.updatedAt ?? r.updated_at)) } : { number: Number.NaN, touched: Number.NaN }));
		return read.every((r) => Number.isFinite(r.number) && Number.isFinite(r.touched)) ? read.sort((a, b) => b.touched - a.touched) : undefined;
	} catch (error) {
		if (error instanceof Error && error.name === "AbortError") throw error;
		return undefined;
	}
}
