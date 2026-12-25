/**
 * claims: read-only. The current user's tickets that stand still, by the
 * tracker, sb's owner lookup, the branches that name them and their open
 * merge requests. It lists; what to do about a ticket is for its reader. What
 * could not be read, and a device that did not say, is named and never counts
 * as "nobody": then only the age of the work decides.
 */

import { createHash } from "node:crypto";
import { age, type Clock, DAY, each, fold, oneLine, record, text } from "../around.ts";
import { type BranchLook, lookBranches, type Tip } from "../branches.ts";
import type { Project } from "../project.ts";
import { type OpenRequest, openRequests } from "../requests.ts";
import { askInBatches, cameBack, describeRow, isCar, type Left, NOT_ASKED, type OwnerRow, type Owners, type Sb, works } from "../sb.ts";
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
/** How many tickets ttt lists at most, for one status. */
const LISTED = 500;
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

/** ` in mp (not read: web)`: ttt lists the tickets of the workspace's first team alone. */
function scopeOf(config: Record<string, unknown>): string {
	const team = text(config.team), others = Array.isArray(config.teams) ? config.teams.flatMap((t) => (text(t) && t !== team ? [oneLine(t, 40)] : [])) : [];
	return team ? ` in ${oneLine(team, 40)}${others.length > 0 ? ` (not read: ${others.join(", ")})` : ""}` : "";
}

async function ticketsIn(ttt: Ttt, status: string | undefined, anyCycle: boolean, cut: (status: string) => void): Promise<Found[]> {
	if (!status) return [];
	const { tickets } = await dataOf(ttt, ["show", "--remote", "--user", "me", "--status", status, ...(anyCycle ? ["--any-cycle"] : [])], "show");
	if (!Array.isArray(tickets)) throw new TeamWorkRefusal("ttt show returned no list of tickets.");
	if (tickets.length >= LISTED) cut(status);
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
	/** sb told all this computer knows, so "no owner here" is a fact and not a gap. */
	read: boolean;
	/** Which devices did not say, in words; none when each did. */
	silent: string | undefined;
	/** Read, and every device said no: nobody has it. */
	free: boolean;
	tips: Tip[];
}
/** What a row says of its owner, for the closing words. */
type Holding = "free" | "unsure" | "held";
/** Why a ticket was not put to the other devices. */
const BECAUSE: Partial<Record<Left, string>> = { time: "those answer a few tickets a minute and the oldest claims went first", "no answers": "none answered about the ones before them" };

/** `box-2 did not say (no answer), box-3 was not asked`. */
const silence = (silent: Owners["silent"]) => silent.map((s) => (s.why === "not asked" ? `${s.device} was not asked` : `${s.device} did not say (${s.why})`)).sort().join(", ") || undefined;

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
	const cut = (status: string) => void notes.push(`ttt lists ${LISTED} tickets at most, and it listed as many that are ${status}: there may be more`);
	const [progress, review, closed] = await Promise.all([ticketsIn(ttt, names.progress, true, cut), ticketsIn(ttt, names.review === names.progress ? undefined : names.review, true, cut), ticketsIn(ttt, names.done, false, cut)]);
	const open = [...progress, ...review], ids = open.map((t) => t.id);

	const here = new Map<string, Owners | undefined>();
	const [items, branches] = await Promise.all([
		sb && open.length > 0 ? sb.items(true) : undefined,
		lookBranches(ttt, look.project, ids),
		sb ? each(ids, 6, async (id) => void here.set(id, await sb.here(id))) : undefined,
	]);
	// Whom this computer has at work needs no device's word. Of the others the oldest claims come first, for a long list is not asked to its end.
	const claimedAt = (id: string) => {
		const claims = (items ?? []).flatMap((i) => (i.ticket && fold(i.ticket) === fold(id) ? i.claimed ?? [] : []));
		return claims.length > 0 ? Math.max(...claims) : branches.tips(id)[0]?.at ?? Number.MAX_SAFE_INTEGER;
	};
	const others = ids.filter((id) => !here.get(id)?.rows.some(works)).map((id) => ({ id, at: claimedAt(id) })).sort((a, b) => a.at - b.at).map((x) => x.id);
	const asked = sb ? await askInBatches(sb, others, clock) : { found: new Map<string, Owners>(), left: new Map<string, Left>() };
	/** Why the other devices said nothing of a ticket; undefined when sb put it to them. */
	const leftOf = (id: string) => (asked.found.has(id) ? undefined : asked.left.get(id));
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
	const listed: { ticket: string; group: Group; line: string }[] = [], elsewhere: { ticket: string; device: string }[] = [], unread: string[] = [], unsaid = new Map<string, string[]>(), holdings = new Set<Holding>();
	const add = (t: Found, group: Group, parts: (string | undefined)[], f?: Facts) => {
		if (f) holdings.add(f.owner || f.device ? "held" : f.free ? "free" : "unsure");
		listed.push({ ticket: t.id, group, line: `- ${t.id} «${t.title}» ${parts.filter(Boolean).join(" · ")}` });
	};

	const factsOf = (id: string): Facts => {
		const owners = asked.found.get(id) ?? here.get(id), live = owners?.rows.filter(works) ?? [], read = owners !== undefined && owners.gaps.length === 0 && !owners.rows.some((r) => isCar(r) && r.relation === "unknown");
		const owner = live.find((r) => !isCar(r)) ?? live[0], device = owners?.peers.find((p) => p.hit)?.device, left = leftOf(id), silent = left === "failed" ? "sb did not answer about the other devices" : left ? "other devices not asked" : silence(owners?.silent ?? []);
		return { owners, read, owner, device, silent, free: read && !owner && !device && !silent, tips: branches.tips(id) };
	};
	/** The newest commit, or without a branch the last comment; undefined when neither tells. */
	const lastWork = async (id: string, tips: Tip[]): Promise<{ at: number; says: string } | undefined> => {
		const tip = tips[0];
		if (tip) return { at: tip.at, says: `last commit ${age(now - tip.at)} ago on ${oneLine(tip.branch, 80)}${tip.path ? ` (${oneLine(tip.path, 60)})` : ""}` };
		const at = Date.parse((await docOf(id))?.comments[0]?.createdAt ?? "");
		return Number.isFinite(at) ? { at, says: `no branch, last comment ${age(now - at)} ago` } : undefined;
	};
	const wait = (id: string) => ((back) => (back ? `in the pool, back ${age(now - back.at)} ago${back.why ? `: ${back.why}` : ""}` : undefined))(items && cameBack(items.filter((i) => i.state === "open"), id));
	const ownerSays = (f: Facts, none: string) => (f.owner ? describeRow(f.owner) : f.device ? `held on ${f.device}` : !f.read ? "owner not known" : f.silent ? `${none} here, ${f.silent}` : none);
	const far = (id: string) => branches.far(id).map((b) => `${oneLine(b.branch, 80)} (${oneLine(b.path, 60)}) has no checkout here`);
	const settle = (id: string, f: Facts) => {
		if (sb && !f.read) unread.push(id);
		else if (f.silent && !f.owner && !f.device && !leftOf(id)) unsaid.set(f.silent, [...(unsaid.get(f.silent) ?? []), id]);
	};

	const none = { progress: `no owner`, review: "no owner, no car" };
	await each(progress, 6, async (t) => {
		const f = factsOf(t.id);
		settle(t.id, f);
		const work = await lastWork(t.id, f.tips);
		if (f.free) return add(t, "progress", [none.progress, wait(t.id), work?.says, ...far(t.id)], f);
		if (far(t.id).length > 0 && !(work && f.tips.length > 0 && now - work.at < PROGRESS_MS)) return void notes.push(`${t.id}: ${far(t.id).join(", ")}: when it was last worked on is not known`);
		const taken = f.owner?.since;
		const old = work !== undefined && now - work.at > PROGRESS_MS && !(taken !== undefined && now - taken < PROGRESS_MS);
		if (old) return add(t, "progress", [ownerSays(f, none.progress), wait(t.id), work.says], f);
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
		const read = await each(f.tips.slice(0, 5), 2, (tip) => openRequests(ttt, tip.remote, tip.branch, branches.home));
		const requests = read.flatMap((r) => r ?? []).sort((a: OpenRequest, b: OpenRequest) => b.touched - a.touched), newest = requests[0];
		if (newest && now - newest.touched < REVIEW_MS) return;
		const says = f.tips.length === 0 ? undefined : newest ? `request ${newest.number} open, last touched ${age(now - newest.touched)} ago` : read.some((r) => r === undefined) ? "merge request not read" : `no open request at ${[...new Set(f.tips.slice(0, 5).flatMap((tip) => (tip.remote ? [`${tip.remote.host}/${tip.remote.path}`] : [])))].map((r) => oneLine(r, 80)).join(", ")}`;
		add(t, "review", [ownerSays(f, none.review), work.says, says], f);
	});
	const parents = new Set([...open, ...closed].flatMap((t) => t.parent ?? []));
	const reading = [...closed].sort((a, b) => Number(parents.has(b.id)) - Number(parents.has(a.id)));
	if (reading.length > CLOSED) notes.push(`${reading.length - CLOSED} of ${reading.length} closed tickets were not read for open boxes`);
	await each(reading.slice(0, CLOSED), 4, async (t) => {
		const { open: left, all } = boxes((await docOf(t.id))?.ticket.description ?? "");
		if (left > 0) add(t, "closed", [`${left} of ${all} boxes open`]);
	});

	if (open.length > 0 && !sb) notes.unshift("owners not known: sb is not here, so only age decided");
	else {
		const blank = (id: string) => !here.get(id) && leftOf(id) !== undefined && leftOf(id) !== "failed", part = unread.filter((id) => !blank(id));
		if (part.length > 0) notes.unshift(`owners not known for ${named(part)}: sb did not answer in full, so only age decided`);
		for (const [why, because] of Object.entries(BECAUSE) as [Left, string][]) {
			const ids = unread.filter((id) => blank(id) && leftOf(id) === why);
			if (ids.length > 0) notes.push(`owners not known for ${named(ids)}: sb gave no answer for this computer alone (\`owner --here\`), and the other devices were not asked, because ${because}; only age decided`);
		}
	}
	for (const [who, of] of [...unsaid].sort(([a], [b]) => a.localeCompare(b))) notes.push(`no owner here, ${who}: ${named(of.sort(byId.compare), ROWS)}`);
	if ([...unsaid.keys()].some((who) => who.includes("was not asked"))) notes.push(`a device is not asked when ${NOT_ASKED}`);
	// Of these this computer's own answer is known, and only that.
	const partly = (why: Left) => ids.filter((id) => here.get(id) && leftOf(id) === why).sort(byId.compare), failed = partly("failed"), notAsked = (Object.keys(BECAUSE) as Left[]).flatMap(partly);
	if (failed.length > 0) notes.push(`sb did not answer about the other devices for ${named(failed, ROWS)}: somebody there may have ${failed.length === 1 ? "it" : "them"}`);
	for (const [why, because] of Object.entries(BECAUSE) as [Left, string][]) {
		const of = partly(why);
		if (of.length > 0) notes.push(`${of.length} ticket${of.length === 1 ? " was" : "s were"} not put to the other devices, because ${because}: ${named(of, ROWS)}`);
	}
	notes.push(...problemsOf(branches));
	return report(listed, elsewhere, notes, { progress: progress.length, review: review.length, closed: closed.length }, names, scopeOf(config), holdings, notAsked);
}

const byId = new Intl.Collator("en", { numeric: true });

const named = (ids: string[], max = 12) => `${ids.slice(0, max).join(", ")}${ids.length > max ? ` and ${ids.length - max} more` : ""}`;
const problemsOf = ({ problems, left }: BranchLook) => ((all) => (all.length > 6 ? [...all.slice(0, 6), `${all.length - 6} more repositories did not answer`] : all))([...problems, ...left.map((l) => `${l}: no branch of these tickets was fetched from it before`)]);

function report(listed: { ticket: string; group: Group; line: string }[], elsewhere: { ticket: string; device: string }[], notes: string[], counts: Record<Group, number>, names: ReturnType<typeof statusNames>, scope: string, holdings: ReadonlySet<Holding>, notAsked: string[]): ActionResult {
	const heads: Record<Group, [string, string]> = {
		progress: [names.progress ?? "In Progress", "no owner, or no work for 3 days"],
		review: [names.review ?? "In Review", "no car, no owner, and nothing new for 7 days"],
		closed: [names.done ?? "Done", "boxes of its own checklist are open"],
	};
	const order = Object.keys(heads) as Group[];
	const sorted = [...listed].sort((a, b) => order.indexOf(a.group) - order.indexOf(b.group) || byId.compare(a.ticket, b.ticket));
	const covered = order.map((g) => `${counts[g]} ${heads[g][0]}`).join(", ");
	const list = sorted.length > 0 ? createHash("sha256").update(sorted.map((x) => `${x.group} ${x.ticket}`).join("\n")).digest("hex").slice(0, 8) : undefined;
	const lines = list
		? [`${sorted.length} of your tickets${scope} ${sorted.length === 1 ? "stands" : "stand"} still. This only lists them; no ticket was changed. List ${list}: the same code is the same list.`]
		: [`No ticket of yours${scope} stands still, of ${covered}.`];
	for (const group of order) {
		const own = sorted.filter((x) => x.group === group);
		if (own.length > 0) lines.push("", `${heads[group][0]}, ${own.length} of ${counts[group]} (${heads[group][1]}):`, ...own.slice(0, ROWS).map((x) => x.line), ...(own.length > ROWS ? [`- and ${own.length - ROWS} more: ${own.slice(ROWS).map((x) => x.ticket).join(", ")}`] : []));
	}
	if (elsewhere.length > 0) lines.push("", `Held on another device, which nobody here confirmed as yours: ${elsewhere.sort((a, b) => byId.compare(a.ticket, b.ticket)).map((e) => `${e.ticket} (${e.device})`).join(", ")}`);
	if (notes.length > 0) lines.push("", "Not known:", ...[...new Set(notes)].map((n) => `- ${n}`));
	const groups = new Set(sorted.map((x) => x.group)), next = [
		...(holdings.has("free") && groups.has("progress") ? ["No owner: start it when you begin, or release it once its work stood in the pool for a day."] : []),
		...(holdings.has("unsure") ? ["Owner not known, or a device did not say or was not asked: somebody may be at work on it. Ask there before you start it."] : []),
		...(holdings.has("held") ? ["With an owner: ask that main."] : []),
		...(groups.has("review") ? ["In review: see to its merge."] : []),
		...(groups.has("closed") ? ["Closed with open boxes: tell the user; reopening it is theirs to decide."] : []),
	];
	if (list) lines.push("", next.join(" "));
	return {
		text: lines.join("\n"),
		details: { action: "claims", listed: sorted.map(({ ticket, group }) => ({ ticket, group })), elsewhere, notKnown: [...new Set(notes)], ...(notAsked.length > 0 ? { notAsked } : {}), counts, ...(list ? { list } : {}) },
	};
}
