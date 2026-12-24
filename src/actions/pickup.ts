/**
 * pickup: read-only. The ticket's latest trusted handoff, and where its head
 * and reviewed head stand against origin/<branch> after a fetch, and the todo
 * seed that puts the ticket on a list. It claims nothing and writes nothing
 * to the tracker.
 */

import { commentIndex, describeIndex } from "../comments.ts";
import { type BranchState, type CommitStanding, describeStanding, fetchBranch, standing } from "../git.ts";
import { describeHandoff, describeTicket, readTicket } from "../ticket.ts";
import { describeBack } from "../sb.ts";
import type { Ttt } from "../ttt.ts";
import type { WorkContext } from "../work-context.ts";
import { todoSeed } from "./start.ts";
import type { ActionResult } from "./types.ts";

export interface PickupParams {
	ticket: string;
	readsRisk: boolean;
	nativeIndex: boolean;
	/** The workspace's source, for the seed. */
	source?: string;
}

export async function pickup(ttt: Ttt, params: PickupParams, work?: WorkContext): Promise<ActionResult> {
	const doc = await readTicket(ttt, params.ticket);
	const id = doc.ticket.id;
	const latest = doc.handoffs[0];
	const riskLines = doc.risk ? [`risk: ${doc.risk}`] : params.readsRisk ? [] : ["This ttt cannot report worker risk; use a build with the risk-declaration capability to check it."];
	const index = await commentIndex(ttt, doc, params.nativeIndex);
	const back = await work?.cameBack(ttt, id);
	const seed = todoSeed(doc.ticket, latest, params.source, back);
	const seedLines = ["", "Todo seed, to put it on a list without claiming it (create a pending todo with this metadata unchanged and replace the anchor placeholder):", JSON.stringify(seed, null, 2)];
	const summary = [describeTicket(doc.ticket), ...(back && work ? [describeBack(back, work.clock.now())] : []), ...riskLines, "", describeIndex(id, index)].join("\n");
	const fields = { todoSeed: seed, ...(back ? { cameBack: back } : {}), ...(doc.risk ? { risk: doc.risk } : {}), ...(doc.ticket.priority !== undefined ? { priority: doc.ticket.priority } : {}) };
	if (!latest) {
		return {
			text: `${summary}\n\n${id} has no handoff to pick up: start from the ticket itself.\n${seedLines.join("\n")}`,
			details: { action: "pickup", ticket: id, ...fields, commentIndex: index, handoff: null },
		};
	}
	const branch: BranchState = await fetchBranch(ttt, latest.branch);
	let head: CommitStanding | undefined;
	let reviewed: CommitStanding | undefined;
	const lines = [summary, "", `Latest handoff (${doc.handoffs.length} on the ticket):`, describeHandoff(latest), ""];
	if (branch.kind === "gone") {
		lines.push(`origin has no branch ${latest.branch} any more (merged and deleted, or renamed): check the PR or the ticket before going on.`);
	} else {
		head = await standing(ttt, latest.head, branch.tip);
		lines.push(describeStanding("The handoff's head", head, latest.branch));
		if (latest.reviewed_head) {
			reviewed = await standing(ttt, latest.reviewed_head, branch.tip);
			lines.push(describeStanding("The reviewed head", reviewed, latest.branch));
		}
		lines.push(`origin/${latest.branch} is ${branch.tip.slice(0, 12)}.`);
	}
	lines.push("", `Next step: ${latest.next}`, "Pickup claimed nothing: run team_work start to claim the ticket when the work begins.", ...seedLines);
	return {
		text: lines.join("\n"),
		details: {
			action: "pickup",
			ticket: id,
			...fields,
			commentIndex: index,
			handoff: latest,
			branch: branch.kind === "gone" ? { name: latest.branch, gone: true } : { name: latest.branch, tip: branch.tip },
			...(head ? { head } : {}),
			...(reviewed ? { reviewedHead: reviewed } : {}),
		},
	};
}
