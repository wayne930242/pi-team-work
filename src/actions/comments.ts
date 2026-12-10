import { commentHeader, commentIndex, commentPosition, describeIndex } from "../comments.ts";
import type { TeamWorkParams } from "../params.ts";
import { readTicket } from "../ticket.ts";
import { TeamWorkRefusal, type Ttt } from "../ttt.ts";
import type { ActionResult } from "./types.ts";

type CommentsParams = Pick<TeamWorkParams, "comment" | "list" | "before" | "limit"> & { ticket: string };

export async function comments(ttt: Ttt, params: CommentsParams): Promise<ActionResult> {
	if (params.list && params.comment !== undefined) throw new TeamWorkRefusal("comments: choose comment or list: true, not both.");
	if (!params.list && (params.before !== undefined || params.limit !== undefined)) throw new TeamWorkRefusal("comments: before and limit require list: true.");
	if (params.limit !== undefined && (!Number.isSafeInteger(params.limit) || params.limit < 1)) throw new TeamWorkRefusal("comments: limit must be a positive integer.");
	const doc = await readTicket(ttt, params.ticket);
	const ticket = doc.ticket.id;
	const details = { action: "comments", ticket };
	if (params.list) {
		const index = commentIndex(doc, params.before, params.limit);
		return { text: describeIndex(ticket, index), details: { ...details, commentIndex: index } };
	}
	const id = params.comment ?? "last";
	const c = doc.comments[id === "last" ? 0 : commentPosition(doc, id)];
	if (!c) return { text: `${ticket}: no comments.`, details: { ...details, comment: null } };
	return { text: `${commentHeader(c)}\n${c.body}`, details: { ...details, comment: c.id } };
}
