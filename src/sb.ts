/**
 * sb (pi-straw-boss) as this package reads it: its CLI's `owner` and `pool
 * list`, both read-only. sb is found by the tools its extension registered in
 * this session, so the CLI asked is the one that runs here. Without sb, or
 * when an answer has another shape, the reader gets `undefined`: not known,
 * never "nobody".
 */

import { existsSync, readFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join } from "node:path";
import { type Clock, DAY, each, fold, minute, oneLine, record, text } from "./around.ts";
import { isRecord, type Ttt } from "./ttt.ts";

const PACKAGE = "pi-straw-boss";
const ASK_MS = 15_000;
/** How long sb gives another device to answer (its OWNER_MS). */
export const DEVICE_MS = 5_000;
/** How long sb repeats what the devices said of a ticket before it asks them anew (its COLLECT_MS). */
export const KEPT_MS = 15_000;

/** One sighting of a ticket. Fields as sb's `owner --json` names them. */
export interface OwnerRow {
	kind: string;
	relation: string;
	session?: string;
	name?: string;
	state?: string;
	train?: string;
	since?: number;
	/** The subagent working on it, when sb sees it run. */
	running: boolean;
	/** Its record names the ticket itself; else only its text mentions it. */
	bound: boolean;
	/** Claimed by something sb knows by a word only, not by a session. */
	by?: string;
	device?: string;
	item?: string;
	/** The todo it stands on, on its main's list. */
	todo?: number;
	/** A closed main's work that was reopened or adopted: who has it now has a row of its own. */
	taken?: true;
}
export interface Peer {
	device: string;
	hit: boolean;
	relation?: string;
	/** It is on a list there, which holds nobody up. */
	listed: boolean;
}
export interface Owners {
	rows: OwnerRow[];
	peers: Peer[];
	silent: { device: string; why: string }[];
	/** What sb could not read of its own; an answer with any is no proof that nobody has the ticket. */
	gaps: string[];
}
export interface PoolItem {
	id: string;
	state: string;
	ticket?: string;
	subject?: string;
	/** Held by a person's claim at the source, not by a session. */
	userHeld: boolean;
	/** When and why work on it was given back, newest. */
	back?: CameBack;
	/** Since when nobody took it. */
	since?: number;
	/** When it was last claimed. */
	claimed?: number;
	bound?: { repo: string; ref: string };
}
export interface CameBack {
	at: number;
	why?: string;
	item: string;
}
export interface Sb {
	/** This computer and the other devices, each of which gives an answer for so many tickets a minute. */
	owners(ticket: string): Promise<Owners | undefined>;
	/** This computer alone; undefined also from an sb that cannot leave the devices out. */
	here(ticket: string): Promise<Owners | undefined>;
	/** The project's pool; undefined when sb did not answer or, unless `lenient`, when one entry does not read. */
	items(lenient?: boolean): Promise<PoolItem[] | undefined>;
}

interface ToolSource {
	sourceInfo?: { path?: unknown };
}

/** sb's CLI, from the file of any tool its extension registered here. */
export function sbCli(tools: readonly ToolSource[]): string | undefined {
	for (const path of new Set(tools.map((t) => t.sourceInfo?.path))) {
		if (typeof path !== "string" || !isAbsolute(path) || !path.includes(PACKAGE)) continue;
		for (let dir = dirname(path); dirname(dir) !== dir; dir = dirname(dir)) {
			let name: unknown;
			try { name = record(JSON.parse(readFileSync(join(dir, "package.json"), "utf8"))).name; } catch { continue; }
			const cli = join(dir, "dist", "server", "cli.mjs");
			if (name === PACKAGE && existsSync(cli)) return cli;
			break;
		}
	}
	return undefined;
}

const time = (value: unknown) => {
	const at = typeof value === "string" ? Date.parse(value) : typeof value === "number" ? value : Number.NaN;
	return Number.isFinite(at) ? at : undefined;
};
const rows = (value: unknown): Record<string, unknown>[] | undefined => (value === undefined ? [] : Array.isArray(value) && value.every(isRecord) ? value : undefined);

export function readOwners(doc: unknown): Owners | undefined {
	if (!isRecord(doc) || !Array.isArray(doc.owners)) return undefined;
	const owners = rows(doc.owners), peers = rows(doc.peers), silent = rows(doc.unknown);
	if (!owners || !peers || !silent || !owners.every((o) => text(o.kind) && text(o.relation))) return undefined;
	return {
		rows: owners.map((o) => ({
			kind: String(o.kind), relation: String(o.relation), running: record(o.child).state === "running", bound: o.match === "ticket",
			...(text(o.session) ? { session: String(o.session) } : {}), ...(text(o.name) ? { name: oneLine(o.name, 40) } : {}), ...(text(o.state) ? { state: oneLine(o.state, 40) } : {}),
			...(text(o.train) ? { train: oneLine(o.train, 40) } : {}), ...(text(o.device) ? { device: oneLine(o.device, 40) } : {}), ...(text(o.item) ? { item: oneLine(o.item, 40) } : {}), ...(time(o.since) !== undefined ? { since: time(o.since)! } : {}), ...(isRecord(o.taken) ? { taken: true as const } : {}),
			...((e) => ({ ...(text(e.by) ? { by: oneLine(e.by, 40) } : {}), ...(Number.isSafeInteger(e.todo) ? { todo: Number(e.todo) } : {}) }))(record(Array.isArray(o.evidence) ? o.evidence[0] : undefined)),
		})),
		peers: peers.map((p) => ({ device: oneLine(p.device, 40) || "?", hit: p.hit !== false, listed: p.listed !== undefined, ...(text(p.relation) ? { relation: oneLine(p.relation, 20) } : {}) })),
		silent: silent.map((u) => ({ device: oneLine(u.device, 40) || "?", why: oneLine(u.why, 60) || "no answer" })),
		gaps: [...(Array.isArray(doc.partial) ? doc.partial.map((p) => oneLine(p, 40)) : doc.partial !== undefined ? ["a part"] : []), ...(doc.cars !== undefined ? ["the cars"] : []), ...(doc.net !== undefined ? ["the live mains"] : [])],
	};
}

const ENDED_ITEM = new Set(["done", "dropped"]);

/** The newest return in an item's history: `returned` by who held it, or posted by a move out of a main's list. */
function backOf(item: Record<string, unknown>, id: string): CameBack | undefined {
	let back: CameBack | undefined;
	for (const [i, entry] of (Array.isArray(item.history) ? item.history : []).entries()) {
		const e = record(entry), at = time(e.at);
		if (at === undefined || !(e.what === "returned" || (i === 0 && e.what === "posted" && text(item.movedUid)))) continue;
		const why = oneLine(e.why, 300);
		if (!back || at >= back.at) back = { at, item: id, ...(why ? { why } : {}) };
	}
	return back;
}

function readItem(value: unknown): PoolItem | undefined {
	const item = record(value), task = item.task, id = text(item.id), state = text(item.state);
	if (!id || !state || !isRecord(task)) return undefined;
	const metadata = record(task.metadata), bound = record(metadata.boundBranch), userHeld = record(item.holder).kind === "user" && !isRecord(item.claim);
	const back = userHeld ? undefined : backOf(item, oneLine(id, 40));
	const taken = (Array.isArray(item.history) ? item.history : []).flatMap((e) => (record(e).what === "claimed" ? [time(record(e).at) ?? 0] : []));
	return {
		id: oneLine(id, 40), state: oneLine(state, 20), userHeld,
		...(text(metadata.ticket) ? { ticket: String(metadata.ticket) } : {}), ...(text(task.subject) ? { subject: String(task.subject) } : {}),
		...(back ? { back, since: Math.max(back.at, ...taken) } : {}), ...(taken.length > 0 ? { claimed: Math.max(...taken) } : {}),
		...(text(bound.repo) && text(bound.ref) ? { bound: { repo: String(bound.repo), ref: String(bound.ref) } } : {}),
	};
}

/** An item sb lists that does not read makes the whole answer unusable for a proof; `lenient` leaves it out. */
export function readItems(doc: unknown, lenient = false): PoolItem[] | undefined {
	if (!Array.isArray(doc)) return undefined;
	const items = doc.map(readItem);
	return lenient || items.every(Boolean) ? items.filter((i): i is PoolItem => i !== undefined) : undefined;
}

export function createSb(cli: string, ttt: Ttt): Sb {
	const node = /^node(\.exe)?$/.test(basename(process.execPath)) ? process.execPath : "node";
	const ask = async (args: string[]): Promise<unknown> => {
		try {
			const run = await ttt.exec(node, [cli, ...args], { timeout: ASK_MS });
			return run.code === 0 ? JSON.parse(run.stdout) : undefined;
		} catch (error) {
			if (error instanceof Error && error.name === "AbortError") throw error;
			return undefined;
		}
	};
	return {
		owners: async (ticket) => readOwners(await ask(["owner", ticket, "--json"])),
		here: async (ticket) => readOwners(await ask(["owner", ticket, "--here", "--json"])),
		items: async (lenient = false) => readItems(await ask(["pool", "list", "--project", ttt.cwd]), lenient),
	};
}

/** The owners of each ticket. A device still answering is given its five seconds once, for all tickets together. */
export async function askOwners(sb: Sb, tickets: readonly string[], clock: Clock): Promise<Map<string, Owners | undefined>> {
	const found = new Map<string, Owners | undefined>();
	const ask = async (ids: readonly string[]) => void (await each(ids, 6, async (id) => void found.set(id, await sb.owners(id))));
	await ask(tickets);
	const waiting = tickets.filter((id) => found.get(id)?.silent.some((s) => s.why === "pending"));
	if (waiting.length > 0) {
		await clock.sleep(DEVICE_MS);
		await ask(waiting);
	}
	return found;
}

/** When sb puts no question to a device ("not asked"); as sb does not say which of these it is. */
export const NOT_ASKED = "the project is not shared with it, one side lacks dispatch trust, its sb is too old for it, or sb here cannot tell the ticket's project";

/** Half of what a device answers in a minute; the other half is for the starts, which must not begin what it holds. */
const BATCH = 6;
const MINUTE = 60_000;
/** How long one look goes on asking devices. */
const ASKING_MS = 4 * MINUTE;

/** Why nothing is known of the other devices for a ticket: sb did not answer, no device answered about the ones before it, or the time ran out. */
export type Left = "failed" | "no answers" | "time";

/**
 * The owners of a list of tickets, the first ones first: six a minute, each
 * six read again while sb still has their answers. It ends after a fair time,
 * and early when no device answers at all. `left`: what they said nothing of,
 * and why; one that is in `found` too met a device with no answer to give any more.
 */
export async function askInBatches(sb: Sb, tickets: readonly string[], clock: Clock): Promise<{ found: Map<string, Owners>; left: Map<string, Left> }> {
	const found = new Map<string, Owners>(), left = new Map<string, Left>(), end = clock.now() + ASKING_MS;
	const leave = (ids: readonly string[], why: Left) => ids.forEach((id) => left.set(id, why));
	let queue = [...tickets];
	while (queue.length > 0) {
		const batch = queue.slice(0, BATCH), rest = queue.slice(BATCH), answers = await askOwners(sb, batch, clock), limited: string[] = [], whys = new Set<string>();
		let heard = false;
		for (const id of batch) {
			const owners = answers.get(id);
			if (!owners) {
				left.set(id, "failed");
				continue;
			}
			found.set(id, owners);
			heard ||= owners.peers.length > 0;
			for (const s of owners.silent) whys.add(s.why);
			if (owners.silent.some((s) => s.why === "rate limited") && !owners.peers.some((p) => p.hit)) limited.push(id);
		}
		if (![...answers.values()].some(Boolean)) {
			leave(rest, "failed");
			break;
		}
		queue = [...limited, ...rest];
		const used = heard || [...whys].some((w) => w !== "not asked");
		if (used && !heard && !whys.has("rate limited")) {
			leave(queue, "no answers");
			break;
		}
		if (queue.length === 0) break;
		if (!used) continue;
		if (clock.now() + MINUTE > end) {
			leave(queue, "time");
			break;
		}
		await clock.sleep(MINUTE);
	}
	return { found, left };
}

/** When and why work on the ticket last came back to the pool, by the items that are not ended. */
export function cameBack(items: readonly PoolItem[], ticket: string): CameBack | undefined {
	const backs = items.flatMap((i) => (i.back && i.ticket && fold(i.ticket) === fold(ticket) && !ENDED_ITEM.has(i.state) ? [i.back] : []));
	return backs.sort((a, b) => b.at - a.at)[0];
}

export function describeBack(back: CameBack, now?: number): string {
	const when = now === undefined ? `on ${minute(back.at)} (${back.item})` : `${Math.floor((now - back.at) / DAY) > 0 ? `${Math.floor((now - back.at) / DAY)} d` : `${Math.max(0, Math.floor((now - back.at) / 3600_000))} h`} ago (${minute(back.at)}, ${back.item})`;
	return `Came back to the pool ${when}${back.why ? `: ${back.why}` : "."}`;
}

const ENDED = new Set(["done", "landed", "returned", "dropped"]);
export const isCar = (row: OwnerRow) => row.kind === "car" || row.kind === "train" || row.kind === "integrator";
/** The user's own claim at the source as the local store records it, or an open item: nobody's session has the work. */
export const isRecordOnly = (row: OwnerRow) => row.kind === "pool" && (row.relation === "open" || (row.relation === "claimed" && !row.session && !row.by && !row.device));
/** A closed main's record that sb opens no more: it was taken over, or is over a day old (its CLOSEOUT_MS). sb never deletes one. */
const isPast = (row: OwnerRow, now: number) => row.kind === "closeout" && (row.taken === true || (row.since !== undefined && now - row.since > DAY));
/** Whatever could still be at work, or be taken up again: also a main that died and one that closed within the day. */
export const holds = (row: OwnerRow, now: number) => !ENDED.has(row.relation) && !isRecordOnly(row) && !isPast(row, now);
/** Somebody who works on it or will: alive, and more than a reply owed. */
export const works = (row: OwnerRow) => !ENDED.has(row.relation) && !isRecordOnly(row) && row.kind !== "closeout" && row.relation !== "owes" && row.relation !== "unknown" && row.state !== "dead" && row.state !== "closed";

export function describeRow(row: OwnerRow): string {
	if (isCar(row)) return `a car is on its way (${row.relation}${row.train ? `, train ${row.train}` : ""})`;
	if (row.kind === "closeout") return `the closeout of ${row.name ? `«${row.name}»` : "a closed main"} lists it (${row.relation})`;
	const state = row.state === "dead" ? ", dead" : "";
	return `${row.name ? `«${row.name}»` : row.device ? `${row.kind} on ${row.device}` : "a session"} has it (${row.relation}${state})`;
}
