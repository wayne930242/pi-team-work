/**
 * release: one ticket from In Progress back to Todo, by one status write and
 * nothing else, when its work came back to sb's pool and stood there a day
 * untaken. Whatever does not answer counts against it. It is read once in
 * full, right before the write once more for who took it meanwhile, and once
 * after it, with a new question to the other devices: ttt has no write that holds only while the ticket is as it was
 * read, so work that begins during the write is named, not undone.
 */

import { age, type Clock, DAY, fold, isAbort, mentions, oneLine, text } from "../around.ts";
import { boundTip, lookBranches } from "../branches.ts";
import type { Project } from "../project.ts";
import { askOwners, cameBack, type CameBack, describeBack, describeRow, holds, isRecordOnly, KEPT_MS, NOT_ASKED, type PoolItem, type Sb } from "../sb.ts";
import { readTicket, type TicketDoc } from "../ticket.ts";
import { type Capabilities, dataOf, TeamWorkRefusal, type Ttt } from "../ttt.ts";
import { JSON_TTT, statusNames } from "./claims.ts";
import { holdingOrder } from "./close.ts";
import type { ActionResult } from "./types.ts";

const UNTAKEN_MS = DAY;
const RECENT_MS = 3 * DAY;

export interface ReleaseContext {
	clock: Clock;
	project: Project;
	sb: Sb | undefined;
	/** The names of the one current user at the source, folded. */
	names(): Promise<string[]>;
}

function stays(ticket: string, why: string[]): ActionResult {
	return { text: [`Not released: ${ticket} stays as it is. Nothing was changed.`, ...why.map((w) => `- ${w}`)].join("\n"), details: { action: "release", ticket, released: false, why } };
}

function ticketReasons({ ticket }: TicketDoc, names: string[], progress: string): string[] {
	const others = ticket.assignees.length === 0 || !ticket.assignees.every((a) => names.includes(fold(a)));
	return [
		...(ticket.status !== progress ? [`it is ${oneLine(ticket.status, 40)}, not ${progress}`] : []),
		...(others ? [`it is assigned to ${ticket.assignees.map((a) => oneLine(a, 60)).join(", ") || "nobody"}, not to the current user alone`] : []),
	];
}

/** A handoff waits until somebody takes the work up: one from before the item's last claim or return was read since. */
function handoffReasons({ handoffs: [handoff] }: TicketDoc, moved: number | undefined): string[] {
	if (!handoff || (moved !== undefined && Date.parse(handoff.at) <= moved)) return [];
	return [`a handoff by ${oneLine(handoff.by, 60)} waits on it: read it with action=pickup`];
}

/** `held`: who has it. `open`: what speaks against a release and is no taker: a list, or whoever did not say. */
interface Holders {
	held: string[];
	open: string[];
	/** The devices with no answer left this minute, which speak against it too. */
	limited: string[];
	/** Whether any device answered. */
	answered: boolean;
}
const didNotSay = (device: string, why = "rate limited") => `${device} did not say (${why})`;
/** What speaks against a release. */
const against = ({ held, open, limited }: Holders) => [...held, ...open, ...limited.map((d) => `${didNotSay(d)}: ask again in a minute`)];

async function holdersOf(sb: Sb, ticket: string, items: PoolItem[] | undefined, clock: Clock): Promise<Holders> {
	const owners = (await askOwners(sb, [ticket], clock)).get(ticket);
	if (!owners) return { held: [], open: ["sb did not answer who has it"], limited: [], answered: false };
	const silent = (why: string) => owners.silent.filter((s) => s.why === why).map((s) => s.device), never = silent("not asked"), limited = silent("rate limited");
	// The user's own claim at the source is a pool record that says so; a claim without a session that no record here explains may be anybody's.
	const unexplained = owners.rows.filter((r) => isRecordOnly(r) && r.relation === "claimed" && !items?.some((i) => i.id === r.item && i.userHeld)).map((r) => `${r.item ?? "its pool item"} is claimed`);
	const held = [
		...owners.rows.filter((r) => holds(r, clock.now())).map(describeRow),
		...(items ? unexplained.map((u) => `${u}, and this project's pool does not say by whom`) : []),
		...owners.peers.flatMap((p) => (p.hit ? [`it is held on ${p.device}${p.relation ? ` (${p.relation})` : ""}`] : [])),
	];
	return { held, limited, answered: owners.peers.length > 0, open: [
		...(items ? [] : unexplained.map((u) => `${u}, and sb did not say by whom`)),
		...owners.peers.flatMap((p) => (!p.hit && p.listed ? [`it is on a list on ${p.device}`] : [])),
		...owners.silent.filter((s) => s.why !== "not asked" && s.why !== "rate limited").map((s) => didNotSay(s.device, s.why)),
		...(never.length > 0 ? [`${never.join(", ")} ${never.length === 1 ? "was" : "were"} not asked about it. A device is not asked when ${NOT_ASKED}. A release needs every device's answer`] : []),
		...(owners.gaps.length > 0 ? [`sb could not read ${owners.gaps.join(", ")}`] : []),
	] };
}

const isOf = (item: PoolItem, ticket: string) => (item.ticket !== undefined && fold(item.ticket) === fold(ticket)) || mentions(item.subject, ticket);

const busyItems = (items: PoolItem[], ticket: string) => items.filter((i) => isOf(i, ticket) && !["open", "done", "dropped"].includes(i.state) && !i.userHeld).map((i) => `pool item ${i.id} is ${i.state}`);

/** `moved`: when its work was last claimed or given back. */
function poolReasons(items: PoolItem[] | undefined, ticket: string, now: number): { why: string[]; back?: CameBack; moved?: number } {
	if (!items) return { why: ["sb did not answer what is in the pool"] };
	const own = items.filter((i) => isOf(i, ticket)), busy = busyItems(items, ticket);
	if (busy.length > 0) return { why: busy };
	const waiting = own.filter((i) => i.state === "open"), back = cameBack(waiting, ticket), since = Math.max(...waiting.flatMap((i) => i.since ?? []));
	if (!back) return { why: ["nobody gave its work back to the pool; only work that came back and that nobody took for a day goes to Todo"] };
	if (now - since < UNTAKEN_MS) return { why: [`its work came back ${age(now - since)} ago; it goes to Todo after a day`], moved: since };
	return { why: [], back, moved: since };
}

async function branchReasons(ttt: Ttt, project: Project, ticket: string, items: PoolItem[], now: number): Promise<{ why: string[]; left: string[] }> {
	const look = await lookBranches(ttt, project, [ticket]), recent = (branch: string, at: number) => (now - at < RECENT_MS ? [`${oneLine(branch, 80)} has a commit of ${age(now - at)} ago`] : []);
	const bound = await Promise.all(items.flatMap((i) => (i.bound && i.state === "open" && isOf(i, ticket) ? [boundTip(ttt, i.bound, ticket)] : [])));
	const why = [...new Set([
		...look.tips(ticket).flatMap((t) => recent(t.branch, t.at)),
		...bound.flatMap((b) => ("unread" in b ? [oneLine(b.unread, 200)] : recent(b.branch, b.at))),
		...look.far(ticket).map((b) => `${oneLine(b.branch, 80)} (${oneLine(b.path, 60)}) has no checkout here, so its age is not known`),
		...look.problems.map((p) => oneLine(p, 160)),
	])];
	return { why, left: [...look.left, ...bound.flatMap((b) => ("left" in b ? b.left : []))].map((l) => oneLine(l, 160)) };
}

async function orderReasons(ttt: Ttt, ticket: string): Promise<string[]> {
	try {
		const order = await holdingOrder(ttt, ticket);
		return order ? [`work order ${order.id} holds it`] : [];
	} catch (error) {
		if (!(error instanceof TeamWorkRefusal)) throw error;
		return ["the work orders could not be read"];
	}
}

export async function release(ttt: Ttt, given: string, caps: Capabilities, look: ReleaseContext): Promise<ActionResult> {
	const { clock, sb } = look;
	if (!caps.features.includes("json")) return stays(given, [`release needs ttt ${JSON_TTT} or later to see what a write did; this is ${caps.ttt}`]);
	if (caps.workspace?.source === "local") return stays(given, ["a local board is not released this way: move the ticket there yourself"]);
	const config = await dataOf(ttt, ["config", "show"], "config show"), { progress, todo } = statusNames(config);
	const doc = await readTicket(ttt, given), id = doc.ticket.id, names = await look.names();
	const first = [
		...(text(config.statusSource) !== "remote" ? ["this workspace keeps status changes to itself (status_source is not remote)"] : []),
		...(progress && todo ? ticketReasons(doc, names, progress) : ["this workspace maps no In Progress or Todo status"]),
		...(sb ? [] : ["sb is not here to say who has it"]),
	];
	if (first.length > 0 || !sb || !progress || !todo) return stays(id, first);

	const items = await sb.items(), holders = await holdersOf(sb, id, items, clock), pool = poolReasons(items, id, clock.now());
	const quick = [...handoffReasons(doc, pool.moved), ...against(holders), ...pool.why];
	if (quick.length > 0) return stays(id, quick);
	const branches = await branchReasons(ttt, look.project, id, items ?? [], clock.now()), slow = [...branches.why, ...await orderReasons(ttt, id)];
	if (slow.length > 0) return stays(id, slow);

	// Fetching took a while; whoever took it since keeps it.
	const itemsBefore = await sb.items(), holdersNow = await holdersOf(sb, id, itemsBefore, clock), asked = clock.now(), itemsNow = await sb.items(), poolNow = poolReasons(itemsNow, id, clock.now()), docNow = await readTicket(ttt, id);
	const again = [...against(holdersNow), ...poolNow.why, ...ticketReasons(docNow, names, progress), ...handoffReasons(docNow, poolNow.moved)], { back } = poolNow;
	if (again.length > 0 || !back) return stays(id, again);
	await dataOf(ttt, ["status", id, "--set", "todo"], "status");

	// The write stands whatever follows. A stop ends the reading, and the reply says what it did not come to.
	const missed: string[] = [];
	const reread = async <T>(what: string, read: () => Promise<T>): Promise<T | undefined> => {
		if (missed.length === 0) {
			try {
				return await read();
			} catch (error) {
				if (!isAbort(error)) throw error;
			}
		}
		missed.push(what);
		return undefined;
	};
	// Until then sb would only repeat what the devices said before the write.
	const kept = holdersNow.answered ? asked + KEPT_MS - clock.now() : 0;
	// The ticket first: a start takes its hold in sb before it writes to the tracker, so whoever shows here has a row there.
	const after = await reread("the ticket's status", async () => {
		if (kept > 0) await clock.sleep(kept);
		return readTicket(ttt, id).then((d) => d.ticket.status, (error: unknown) => {
			if (isAbort(error)) throw error;
			return undefined;
		});
	});
	const itemsAfter = await reread("the pool", () => sb.items()), holdersAfter = await reread("who has it", () => holdersOf(sb, id, itemsAfter, clock));
	const taken = [...new Set([...holdersAfter?.held ?? [], ...(itemsAfter ? busyItems(itemsAfter, id) : [])])], unconfirmed = missed.includes("the ticket's status");
	const notRead = missed.length > 0 ? [`Not read again after the write, because the call was stopped: ${missed.join(", ")}.`] : [];
	const details = { action: "release", ticket: id, released: true, from: progress, to: todo, cameBack: back, ...(missed.length > 0 ? { notReadAgain: missed } : {}) };
	if (taken.length > 0) {
		const again = `team_work action=start ticket=${id} there puts it back to ${progress}. Nothing more was written.`;
		const next = after === progress ? `The ticket reads ${progress} again: nothing is left to do.`
			: after === todo ? `The ticket reads ${todo}. Tell whoever has it: ${again}`
			: after === undefined ? `What the ticket reads now is not known. Look at it: if it reads ${todo}, tell whoever has it: ${again}`
			: `The ticket reads ${oneLine(after, 40)}: somebody moved it there meanwhile. Tell whoever has it; a start may be refused. Nothing more was written.`;
		return { text: [`Released ${id}: ${progress} → ${todo}, but it was taken during the write:`, ...taken.map((t) => `- ${t}`), next, ...notRead].join("\n"), details: { ...details, takenMeanwhile: taken } };
	}
	if (after !== todo && !unconfirmed) throw new TeamWorkRefusal(`The tracker did not confirm the release of ${id}: ttt reported a write, and the ticket reads ${after ? oneLine(after, 40) : "as unknown"} instead of ${todo}. Look at the ticket; nothing was retried.`);
	const unread = [...holdersAfter?.open ?? [], ...(holdersAfter?.limited ?? []).map((d) => didNotSay(d)), ...(itemsAfter || missed.includes("the pool") ? [] : ["sb did not answer what is in the pool"])];
	const doubts = [...(unread.length > 0 ? [`Not known after the write: ${unread.join("; ")}.`] : []), ...notRead];
	return {
		text: [
			`Released ${id}: ${progress} → ${todo}${unconfirmed ? ", as ttt reported it" : ""}. Only its status changed; it is still assigned to the current user, and its work is still in the pool: claim it there as ${back.item}, not by the ticket, which this computer keeps as claimed.`,
			describeBack(back, clock.now()),
			...(branches.left.length > 0 ? [`Left out: ${branches.left.join("; ")}; no branch of ${id} from there is here.`] : []),
			...(doubts.length > 0 ? [`${doubts.join(" ")} Whoever began on it meanwhile puts it back with action=start.`] : []),
		].join("\n"),
		details,
	};
}
