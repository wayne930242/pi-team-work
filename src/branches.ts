/**
 * The branches that name a ticket and how old their newest commit is, in this
 * checkout and its submodules. Origin is asked for its branches; only those
 * that name a ticket are fetched, into origin's remote-tracking refs, as
 * pickup does. No branch, index, or file here changes.
 */

import { existsSync } from "node:fs";
import { join, relative } from "node:path";
import { branchNames, each } from "./around.ts";
import { parseRemote, type Project, type Remote } from "./project.ts";
import type { Ttt } from "./ttt.ts";

const REMOTE_MS = 60_000;
const QUIET = { GIT_TERMINAL_PROMPT: "0", GIT_OPTIONAL_LOCKS: "0" };

export interface Tip {
	branch: string;
	/** The newest commit's time, here or at origin. */
	at: number;
	/** The submodule it is in; none for the project's own repository. */
	path?: string;
	remote?: Remote;
}
export interface BranchLook {
	/** The ticket's branches, the newest commit first. */
	tips(ticket: string): Tip[];
	/** Branches at an origin whose submodule has no checkout here: their age is not known. */
	far(ticket: string): { branch: string; path: string }[];
	/** The code host of the project's own origin. */
	home: Remote | undefined;
	/** Which origins did not answer. */
	problems: string[];
}

const git = (ttt: Ttt, dir: string, args: string[], timeout = 30_000) => ttt.exec("git", ["-C", dir, ...args], { env: QUIET, timeout }).catch((error: unknown) => {
	if (error instanceof Error && error.name === "AbortError") throw error;
	return { code: -1, stdout: "", stderr: String(error) };
});

/** Branch to commit at `where` (`origin` or a URL); undefined when it does not answer. */
async function headsAt(ttt: Ttt, dir: string, where: string, patterns: string[] = []): Promise<Map<string, string> | undefined> {
	const run = await git(ttt, dir, ["ls-remote", "--heads", "--", where, ...patterns], REMOTE_MS);
	if (run.code !== 0) return undefined;
	return new Map(run.stdout.split("\n").flatMap((line): [string, string][] => ((m) => (m ? [[m[2]!, m[1]!]] : []))(/^([0-9a-f]{40,64})\trefs\/heads\/(.+)$/.exec(line))));
}

interface Refs {
	tips: { branch: string; at: number }[];
	/** Origin answered, and what it has of the wanted branches is here. */
	fresh: boolean;
}

/** The wanted branches of one repository, local and at origin; undefined when git does not read it. */
async function refsOf(ttt: Ttt, dir: string, wanted: (branch: string) => boolean, pattern?: string): Promise<Refs | undefined> {
	const list = async () => {
		const run = await git(ttt, dir, ["for-each-ref", "--format=%(refname)%09%(objectname)%09%(committerdate:unix)", "refs/heads", "refs/remotes/origin"]);
		if (run.code !== 0) return undefined;
		return run.stdout.split("\n").flatMap((line) => {
			const [ref = "", oid = "", at = ""] = line.split("\t"), branch = ref.replace(/^refs\/(heads|remotes\/origin)\//, "");
			return ref && branch !== "HEAD" && wanted(branch) ? [{ ref, branch, oid, at: Number(at) * 1000 }] : [];
		});
	};
	const heads = await headsAt(ttt, dir, "origin", pattern ? [pattern] : []);
	let here = await list();
	if (!here) return undefined;
	let fresh = heads !== undefined;
	const missing = [...(heads ?? [])].filter(([branch, oid]) => wanted(branch) && !here!.some((r) => r.ref === `refs/remotes/origin/${branch}` && r.oid === oid)).map(([branch]) => branch);
	for (let i = 0; i < missing.length; i += 50) {
		const specs = missing.slice(i, i + 50).map((b) => `+refs/heads/${b}:refs/remotes/origin/${b}`);
		const run = await git(ttt, dir, ["fetch", "--quiet", "--no-tags", "--no-write-fetch-head", "--no-auto-maintenance", "--no-recurse-submodules", "origin", ...specs], REMOTE_MS);
		if (run.code !== 0) fresh = false;
	}
	if (missing.length > 0) here = (await list()) ?? here;
	const newest = new Map<string, number>();
	for (const r of here) newest.set(r.branch, Math.max(r.at, newest.get(r.branch) ?? 0));
	return { tips: [...newest].map(([branch, at]) => ({ branch, at })), fresh };
}

/** A submodule's `./x` or `../x` URL against the project's own origin, as git reads it. */
function absoluteUrl(url: string, origin: string): string {
	if (!/^\.\.?\//.test(url)) return url;
	let base = origin.replace(/\/+$/, ""), rest = url;
	for (let step = /^(\.\.?)\/+/.exec(rest); step; step = /^(\.\.?)\/+/.exec(rest)) {
		rest = rest.slice(step[0].length);
		if (step[1] === "..") base = base.replace(/[/:][^/:]*$/, "");
	}
	return `${base}/${rest}`;
}

async function submodules(ttt: Ttt, top: string): Promise<{ path: string; url: string }[]> {
	if (!existsSync(join(top, ".gitmodules"))) return [];
	const run = await git(ttt, top, ["config", "-z", "-f", join(top, ".gitmodules"), "--get-regexp", "^submodule\\..*\\.(path|url)$"]);
	const found = new Map<string, { path?: string; url?: string }>();
	for (const entry of run.stdout.split("\0")) {
		const m = /^submodule\.([\s\S]*)\.(path|url)\n([\s\S]*)$/.exec(entry);
		if (m) found.set(m[1]!, { ...found.get(m[1]!), [m[2]!]: m[3] });
	}
	return [...found.values()].flatMap(({ path, url }) => (path && url && !relative(top, join(top, path)).startsWith("..") ? [{ path, url }] : []));
}

export async function lookBranches(ttt: Ttt, project: Project, tickets: readonly string[]): Promise<BranchLook> {
	let home: Remote | undefined;
	const tips: Tip[] = [], far: { branch: string; path: string }[] = [], problems: string[] = [];
	const wanted = (branch: string) => tickets.some((t) => branchNames(branch, t));
	const originOf = async (dir: string) => (await git(ttt, dir, ["config", "--get", "remote.origin.url"])).stdout.trim();
	const read = async (dir: string, path?: string) => {
		const [refs, url] = [await refsOf(ttt, dir, wanted), await originOf(dir)], remote = parseRemote(url), where = path ? `${path}: ` : "";
		if (!refs) return void problems.push(`${where}git could not read the branches`);
		if (!refs.fresh) problems.push(`${where}origin did not answer: branches as last fetched`);
		tips.push(...refs.tips.map((t) => ({ ...t, ...(path ? { path } : {}), ...(remote ? { remote } : {}) })));
	};
	if (tickets.length > 0 && project.git && !project.mismatch) {
		await read(project.checkout);
		const top = project.checkout, origin = await originOf(top);
		home = parseRemote(origin);
		await each(await submodules(ttt, top), 4, async ({ path, url }) => {
			// A worktree often has no submodules of its own; the main checkout's have the same branches.
			const dir = [join(top, path), join(project.key, path)].find((d) => existsSync(join(d, ".git")));
			if (dir) return read(dir, path);
			const heads = await headsAt(ttt, top, absoluteUrl(url, origin));
			if (!heads) return void problems.push(`${path}: origin did not answer, and it has no checkout here`);
			far.push(...[...heads.keys()].filter(wanted).map((branch) => ({ branch, path })));
		});
	} else if (tickets.length > 0) problems.push("this folder is no git checkout: no branches read");
	return {
		tips: (ticket) => tips.filter((t) => branchNames(t.branch, ticket)).sort((a, b) => b.at - a.at),
		far: (ticket) => far.filter((t) => branchNames(t.branch, ticket)),
		home,
		problems: problems.sort(),
	};
}

/** The newest commit of one named branch in the checkout a todo was bound to; a reason when it cannot be told. */
export async function boundTip(ttt: Ttt, bound: { repo: string; ref: string }): Promise<{ branch: string; at: number } | { unread: string }> {
	const branch = bound.ref.replace(/^refs\/heads\//, "");
	const refs = existsSync(bound.repo) ? await refsOf(ttt, bound.repo, (b) => b === branch, `refs/heads/${branch}`) : undefined;
	if (!refs?.fresh) return { unread: `${branch}, the branch of its work, cannot be read` };
	return refs.tips[0] ?? { unread: `${branch}, the branch of its work, is gone here and at origin: see whether it was merged` };
}
