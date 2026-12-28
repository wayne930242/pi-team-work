/**
 * start: read the ticket at its source, then claim it through ttt. The claim
 * is ttt's: it checks the source first and succeeds only when the source
 * accepted it. A refused claim is reported, never retried. The todo seed is
 * returned for the agent to add; this action writes no todo.
 */

import { record, text as nonempty } from "../around.ts";
import type { WorkContext } from "../work-context.ts";
import { commentIndex, describeIndex } from "../comments.ts";
import { type KnownSource, knownSource } from "../sanitize.ts";
import { describeHandoff, type Handoff, readTicket, type TicketInfo } from "../ticket.ts";
import { type CameBack, describeBack } from "../sb.ts";
import { type Capabilities, resultData, TeamWorkRefusal, type Ttt } from "../ttt.ts";
import { type ActionResult, tail } from "./types.ts";

export interface StartParams {
	ticket: string;
	order?: string;
	project?: string;
}

export interface TodoSeed {
	metadata: { ticket: string; ticketSource?: KnownSource };
	subject: string;
	description: string;
	anchor: string;
	next: string;
}

export const ANCHOR_PLACEHOLDER = "<replace: the command or observation that proves this ticket done>";

const DESCRIPTION_LIMIT = 1500;

export function todoSeed(ticket: TicketInfo, handoff: Handoff | undefined, workspaceSource?: string, back?: CameBack): TodoSeed {
	const source = knownSource(ticket.ticketSource ?? workspaceSource);
	const description = ticket.description.trim();
	const scope = description.length > DESCRIPTION_LIMIT ? `${description.slice(0, DESCRIPTION_LIMIT)}…` : description;
	return {
		metadata: { ticket: ticket.id, ...(source ? { ticketSource: source } : {}) },
		subject: `${ticket.id}: ${ticket.title}`,
		description: [ticket.url, scope || "(the ticket has no description)", ...(back ? [describeBack(back)] : [])].filter(Boolean).join("\n\n"),
		anchor: ANCHOR_PLACEHOLDER,
		next: handoff?.next ?? "Read the ticket, then replace the anchor placeholder with its check",
	};
}

interface StartResult extends ActionResult {
	details: ActionResult["details"] & { todoSeed: TodoSeed };
}

export async function start(ttt: Ttt, params: StartParams, caps: Capabilities, beforeClaim: (ticket: string) => void, work?: WorkContext): Promise<StartResult> {
	if (params.project && !params.order) throw new TeamWorkRefusal("start: project goes with order (order: auto).");
	const doc = await readTicket(ttt, params.ticket);
	const id = doc.ticket.id;
	const index = await commentIndex(ttt, doc, caps.features.includes("comment-read"));
	const claimArgs = ["claim", id, ...(params.order ? ["--order", params.order] : []), ...(params.project ? ["--project", params.project] : [])];
	const machine = caps.features.includes("list-fields");
	if (machine) claimArgs.push("--json");
	beforeClaim(id);
	const claim = await ttt.run(claimArgs);
	const claimOutput = [claim.stdout, claim.stderr].filter((s) => s.trim()).join("\n");
	if (claim.code !== 0) {
		const advice = /no cycle data found/i.test(claimOutput)
			? "Run `ttt sync` first to populate this workspace."
			: "Read the reason before anything else: a ticket another user holds stays theirs.";
		throw new TeamWorkRefusal(
			`ttt claim ${id} refused (exit ${claim.code}); nothing was retried:\n${tail(claimOutput, 25)}\n${advice}`,
		);
	}
	const data = machine ? resultData(claim, "claim") : {};
	const reclaimed = data.reclaimed === true;
	const order = nonempty(record(data.order).id) ?? params.order;
	const latest = doc.handoffs[0];
	// Asked after the claim, which nothing here may hold up.
	const [back, idle, holder] = work ? await Promise.all([work.cameBack(ttt, id), work.idleClaims(ttt, id), reclaimed ? work.holderLine(ttt, id) : undefined]) : [];
	const seed = todoSeed(doc.ticket, latest, caps.workspace?.source, back);
	// Everything below the rule is ticket content (including other people's comments), not a notice.
	const preamble = (stream: string) => stream.split(/^\s*═{3,}.*$/m)[0]!.split("\n");
	const notices = [...(machine ? [] : preamble(claim.stdout)), ...preamble(claim.stderr)];
	const warnings = new Set(notices.map(line => line.trim()).filter(line => line && !line.includes(" → ") && !/^(?:✅|👷|Next:|→|claimed(?:\s|$))/i.test(line)));
	const { status, priority } = doc.ticket;
	const text = [
		...(reclaimed ? [`${id}: Already yours since before: check who works on it.`, holder ?? "Holders not known: no sb here."] : [`Claimed ${id}.`]),
		`Pre-claim status: ${status}${priority === undefined ? "" : ` | priority: ${priority}`}`,
		...warnings,
		latest ? `Latest handoff (${doc.handoffs.length} on the ticket):\n${describeHandoff(latest, false)}` : "No handoff on the ticket.",
		describeIndex(id, index),
		"Todo seed (keep metadata unchanged; replace the anchor):",
		JSON.stringify(seed, null, 2),
		...(idle ? ["", idle.text] : []),
	].join("\n");
	return {
		text,
		details: {
			action: "start", ticket: id, title: doc.ticket.title, claimed: true, commentIndex: index,
			...(reclaimed ? { reclaimed: true } : {}),
			...(doc.ticket.priority !== undefined ? { priority: doc.ticket.priority } : {}),
			...(order ? { order } : {}), handoff: latest ?? null, todoSeed: seed,
			...(back ? { cameBack: back } : {}), ...(idle ? { idleClaims: idle.tickets } : {}),
		},
	};
}
