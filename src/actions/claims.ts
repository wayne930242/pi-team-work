/**
 * claims: read-only. The current user's tickets that stand still, by the
 * tracker, sb's owner lookup, the branches that name them and their open
 * merge requests. It lists; what to do about a ticket is for its reader. What
 * could not be read is named, and never counts as "nobody".
 */

import { createHash } from "node:crypto";
import { age, type Clock, DAY, each, oneLine, record, text } from "../around.ts";
import { type BranchLook, lookBranches, type Tip } from "../branches.ts";
import type { Project } from "../project.ts";
import { type OpenRequest, openRequests } from "../requests.ts";
import { askOwners, cameBack, describeRow, isCar, type OwnerRow, type Owners, type Sb, works } from "../sb.ts";
import { readTicket, type TicketDoc } from "../ticket.ts";
import { type Capabilities, dataOf, TeamWorkRefusal, type Ttt } from "../ttt.ts";
import type { ActionResult } from "./types.ts";

export const JSON_TTT = "3.22.0";
const PROGRESS_MS = 3 * DAY;
const REVIEW_MS = 7 * DAY;
/** Closed tickets whose text one call reads, parents first. */
const CLOSED = 40;
/** Rows in full per group; the rest by id. */
const ROWS = 60;

export interface LookContext {
	clock: Clock;
	project: Project;
	sb: Sb | undefined;
	/** The day's sync, when it is due; what it says when it failed. */
	sync(): Promise<string | undefined>;
}

type Group = "progress" | "review" | "closed";
interface Found {
	id: string;
	title: string;
	parent?: string;
}

/** The status names this workspace uses, as ttt resolves them (its defaults without a mapping). */
export function statusNames(config: Record<string, unknown>) {
	const map = config.statusTransitions ? record(config.statusTransitions) : { todo: "Todo", in_progress: "In Progress", testing: "Testing", done: "Done" };
	return { todo: text(Array.isArray(map.todo) ? map.todo[0] : map.todo), progress: text(map.in_progress), review: text(map.testing), done: text(map.done) };
}

async function ticketsIn(ttt: Ttt, status: string | undefined, anyCycle: boolean): Promise<Found[]> {
	if (!status) return [];
	const { tickets } = await dataOf(ttt, ["show", "--remote", "--user", "me", "--status", status, ...(anyCycle ? ["--any-cycle"] : [])], "show");
	if (!Array.isArray(tickets)) throw new TeamWorkRefusal("ttt show returned no list of tickets.");
	// --status matches a part of a name; "Done" must not take in "Not Done".
	return tickets.map(record).flatMap((t) => (text(t.id) && t.status === status ? [{ id: String(t.id), title: oneLine(t.title, 80), ...(text(t.parentIssueId) ? { parent: String(t.parentIssueId) } : {}) }] : []));
}

/** The boxes of a ticket's own checklist; what stands in a code block is a sample. */
function boxes(description: string): { open: number; all: number } {
	const plain = description.replace(/^ {0,3}(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:^ {0,3}\1[`~]*[ \t]*$|(?![\s\S]))/gm, "");
	const marks = [...plain.matchAll(/^\s*(?:[-*+]|\d+[.)])\s+\[([ xX])\](?=\s|$)/gm)].map((m) => m[1]);
	return { open: marks.filter((m) => m === " ").length, all: marks.length };
}

interface Facts {
	owners: Owners | undefined;
	owner: OwnerRow | undefined;
	device: string | undefined;
	/** sb told all it knows here, so "no owner" is a fact and not a gap. */
	known: boolean;
	tips: Tip[];
}

export async function claims(ttt: Ttt, caps: Capabilities, look: LookContext): Promise<ActionResult> {
	const { clock, sb } = look;
	if (!caps.features.includes("json")) {
		return { text: `claims needs ttt ${JSON_TTT} or later to list tickets; this is ${caps.ttt}. Nothing was looked at.`, details: { action: "claims", listed: [] } };
	}
	const config = await dataOf(ttt, ["config", "show"], "config show"), user = config.currentUser;
	// Without one, `--user me` means everybody: their tickets are not this user's to list.
	if (!(Array.isArray(user) ? user.some((u) => text(u)) : text(user))) {
		throw new TeamWorkRefusal("claims lists the current user's tickets, and this workspace has no current_user. Set one with `ttt config`, then call it again.");
	}
	const notes: string[] = [], synced = await look.sync();
	if (synced && synced !== "synced") notes.push(synced);
	const names = statusNames(config);
	const [progress, review, closed] = await Promise.all([ticketsIn(ttt, names.progress, true), ticketsIn(ttt, names.review === names.progress ? undefined : names.review, true), ticketsIn(ttt, names.done, false)]);
	const open = [...progress, ...review], ids = open.map((t) => t.id);

	const [answers, items, branches] = await Promise.all([
		sb ? askOwners(sb, ids, clock) : new Map<string, Owners | undefined>(),
		sb && open.length > 0 ? sb.items(true) : undefined,
		lookBranches(ttt, look.project, ids),
	]);
	const now = clock.now(), docs = new Map<string, Promise<TicketDoc | undefined>>();
	const docOf = (id: string) => {
		const read = docs.get(id) ?? readTicket(ttt, id).catch((error: unknown) => {
			if (!(error instanceof TeamWorkRefusal)) throw error;
			notes.push(`${id} could not be read: ${oneLine(error.message, 160)}`);
			return undefined;
		});
		docs.set(id, read);
		return read;
	};
	const listed: { ticket: string; group: Group; line: string }[] = [], elsewhere: { ticket: string; device: string }[] = [], unread: string[] = [], silent: string[][] = [];
	const add = (t: Found, group: Group, parts: (string | undefined)[]) => void listed.push({ ticket: t.id, group, line: `- ${t.id} «${t.title}» ${parts.filter(Boolean).join(" · ")}` });

	const factsOf = (id: string): Facts => {
		const owners = answers.get(id), live = owners?.rows.filter(works) ?? [], known = owners !== undefined && owners.gaps.length === 0 && !owners.rows.some((r) => isCar(r) && r.relation === "unknown");
		return { owners, known, owner: live.find((r) => !isCar(r)) ?? live[0], device: owners?.peers.find((p) => p.hit)?.device, tips: branches.tips(id) };
	};
	/** The newest commit, or without a branch the last comment; undefined when neither tells. */
	const lastWork = async (id: string, tips: Tip[]): Promise<{ at: number; says: string } | undefined> => {
		const tip = tips[0];
		if (tip) return { at: tip.at, says: `last commit ${age(now - tip.at)} ago on ${oneLine(tip.branch, 80)}${tip.path ? ` (${oneLine(tip.path, 60)})` : ""}` };
		const at = Date.parse((await docOf(id))?.comments[0]?.createdAt ?? "");
		return Number.isFinite(at) ? { at, says: `no branch, last comment ${age(now - at)} ago` } : undefined;
	};
	const wait = (id: string) => ((back) => (back ? `in the pool, back ${age(now - back.at)} ago${back.why ? `: ${back.why}` : ""}` : undefined))(items && cameBack(items.filter((i) => i.state === "open"), id));
	const ownerSays = (f: Facts, none: string) => (f.owner ? describeRow(f.owner) : f.device ? `held on ${f.device}` : f.known ? none : "owner not known");
	const far = (id: string) => branches.far(id).map((b) => `${oneLine(b.branch, 80)} (${oneLine(b.path, 60)}) has no checkout here`);
	const settle = (id: string, f: Facts) => {
		if (sb && !f.known) unread.push(id);
		if (f.owners?.silent.length && !f.device) silent.push(f.owners.silent.map((s) => `${s.device} (${s.why})`));
	};

	const none = { progress: `no owner`, review: "no owner, no car" };
	await each(progress, 6, async (t) => {
		const f = factsOf(t.id);
		settle(t.id, f);
		const unownedHere = f.known && !f.owner && !f.device, work = await lastWork(t.id, f.tips);
		if (unownedHere) return add(t, "progress", [none.progress, wait(t.id), work?.says, ...far(t.id)]);
		if (far(t.id).length > 0 && !(work && f.tips.length > 0 && now - work.at < PROGRESS_MS)) return void notes.push(`${t.id}: ${far(t.id).join(", ")}: when it was last worked on is not known`);
		const taken = f.owner?.since;
		const old = work !== undefined && now - work.at > PROGRESS_MS && !(taken !== undefined && now - taken < PROGRESS_MS);
		if (old) return add(t, "progress", [ownerSays(f, none.progress), wait(t.id), work.says]);
		if (!f.owner && f.device) return void elsewhere.push({ ticket: t.id, device: f.device });
		if (!work && !(taken !== undefined && now - taken < PROGRESS_MS)) notes.push(`${t.id}: neither a branch nor a comment tells when it was last worked on`);
	});
	await each(review, 4, async (t) => {
		const f = factsOf(t.id);
		settle(t.id, f);
		if (f.owner) return;
		if (f.device) return void elsewhere.push({ ticket: t.id, device: f.device });
		const work = await lastWork(t.id, f.tips);
		if (work && now - work.at < REVIEW_MS) return;
		if (!work || far(t.id).length > 0) return void notes.push(`${t.id}: ${far(t.id).join(", ") || "neither a branch nor a comment"}${far(t.id).length ? ": when it was last worked on is not known" : " tells when it was last worked on"}`);
		const asked = await each(f.tips.slice(0, 5), 2, (tip) => openRequests(ttt, tip.remote, tip.branch, branches.home));
		const requests = asked.flatMap((r) => r ?? []).sort((a: OpenRequest, b: OpenRequest) => b.touched - a.touched), newest = requests[0];
		if (newest && now - newest.touched < REVIEW_MS) return;
		const says = f.tips.length === 0 ? undefined : newest ? `request ${newest.number} open, last touched ${age(now - newest.touched)} ago` : asked.some((r) => r === undefined) ? "merge request not read" : "no open request";
		add(t, "review", [ownerSays(f, none.review), work.says, says]);
	});
	const parents = new Set([...open, ...closed].flatMap((t) => t.parent ?? []));
	const reading = [...closed].sort((a, b) => Number(parents.has(b.id)) - Number(parents.has(a.id)));
	if (reading.length > CLOSED) notes.push(`${reading.length - CLOSED} of ${reading.length} closed tickets were not read for open boxes`);
	await each(reading.slice(0, CLOSED), 4, async (t) => {
		const { open: left, all } = boxes((await docOf(t.id))?.ticket.description ?? "");
		if (left > 0) add(t, "closed", [`${left} of ${all} boxes open`]);
	});

	if (open.length > 0 && !sb) notes.unshift("owners not known: sb is not here, so only age decided");
	else if (unread.length > 0) notes.unshift(`owners not known for ${named(unread)}: sb did not answer in full, so only age decided`);
	if (silent.length > 0) notes.push(`other devices did not say for ${silent.length} ticket${silent.length === 1 ? "" : "s"}: ${[...new Set(silent.flat())].sort().join(", ")}`);
	notes.push(...problemsOf(branches));
	return report(listed, elsewhere, notes, { progress: progress.length, review: review.length, closed: closed.length }, names);
}

const named = (ids: string[], max = 12) => `${ids.slice(0, max).join(", ")}${ids.length > max ? ` and ${ids.length - max} more` : ""}`;
const problemsOf = (b: BranchLook) => (b.problems.length > 6 ? [...b.problems.slice(0, 6), `${b.problems.length - 6} more repositories did not answer`] : b.problems);

function report(listed: { ticket: string; group: Group; line: string }[], elsewhere: { ticket: string; device: string }[], notes: string[], counts: Record<Group, number>, names: ReturnType<typeof statusNames>): ActionResult {
	const heads: Record<Group, [string, string]> = {
		progress: [names.progress ?? "In Progress", "no owner, or no work for 3 days"],
		review: [names.review ?? "In Review", "no car, no owner, and nothing new for 7 days"],
		closed: [names.done ?? "Done", "boxes of its own checklist are open"],
	};
	const order = Object.keys(heads) as Group[], byId = new Intl.Collator("en", { numeric: true });
	const sorted = [...listed].sort((a, b) => order.indexOf(a.group) - order.indexOf(b.group) || byId.compare(a.ticket, b.ticket));
	const covered = order.map((g) => `${counts[g]} ${heads[g][0]}`).join(", ");
	const list = sorted.length > 0 ? createHash("sha256").update(sorted.map((x) => `${x.group} ${x.ticket}`).join("\n")).digest("hex").slice(0, 8) : undefined;
	const lines = list
		? [`${sorted.length} of your tickets stand still. This only lists them; no ticket was changed. List ${list}: the same code is the same list.`]
		: [`No ticket stands still, of ${covered}.`];
	for (const group of order) {
		const own = sorted.filter((x) => x.group === group);
		if (own.length > 0) lines.push("", `${heads[group][0]}, ${own.length} of ${counts[group]} (${heads[group][1]}):`, ...own.slice(0, ROWS).map((x) => x.line), ...(own.length > ROWS ? [`- and ${own.length - ROWS} more: ${own.slice(ROWS).map((x) => x.ticket).join(", ")}`] : []));
	}
	if (elsewhere.length > 0) lines.push("", `Held on another device, which nobody here confirmed as yours: ${elsewhere.sort((a, b) => byId.compare(a.ticket, b.ticket)).map((e) => `${e.ticket} (${e.device})`).join(", ")}`);
	if (notes.length > 0) lines.push("", "Not known:", ...[...new Set(notes)].map((n) => `- ${n}`));
	if (list) lines.push("", "No owner: start it when you begin, or release it once its work stood in the pool for a day. With an owner: ask that main. In review: see to its merge. Closed with open boxes: tell the user; reopening it is theirs to decide.");
	return {
		text: lines.join("\n"),
		details: { action: "claims", listed: sorted.map(({ ticket, group }) => ({ ticket, group })), elsewhere, notKnown: [...new Set(notes)], counts, ...(list ? { list } : {}) },
	};
}
