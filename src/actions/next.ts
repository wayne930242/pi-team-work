/** Rank whole ttt tiers, then check only as many candidates as the caller can use. */
import { basename } from "node:path";
import { branchNames, each, fold, isAbort, oneLine, record, text } from "../around.ts";
import { remoteBranches } from "../branches.ts";
import { parsePaths } from "../paths.ts";
import { describeRow, holds, type Sb } from "../sb.ts";
import { listingNames, planScope } from "../status.ts";
import { isPriority } from "../ticket.ts";
import { dataOf, TeamWorkRefusal, type Ttt } from "../ttt.ts";
import { scopeOf, statusNames } from "./claims.ts";
import type { ActionResult } from "./types.ts";

export const NEXT_MS = 10_000;
const MAX_ASKS = 60, WIDTH = 6, REASONS = 10;
const PRIORITIES = ["none", "urgent", "high", "medium", "low"];
const TIERS = ["urgent,high", "medium", "low,none"];

export interface NextWorkspace {
	ttt: Ttt;
	top: string;
	tops: string[];
	source: string;
	project?: string;
	sb?: Sb;
}
interface Board extends NextWorkspace {
	todo: string;
	key: string;
	/** Where a source id is unique; empty for a tracker whose ids are unique everywhere. */
	instance: string;
	names?: string[];
	branches?: string[];
	failed?: boolean;
}
interface Candidate {
	sourceId?: string;
	boards: Board[];
	id: string;
	title: string;
	priority: number;
	due?: string;
	created: number;
	parent?: string;
	other?: string;
	reason?: string;
	unknown?: string;
	context?: string;
}
const repo = (b: NextWorkspace) => oneLine(basename(b.ttt.cwd), 64);
const validId = (id: unknown): id is string => !!text(id) && !/^-|[\s\p{Cc}\p{Cf}]/u.test(String(id));

/** A missing identity never proves the assignee is someone else. */
function assignment(t: Record<string, unknown>, board: Board): Pick<Candidate, "other" | "unknown"> {
	const { assignees: all = [] } = t;
	if (!Array.isArray(all) || all.some(a => !text(a)) || (t.assignee !== undefined && !text(t.assignee))) throw new Error("invalid assignee");
	const assigned: string[] = t.assignee ? [String(t.assignee), ...all] : all;
	if (!assigned.length) return {};
	if (!board.names) return { unknown: "current user not known" };
	return assigned.some(a => board.names!.includes(fold(a))) ? {} : { other: assigned[0] };
}

async function boardOf(workspace: NextWorkspace, notes: Set<string>): Promise<Board> {
	const { ttt, source } = workspace;
	const config = await dataOf(ttt, ["config", "show"], "config show");
	const { todo } = statusNames(config);
	if (!todo) throw new TeamWorkRefusal("no Todo status configured");
	const statuses = record(config.statusTransitions).todo;
	const skipped = Array.isArray(statuses) ? statuses.slice(1).map(s => oneLine(s, 40)) : [];
	const scope = scopeOf(config);
	if (scope || skipped.length) notes.add(`${repo(workspace)}: ${oneLine(todo, 40)}${scope}${skipped.length ? ` (not read: ${skipped.join(", ")})` : ""}`);
	const team = source === "linear" ? config.team : workspace.project ?? config.team;
	const key = JSON.stringify([source, source === "local" ? workspace.top : fold(text(team) ?? "")]);
	if (source === "trello") {
		notes.add(`Trello: unassigned cards only (${repo(workspace)}).`);
		return { ...workspace, key, instance: "", todo };
	}
	// list-fields implies config paths. Do not use the prompt's sticky fallback on a failed probe.
	const run = await ttt.run(["config", "paths", "--json"]);
	const paths = run.code === 0 ? parsePaths(run.stdout) : undefined;
	const names = paths ? listingNames(paths, config.currentUser) : undefined;
	if (!names) notes.add(`${repo(workspace)}: current user not known (ttt config${paths ? "" : " paths"}); incomplete.`);
	if (source !== "itsaplan") return { ...workspace, key, instance: "", todo, names };
	// Without its settings the workspace is kept apart: a ticket listed twice is better than one left out.
	const plan = (paths && planScope(paths)) ?? { instance: ttt.cwd, project: "" };
	return { ...workspace, key: JSON.stringify([source, plan.instance, fold(plan.project)]), instance: plan.instance, todo, names };
}

async function tier(board: Board, priorities: string, notes: Set<string>): Promise<Candidate[]> {
	const user = board.source === "trello" ? "unassigned" : "any";
	const data = await dataOf(board.ttt, ["show", "--remote", "--any-cycle", "--user", user, "--status", board.todo, "--priority", priorities], "show");
	if (data.truncated === true) throw new Error(`truncated ${priorities} list; order or dependencies incomplete`);
	if (data.truncated !== false || !Array.isArray(data.tickets) || data.count !== data.tickets.length || data.remote === false) throw new Error("incomplete list");
	const found: Candidate[] = [], wanted = priorities.split(",");
	for (const value of data.tickets) {
		const t = record(value), id = t.id, priority = t.priority, status = text(t.status);
		if (!validId(id) || !status || !isPriority(priority)) throw new Error("invalid ticket");
		if (fold(status) !== fold(board.todo) || !wanted.includes(PRIORITIES[priority]!)) continue;
		const { children = [], blockers = [] } = t;
		if (!Array.isArray(children) || !Array.isArray(blockers)) throw new Error(`invalid dependencies for ${id}`);
		if (t.blockers === undefined) notes.add(`Blockers not known: ${repo(board)}`);
		if (t.children === undefined) notes.add(`Children not known: ${repo(board)}`);
		const open = children.some(c => !["completed", "canceled"].includes(String(record(c).statusType)));
		const created = Date.parse(String(t.createdAt)), due = text(t.dueDate), parent = t.parentIssueId;
		if (parent !== undefined && !validId(parent)) throw new Error(`invalid parent for ${id}`);
		if (due && (!/^\d{4}-\d{2}-\d{2}(?:T\S+)?$/.test(due) || !Number.isFinite(Date.parse(due)))) throw new Error(`invalid due date for ${id}`);
		const owner = assignment(t, board);
		if (board.source === "local" && (t.children === undefined || t.blockers === undefined)) owner.unknown = "local dependencies not known";
		found.push({ boards: [board], sourceId: text(t.sourceId), id, priority, title: oneLine(t.title, 44), due, parent, created: Number.isFinite(created) ? created : Infinity,
			...owner, reason: open ? "has open sub-tickets" : blockers.length ? `blocked by ${oneLine(blockers.join(", "), 80)}` : undefined });
	}
	return found;
}

function compare(a: Candidate, b: Candidate): number {
	const due = (t: Candidate) => t.due ? Date.parse(t.due) : Infinity;
	return (a.priority || 5) - (b.priority || 5) || due(a) - due(b) || a.created - b.created || a.id.localeCompare(b.id);
}

/** A team may span several repositories. A failed list cannot rule out a shared ticket. */
function merge(rows: Candidate[], boards: Board[]): Candidate[] {
	const unique = new Map<string, Candidate>();
	for (const t of rows) {
		const board = t.boards[0]!, key = board.source !== "local" && t.sourceId ? `${board.source}:${board.instance}:${t.sourceId}` : `${board.key}:${fold(t.id)}`, existing = unique.get(key);
		if (!existing) {
			t.boards = [board, ...boards.filter(b => b !== board && b.key === board.key)];
			unique.set(key, t);
		} else {
			if (!existing.boards.includes(board)) existing.boards.push(board);
			existing.reason ??= t.reason;
			existing.unknown ??= t.unknown;
			existing.parent ??= t.parent;
			if (existing.other !== t.other) existing.unknown = "assignee differs across workspaces";
		}
	}
	return [...unique.values()].sort(compare);
}

function branchFor(t: Candidate, id: string, all: Board[]): string | undefined {
	const number = /(?:^|[-#])(\d+)$/.exec(id)?.[1];
	const forgePart = number && new RegExp(`(?:^|/)${number}-`);
	const mine = t.boards[0]!;
	for (const board of mine.source === "linear" ? all.filter(b => b.source === "linear") : t.boards) {
		const forge = board.source === "github" || board.source === "gitlab";
		const branch = board.branches?.find(name => branchNames(name, id) || (forge && forgePart && forgePart.test(name)));
		if (branch) return `branch ${oneLine(branch, 100)}`;
	}
	return undefined;
}

interface Check { held?: string; unknown?: string }
/** Share a parent's answer across siblings. Every process, including parent checks, spends one slot. */
function ownerLook(now: () => number, deadline: AbortSignal) {
	const cache = new Map<string, Promise<Check>>();
	let failures = 0;
	const stopped = () => deadline.aborted || cache.size >= MAX_ASKS || failures >= WIDTH;
	async function ask(board: Board, id: string): Promise<Check> {
		if (!board.sb) return {};
		const owners = await board.sb.here(id);
		if (!owners) { failures++; return { unknown: "sb owner failed" }; }
		if (owners.gaps.length) return { unknown: `sb could not read ${owners.gaps.join(", ")}` };
		const holder = owners.rows.find(row => holds(row, now()));
		return holder ? { held: describeRow(holder) } : {};
	}
	async function check(t: Candidate, id: string): Promise<Check> {
		for (const b of t.boards) {
			if (!b.sb) continue;
			const key = `${b.ttt.cwd}\0${fold(id)}`;
			let answer = cache.get(key);
			if (!answer) {
				if (stopped()) return { unknown: `sb not asked: ${id} (${repo(b)})` };
				answer = ask(b, id);
				cache.set(key, answer);
			}
			const result = await answer;
			if (result.held || result.unknown) return result;
		}
		return {};
	}
	return { check, stopped };
}

export async function next(workspaces: NextWorkspace[], limit: number, now: () => number, deadline: AbortSignal, signal?: AbortSignal): Promise<ActionResult> {
	const problems: string[] = [], notes = new Set<string>(), free: Candidate[] = [], left: string[] = [], searched: string[] = [], unknown: string[] = [];
	const urgent = new Map<string, number>(), others = new Map<string, number>(), assignedRows: Candidate[] = [];
	const lookup = ownerLook(now, deadline);
	const label = (t: Candidate) => workspaces.length > 1 ? ` (${repo(t.boards[0]!)})` : "";
	function failed(b: NextWorkspace, source: string, error: unknown) {
		signal?.throwIfAborted();
		if (isAbort(error) && !deadline.aborted) throw error;
		problems.push(`${repo(b)}: ${source}: ${oneLine(error instanceof Error ? error.message : "failed", 160)}; tickets not known`);
	}
	const boards: Board[] = [], unread = new Set<string>();
	for (const workspace of workspaces) {
		try { boards.push(await boardOf(workspace, notes)); }
		catch (error) { unread.add(workspace.source); failed(workspace, "ttt config", error); }
	}
	for (const b of boards) {
		if (unread.has(b.source)) problems.push(`${repo(b)}: not searched because another ${b.source} config failed; tickets not known`);
	}
	let count = 0;
	for (const [tierIndex, priorities] of TIERS.entries()) {
		const active = boards.filter(b => !b.failed && !unread.has(b.source));
		if (!active.length || free.length >= limit) break;
		if (lookup.stopped()) {
			if (!deadline.aborted) problems.push(`Not searched: ${TIERS.slice(tierIndex).flatMap(tier => tier.split(",")).join(", ")} (holder checks used up)`);
			break;
		}
		searched.push(...priorities.split(","));
		const pages = await each(active, 4, async b => {
			try { return await tier(b, priorities, notes); }
			catch (error) { b.failed = true; failed(b, "ttt show", error); return []; }
		});
		const rows = merge(pages.flat(), boards);
		count += rows.length;
		const candidates: Candidate[] = [];
		for (const t of rows) {
			if (t.boards.some(b => b.failed)) t.unknown = "team list not known";
			if (t.unknown || !t.other) { candidates.push(t); continue; }
			assignedRows.push(t);
		}
		const needed = [...new Set(candidates.filter(t => !t.unknown && !t.reason).flatMap(t => t.boards))].filter(b => !b.branches);
		const branches = each(needed, 4, async b => {
			try {
				const read = await each(b.tops, 2, top => remoteBranches(b.ttt, top));
				const heads = read.some(Boolean) ? read.flatMap(r => r ?? []) : undefined;
				if (!heads) notes.add(`Branches: no remote (${repo(b)})`);
				b.branches = heads ?? [];
			} catch (error) { b.failed = true; failed(b, "git", error); }
		});
		let index = 0;
		while (index < candidates.length && free.length < limit) {
			if (lookup.stopped()) {
				const rest = candidates.slice(index).filter(t => !t.reason && !t.unknown);
				if (rest.length) problems.push(`sb not asked: ${rest.map(t => t.id).join(", ")}; holders not known`);
				break;
			}
			const batch = candidates.slice(index, index + Math.min(WIDTH, limit - free.length));
			const check = async (t: Candidate) => {
				if (t.reason || t.unknown || t.boards.some(b => b.failed)) return;
				// The first batch overlaps git. Later batches can skip tickets the refs already rule out.
				t.reason = branchFor(t, t.id, boards);
				if (t.reason) return;
				try {
					const answer = await lookup.check(t, t.id);
					t.reason = answer.held;
					t.unknown = answer.unknown;
				} catch (error) {
					if (!deadline.aborted || signal?.aborted) throw error;
					t.unknown = "sb owner timed out";
				}
			};
			await Promise.all([branches, each(batch, WIDTH, check)]);
			for (const t of batch) {
				if (t.boards.some(b => b.failed)) t.unknown = "source not known";
				if (t.unknown) { unknown.push(`${t.id}${label(t)} ${t.unknown}`); continue; }
				const reason = t.reason ?? branchFor(t, t.id, boards);
				if (reason) left.push(`${t.id}${label(t)} ${reason}`);
				else free.push(t);
			}
			index += batch.length;
		}
		await branches;
	}
	await each(free, WIDTH, async t => {
		if (!t.parent) return;
		let answer: Check;
		try { answer = await lookup.check(t, t.parent); }
		catch (error) {
			if (!deadline.aborted || signal?.aborted) throw error;
			answer = { unknown: "sb owner timed out" };
		}
		t.context = [`part of ${t.parent}`, answer.held ?? answer.unknown, branchFor(t, t.parent, boards)].filter(Boolean).join("; ");
	});
	signal?.throwIfAborted();
	for (const t of assignedRows) {
		if (t.boards.some(b => b.failed)) { unknown.push(`${t.id}${label(t)} source not known`); continue; }
		const counts = t.priority === 1 ? urgent : others, key = t.priority === 1 ? t.other! : PRIORITIES[t.priority]!;
		counts.set(key, (counts.get(key) ?? 0) + 1);
	}
	if (deadline.aborted) problems.push("10 s deadline reached; remaining sources not known.");
	if (unknown.length) problems.push("Not known:", ...unknown.slice(0, REASONS), ...(unknown.length > REASONS ? [`${unknown.length - REASONS} more unknown`] : []));
	const assigned = [
		...[...urgent].map(([person, n]) => `${oneLine(person.split("@")[0], 40)} ${n} urgent`),
		...[...others].map(([priority, n]) => `${n} ${priority}`),
	];
	const noSb = workspaces.some(w => !w.sb);
	const total = problems.length || boards.some(b => !b.names && b.source !== "trello") ? "(incomplete)" : `of ${count}`;
	const statuses = [...new Set(boards.map(b => oneLine(b.todo, 40)))].join("/");
	const lines = [
		`${free.length} ${noSb ? "candidates" : "free"} ${total} ${statuses}${searched.length ? `, ${searched.join(", ")}` : ""}, any cycle (${workspaces.map(repo).join(", ")})`,
		...notes, ...problems,
		...(noSb ? ["Holders not known: no sb here"] : []),
		...free.map(t => `${t.id} ${PRIORITIES[t.priority]} ${t.due ? `due ${t.due.slice(0, 10)}` : "-"} ${t.title}${label(t)}${t.context ? ` (${t.context})` : ""}`),
		...(assigned.length || left.length ? ["Left out:"] : []),
		...(assigned.length ? [`assigned to others: ${assigned.join(", ")}`] : []),
		...left.slice(0, REASONS),
		...(left.length > REASONS ? [`${left.length - REASONS} more left out.`] : []),
		"Boxes: not asked; a give asks them.",
	];
	return { text: lines.join("\n"), details: { action: "next", tickets: free.map(t => ({ id: t.id, repo: t.boards[0]!.ttt.cwd, priority: t.priority, dueDate: t.due, title: t.title, parent: t.parent })), left, assigned, problems, unknown } };
}
