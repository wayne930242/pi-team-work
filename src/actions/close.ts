/**
 * close: who closes depends on where the ticket rides. A ticket a local work
 * order holds is the order's: only the copy that writes the order closes it,
 * with `ttt order close --merged`, after the train merged; a copy that
 * handed the order off refuses and says who writes it. A standalone ticket
 * is closed by the main agent with `ttt done -m`.
 */

import { decode } from "@toon-format/toon";
import { readTicket } from "../ticket.ts";
import { TeamWorkRefusal, type Ttt } from "../ttt.ts";
import { type ActionResult, tail } from "./types.ts";

export interface CloseParams {
	ticket: string;
	message?: string;
	mergedSha?: string;
}

export interface OrderTicket {
	id: string;
	state: string;
}

export interface LocalOrder {
	id: string;
	owner: string;
	stage: string;
	handedOff?: { by: string; at: string };
	tickets: OrderTicket[];
}

const LISTED = /^(\S+\/\S+)\s+(open|sealed|merged)\b/;
/** Ticket states that no longer hold a ticket in the order. */
const LEFT = new Set(["dropped", "returned"]);

/** The ids `ttt order list` prints; it lists orders that are not closed. */
export function listedOrders(output: string): string[] {
	return output
		.split("\n")
		.map((line) => LISTED.exec(line.trim())?.[1])
		.filter((id): id is string => id !== undefined);
}

export function parseOrder(raw: string): LocalOrder | undefined {
	let doc: unknown;
	try {
		doc = decode(raw);
	} catch {
		return undefined;
	}
	if (typeof doc !== "object" || doc === null) return undefined;
	const o = doc as Record<string, unknown>;
	if (typeof o.id !== "string" || typeof o.stage !== "string") return undefined;
	const handed = o.handed_off as Record<string, unknown> | undefined;
	const tickets = Array.isArray(o.tickets)
		? o.tickets
				.filter((t): t is Record<string, unknown> => typeof t === "object" && t !== null)
				.map((t) => ({ id: String(t.id ?? ""), state: String(t.state ?? "") }))
		: [];
	return {
		id: o.id,
		owner: typeof o.owner === "string" ? o.owner : "",
		stage: o.stage,
		...(handed && typeof handed === "object" ? { handedOff: { by: String(handed.by ?? "?"), at: String(handed.at ?? "?") } } : {}),
		tickets,
	};
}

/** The local order that holds the ticket: not closed, and the ticket neither dropped nor returned. */
export async function holdingOrder(ttt: Ttt, ticket: string): Promise<LocalOrder | undefined> {
	const listed = await ttt.ok(["order", "list"], "ttt order list");
	for (const id of listedOrders(listed.stdout)) {
		const shown = await ttt.ok(["order", "show", id, "--toon"], `ttt order show ${id}`);
		const order = parseOrder(shown.stdout);
		if (!order) throw new TeamWorkRefusal(`ttt order show ${id} --toon printed no order this package can read.`);
		if (order.stage === "closed") continue;
		if (order.tickets.some((t) => t.id === ticket && !LEFT.has(t.state))) return order;
	}
	return undefined;
}

export async function close(ttt: Ttt, params: CloseParams): Promise<ActionResult> {
	const doc = await readTicket(ttt, params.ticket);
	const id = doc.ticket.id;
	const order = await holdingOrder(ttt, id);

	if (order) {
		if (order.handedOff) {
			throw new TeamWorkRefusal(
				`Work order ${order.id} holds ${id}, and this copy of it is read-only: ${order.handedOff.by} handed it off at ${order.handedOff.at}. The order's writer is the copy that imported that handoff; close ${id} from that copy with \`ttt order close ${order.id} --merged <sha>\`.`,
			);
		}
		if (!params.mergedSha) {
			throw new TeamWorkRefusal(`Work order ${order.id} holds ${id}: it closes with the train's merge commit. Pass mergedSha once the train merged.`);
		}
		const run = await ttt.run(["order", "close", order.id, "--merged", params.mergedSha]);
		const said = [run.stdout, run.stderr].filter((s) => s.trim()).join("\n");
		if (run.code !== 0) throw new TeamWorkRefusal(`ttt order close ${order.id} refused (exit ${run.code}):\n${tail(said, 25)}`);
		const note = params.message ? "\nThe order's close writes its own comment (MR, merge commit, version, order id); the message was not posted." : "";
		return {
			text: `Closed through work order ${order.id} (this copy writes it).\n${tail(said, 25)}${note}`,
			details: { action: "close", ticket: id, via: "order", order: order.id, mergedSha: params.mergedSha },
		};
	}

	// ttt done completes from local data only a ticket this workspace claimed; any other comes from the source
	if (!params.message?.trim()) throw new TeamWorkRefusal(`${id} is standalone: closing it needs a message, the completion comment ttt done posts.`);
	const args = ["done", id, "-m", params.message, ...(params.mergedSha ? ["--commit", params.mergedSha] : []), ...(doc.ticket.localStatus === "in-progress" ? [] : ["--from-remote"])];
	const run = await ttt.run(args);
	const said = [run.stdout, run.stderr].filter((s) => s.trim()).join("\n");
	if (run.code !== 0) throw new TeamWorkRefusal(`ttt done ${id} refused (exit ${run.code}):\n${tail(said, 25)}`);
	if (/\balready Done \(skipped\)/i.test(said)) return {
		text: `${id} is already done; nothing posted.`,
		details: { action: "close", ticket: id, via: "done", skipped: true },
	};
	return {
		text: `Closed ${id} (standalone, ttt done).\n${tail(said)}`,
		details: { action: "close", ticket: id, via: "done", ...(params.mergedSha ? { mergedSha: params.mergedSha } : {}) },
	};
}
