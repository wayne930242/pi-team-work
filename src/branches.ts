/**
 * The branches that name a ticket and how old their newest commit is, in this
 * checkout and in every clone of its submodules. Each remote is asked once for
 * its branches; only those that name a ticket are fetched, into its
 * remote-tracking refs, as pickup does. No branch, index, or file here changes.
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
	/** The newest commit's time, here or at a remote. */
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
	/** What could not be read and may hold a branch of the tickets: the origin, or a remote that had one. */
	problems: string[];
	/** The other remotes that did not answer: no branch of the tickets was fetched from them. */
	left: string[];
}

const git = (ttt: Ttt, dir: string, args: string[], timeout = 30_000) => ttt.exec("git", ["-C", dir, ...args], { env: QUIET, timeout }).catch((error: unknown) => {
	if (error instanceof Error && error.name === "AbortError") throw error;
	return { code: -1, stdout: "", stderr: String(error) };
});

/** The remotes of a clone, by name, with their URL as it is configured. */
async function remotesOf(ttt: Ttt, dir: string): Promise<Map<string, string>> {
	const run = await git(ttt, dir, ["config", "-z", "--get-regexp", "^remote\\..*\\.url$"]);
	return new Map(run.stdout.split("\0").flatMap((entry): [string, string][] => ((m) => (m ? [[m[1]!, m[2]!]] : []))(/^remote\.([\s\S]+)\.url\n([\s\S]+)$/.exec(entry))));
}

/** Branch to commit at `where` (a remote's name or a URL); undefined when it does not answer. */
async function headsAt(ttt: Ttt, dir: string, where: string, patterns: string[] = []): Promise<Map<string, string> | undefined> {
	const run = await git(ttt, dir, ["ls-remote", "--heads", "--", where, ...patterns], REMOTE_MS);
	if (run.code !== 0) return undefined;
	return new Map(run.stdout.split("\n").flatMap((line): [string, string][] => ((m) => (m ? [[m[2]!, m[1]!]] : []))(/^([0-9a-f]{40,64})\trefs\/heads\/(.+)$/.exec(line))));
}

interface Refs {
	tips: { branch: string; at: number }[];
	/** The remotes that did not answer, or whose wanted branches could not be fetched, and may hold such a branch. */
	silent: string[];
	/** The others that did not answer: not the origin, and no wanted branch is here from them. */
	left: string[];
}

/** The wanted branches of one clone, its own and those of its remotes; undefined when git does not read it. `asked`: the remotes that another clone asked already, by URL, and whether they answered. */
async function refsOf(ttt: Ttt, dir: string, wanted: (branch: string) => boolean, { pattern, asked = new Map() }: { pattern?: string; asked?: Map<string, boolean> } = {}): Promise<Refs | undefined> {
	const remotes = await remotesOf(ttt, dir), names = remotes.size > 0 ? [...remotes.keys()].sort((a, b) => b.length - a.length) : ["origin"];
	const branchOf = (ref: string) => {
		if (ref.startsWith("refs/heads/")) return ref.slice("refs/heads/".length);
		const rest = ref.slice("refs/remotes/".length), name = names.find((n) => rest.startsWith(`${n}/`)) ?? rest.split("/", 1)[0]!;
		return rest.slice(name.length + 1);
	};
	const list = async () => {
		const run = await git(ttt, dir, ["for-each-ref", "--format=%(refname)%09%(objectname)%09%(committerdate:unix)", "refs/heads", "refs/remotes"]);
		if (run.code !== 0) return undefined;
		return run.stdout.split("\n").flatMap((line) => {
			const [ref = "", oid = "", at = ""] = line.split("\t"), branch = branchOf(ref);
			return ref && branch !== "HEAD" && wanted(branch) ? [{ ref, branch, oid, at: Number(at) * 1000 }] : [];
		});
	};
	let here = await list();
	if (!here) return undefined;
	const silent = new Set<string>(), left = new Set<string>();
	// A clone without an origin has no extra remotes: any of them may be where its work goes.
	const unheard = (name: string) => void (name === "origin" || !remotes.has("origin") || here!.some((r) => r.ref.startsWith(`refs/remotes/${name}/`)) ? silent : left).add(name);
	let fetched = false;
	// One after the other: two fetches into one clone would wait for each other's locks.
	for (const name of names) {
		const url = remotes.get(name) ?? name;
		if (asked.has(url)) {
			if (!asked.get(url)) unheard(name);
			continue;
		}
		const heads = await headsAt(ttt, dir, name, pattern ? [pattern] : []);
		asked.set(url, heads !== undefined);
		if (!heads) {
			unheard(name);
			continue;
		}
		const missing = [...heads].filter(([branch, oid]) => wanted(branch) && !here!.some((r) => r.ref === `refs/remotes/${name}/${branch}` && r.oid === oid)).map(([branch]) => branch);
		for (let i = 0; i < missing.length; i += 50) {
			const specs = missing.slice(i, i + 50).map((b) => `+refs/heads/${b}:refs/remotes/${name}/${b}`);
			const run = await git(ttt, dir, ["fetch", "--quiet", "--no-tags", "--no-write-fetch-head", "--no-auto-maintenance", "--no-recurse-submodules", name, ...specs], REMOTE_MS);
			if (run.code !== 0) silent.add(name);
			fetched = true;
		}
	}
	if (fetched) here = (await list()) ?? here;
	const newest = new Map<string, number>();
	for (const r of here) newest.set(r.branch, Math.max(r.at, newest.get(r.branch) ?? 0));
	return { tips: [...newest].map(([branch, at]) => ({ branch, at })), silent: [...silent].sort(), left: [...left].sort() };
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

/** The other worktrees of the same repository: each has clones of its own of the submodules. */
async function worktrees(ttt: Ttt, top: string): Promise<string[]> {
	const run = await git(ttt, top, ["worktree", "list", "--porcelain", "-z"]);
	return run.stdout.split("\0").flatMap((line) => (line.startsWith("worktree ") ? [line.slice("worktree ".length)] : []));
}

export async function lookBranches(ttt: Ttt, project: Project, tickets: readonly string[]): Promise<BranchLook> {
	let home: Remote | undefined;
	const tips: Tip[] = [], far: { branch: string; path: string }[] = [], problems: string[] = [], left: string[] = [];
	const wanted = (branch: string) => tickets.some((t) => branchNames(branch, t));
	const originOf = async (dir: string) => (await remotesOf(ttt, dir)).get("origin") ?? "";
	const read = async (dir: string, path?: string, asked?: Map<string, boolean>) => {
		const refs = await refsOf(ttt, dir, wanted, { ...(asked ? { asked } : {}) }), remote = parseRemote(await originOf(dir)), where = path ? `${path}: ` : "";
		if (!refs) return void problems.push(`${where}git could not read the branches`);
		for (const name of refs.silent) problems.push(`${where}${name} did not answer: branches as last fetched`);
		left.push(...refs.left.map((name) => `${where}${name} did not answer`));
		tips.push(...refs.tips.map((t) => ({ ...t, ...(path ? { path } : {}), ...(remote ? { remote } : {}) })));
	};
	if (tickets.length > 0 && project.git && !project.mismatch) {
		await read(project.checkout);
		const top = project.checkout, origin = await originOf(top);
		home = parseRemote(origin);
		const modules = await submodules(ttt, top), tops = modules.length > 0 ? [...new Set([top, project.key, ...await worktrees(ttt, top)])] : [];
		await each(modules, 4, async ({ path, url }) => {
			// Each worktree has its own clone of a submodule, or none; what nobody pushed is only in the one it was made in.
			const dirs = tops.map((t) => join(t, path)).filter((d) => existsSync(join(d, ".git"))), asked = new Map<string, boolean>();
			for (const dir of dirs) await read(dir, path, asked);
			if (dirs.length > 0) return;
			const heads = await headsAt(ttt, top, absoluteUrl(url, origin));
			if (!heads) return void problems.push(`${path}: origin did not answer, and it has no checkout here`);
			far.push(...[...heads.keys()].filter(wanted).map((branch) => ({ branch, path })));
		});
	} else if (tickets.length > 0) problems.push("this folder is no git checkout: no branches read");
	return {
		// A branch that several clones have counts once, by its newest commit.
		tips: (ticket) => tips.filter((t) => branchNames(t.branch, ticket)).sort((a, b) => b.at - a.at).filter((t, i, all) => all.findIndex((o) => o.branch === t.branch && o.path === t.path) === i),
		far: (ticket) => far.filter((t) => branchNames(t.branch, ticket)),
		home,
		problems: [...new Set(problems)].sort(),
		left: [...new Set(left)].filter((l) => !problems.some((p) => p.startsWith(`${l}:`))).sort(),
	};
}

/** The newest commit of the branch a ticket's todo was bound to, in the checkout it was bound in; a reason when it cannot be told. */
export async function boundTip(ttt: Ttt, bound: { repo: string; ref: string }, ticket: string): Promise<{ branch: string; at: number; left: string[] } | { unread: string }> {
	const branch = bound.ref.replace(/^refs\/heads\//, "");
	const refs = existsSync(bound.repo) ? await refsOf(ttt, bound.repo, (b) => b === branch || branchNames(b, ticket), { pattern: `refs/heads/${branch}` }) : undefined;
	if (!refs || refs.silent.length > 0) return { unread: `${branch}, the branch of its work, cannot be read${refs ? `: ${refs.silent.join(", ")} did not answer` : ""}` };
	const tip = refs.tips.find((t) => t.branch === branch), left = refs.left.map((name) => `${branch}: ${name} did not answer`);
	return tip ? { ...tip, left } : { unread: `${branch}, the branch of its work, is gone here and at its remotes${left.length > 0 ? ` (${refs.left.join(", ")} did not answer)` : ""}: see whether it was merged` };
}
