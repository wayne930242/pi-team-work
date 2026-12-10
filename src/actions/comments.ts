import { record } from "../comment-wire.ts";
import { type CommentContext, downloadFiles, legacyLinks } from "./attachments.ts";
import { commentHeader, commentIndex, commentPosition, describeIndex } from "../comments.ts";
import type { TeamWorkParams } from "../params.ts";
import { readTicket } from "../ticket.ts";
import { TeamWorkRefusal, type Ttt } from "../ttt.ts";
import type { ActionResult } from "./types.ts";

type CommentsParams = Pick<TeamWorkParams, "comment" | "list" | "before" | "limit" | "download"> & { ticket: string };

export async function comments(ttt: Ttt, params: CommentsParams, context: CommentContext): Promise<ActionResult> {
	if (params.list && params.download !== undefined) throw new TeamWorkRefusal("comments: download goes with full text, not list: true.");
	if (params.list && params.comment !== undefined) throw new TeamWorkRefusal("comments: choose comment or list: true, not both.");
	if (!params.list && (params.before !== undefined || params.limit !== undefined)) throw new TeamWorkRefusal("comments: before and limit require list: true.");
	if (params.limit !== undefined && (!Number.isSafeInteger(params.limit) || params.limit < 1)) throw new TeamWorkRefusal("comments: limit must be a positive integer.");
	const doc = await readTicket(ttt, params.ticket);
	const ticket = doc.ticket.id;
	const details = { action: "comments", ticket };
	if (params.list) {
		const index = await commentIndex(ttt, doc, context.features.includes("comment-read"), params.before, params.limit);
		return { text: describeIndex(ticket, index), details: { ...details, commentIndex: index } };
	}
	const id = params.comment ?? "last";
	const c = doc.comments[id === "last" ? 0 : commentPosition(doc, id)];
	if (!c) return { text: `${ticket}: no comments.`, details: { ...details, comment: null } };
	let full = c;
	let files: Pick<Awaited<ReturnType<typeof downloadFiles>>, "text" | "attachments" | "links"> | undefined;
	if (params.download !== false) {
		if (context.features.includes("attachments")) {
			try {
				const downloaded = await downloadFiles(ttt, ticket, context.env, c.id);
				const fresh = downloaded.rawComment;
				if (!record(fresh) || fresh.id !== c.id || typeof fresh.body !== "string" || typeof fresh.user !== "string" || typeof fresh.createdAt !== "string")
					throw new TeamWorkRefusal(`ttt comments ${ticket} did not return the requested comment.`);
				full = { id: c.id, author: fresh.user, createdAt: fresh.createdAt, body: fresh.body };
				files = downloaded;
			} catch (error) {
				if (error instanceof Error && error.name === "AbortError") throw error;
				const reason = error instanceof Error ? error.message : String(error);
				return { text: `Attachment download failed: ${reason}\nretry with download:false or action=attachments\n\n${commentHeader(c)}\n${c.body}`,
					details: { ...details, comment: c.id, downloadError: reason } };
			}
		} else {
			const legacy = legacyLinks([c.body]);
			if (legacy.links.length) files = legacy;
		}
	}
	return { text: `${files ? `${files.text}\n\n` : ""}${commentHeader(full)}\n${full.body}`,
		details: { ...details, comment: c.id, ...(files ? { attachments: files.attachments, links: files.links } : {}) } };
}
