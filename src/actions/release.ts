/**
 * release: one ticket from In Progress back to Todo, by one status write and
 * nothing else, when its work came back to sb's pool and stood there a day
 * untaken. Whatever does not answer counts against it. It is read once in
 * full and, right before the write, once more for who took it meanwhile.
 */

import { age, type Clock, DAY, fold, mentions, oneLine, text } from "../around.ts";
import { boundTip, lookBranches } from "../branches.ts";
import type { Project } from "../project.ts";
import { askOwners, cameBack, type CameBack, describeBack, describeRow, holds, isRecordOnly, type PoolItem, type Sb } from "../sb.ts";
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

function ticketReasons({ ticket, handoffs }: TicketDoc, names: string[], progress: string): string[] {
	const others = ticket.assignees.length === 0 || !ticket.assignees.every((a) => names.includes(fold(a))), handoff = handoffs[0];
	return [
		...(ticket.status !== progress ? [`it is ${oneLine(ticket.status, 40)}, not ${progress}`] : []),
		...(others ? [`it is assigned to ${ticket.assignees.map((a) => oneLine(a, 60)).join(", ") || "nobody"}, not to the current user alone`] : []),
		...(handoff ? [`a handoff by ${oneLine(handoff.by, 60)} waits on it: read it with action=pickup`] : []),
	];
}

async function ownerReasons(sb: Sb, ticket: string, items: PoolItem[] | undefined, clock: Clock): Promise<string[]> {
	const owners = (await askOwners(sb, [ticket], clock)).get(ticket);
	if (!owners) return ["sb did not answer who has it"];
	return [
		...owners.rows.filter(holds).map(describeRow),
		// The user's own claim at the source is a pool record that says so; a claim without a session that no record here explains may be anybody's.
		...owners.rows.filter((r) => isRecordOnly(r) && r.relation === "claimed" && !items?.some((i) => i.id === r.item && i.userHeld)).map((r) => `${r.item ?? "its pool item"} is claimed, and this project's pool does not say by whom`),
		...owners.peers.flatMap((p) => (p.hit ? [`it is held on ${p.device}${p.relation ? ` (${p.relation})` : ""}`] : p.listed ? [`it is on a list on ${p.device}`] : [])),
		...owners.silent.map((s) => `${s.device} did not say (${s.why})`),
		...(owners.gaps.length > 0 ? [`sb could not read ${owners.gaps.join(", ")}`] : []),
	];
}

const isOf = (item: PoolItem, ticket: string) => (item.ticket !== undefined && fold(item.ticket) === fold(ticket)) || mentions(item.subject, ticket);

function poolReasons(items: PoolItem[] | undefined, ticket: string, now: number): { why: string[]; back?: CameBack } {
	if (!items) return { why: ["sb did not answer what is in the pool"] };
	const own = items.filter((i) => isOf(i, ticket));
	const busy = own.filter((i) => !["open", "done", "dropped"].includes(i.state) && !i.userHeld);
	if (busy.length > 0) return { why: busy.map((i) => `pool item ${i.id} is ${i.state}`) };
	const waiting = own.filter((i) => i.state === "open"), back = cameBack(waiting, ticket), since = Math.max(...waiting.flatMap((i) => i.since ?? []));
	if (!back) return { why: ["nobody gave its work back to the pool; only work that came back and that nobody took for a day goes to Todo"] };
	if (now - since < UNTAKEN_MS) return { why: [`its work came back ${age(now - since)} ago; it goes to Todo after a day`] };
	return { why: [], back };
}

async function branchReasons(ttt: Ttt, project: Project, ticket: string, items: PoolItem[], now: number): Promise<string[]> {
	const look = await lookBranches(ttt, project, [ticket]), recent = (branch: string, at: number) => (now - at < RECENT_MS ? [`${oneLine(branch, 80)} has a commit of ${age(now - at)} ago`] : []);
	const bound = await Promise.all(items.flatMap((i) => (i.bound && i.state === "open" && isOf(i, ticket) ? [boundTip(ttt, i.bound)] : [])));
	return [...new Set([
		...look.tips(ticket).flatMap((t) => recent(t.branch, t.at)),
		...bound.flatMap((b) => ("unread" in b ? [oneLine(b.unread, 200)] : recent(b.branch, b.at))),
		...look.far(ticket).map((b) => `${oneLine(b.branch, 80)} (${oneLine(b.path, 60)}) has no checkout here, so its age is not known`),
		...look.problems.map((p) => oneLine(p, 160)),
	])];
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

	const items = await sb.items(), owners = await ownerReasons(sb, id, items, clock), pool = poolReasons(items, id, clock.now());
	if (owners.length > 0 || pool.why.length > 0) return stays(id, [...owners, ...pool.why]);
	const slow = [...await branchReasons(ttt, look.project, id, items ?? [], clock.now()), ...await orderReasons(ttt, id)];
	if (slow.length > 0) return stays(id, slow);

	// Fetching took a while; whoever took it since keeps it.
	const itemsBefore = await sb.items(), ownersNow = await ownerReasons(sb, id, itemsBefore, clock), itemsNow = await sb.items(), poolNow = poolReasons(itemsNow, id, clock.now());
	const again = [...ownersNow, ...poolNow.why, ...ticketReasons(await readTicket(ttt, id), names, progress)];
	if (again.length > 0 || !poolNow.back) return stays(id, again);
	await dataOf(ttt, ["status", id, "--set", "todo"], "status");
	const after = await readTicket(ttt, id).then((d) => d.ticket.status, () => undefined);
	if (after !== todo) throw new TeamWorkRefusal(`The tracker did not confirm the release of ${id}: ttt reported a write, and the ticket reads ${after ? oneLine(after, 40) : "as unknown"} instead of ${todo}. Look at the ticket; nothing was retried.`);
	return {
		text: `Released ${id}: ${progress} → ${todo}. Only its status changed; it is still assigned to the current user, and its work is still in the pool.\n${describeBack(poolNow.back, clock.now())}`,
		details: { action: "release", ticket: id, released: true, from: progress, to: todo, cameBack: poolNow.back },
	};
}
