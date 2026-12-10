import type { TicketComment, TicketDoc } from "./ticket.ts";
import { TeamWorkRefusal } from "./ttt.ts";

const PREVIEW_LENGTH = 80;

export function commentPosition(doc: TicketDoc, id: string): number {
	const position = doc.comments.findIndex(c => c.id === id);
	if (position === -1) throw new TeamWorkRefusal(`${doc.ticket.id}: no comment with id ${JSON.stringify(id)}.`);
	return position;
}

function indexEntry({ body, ...header }: TicketComment) {
	let length = 0;
	let preview = "";
	let firstLine = true;
	for (const char of body) {
		if (firstLine && (char === "\n" || char === "\r" || char === "\u2028" || char === "\u2029")) firstLine = false;
		if (firstLine && length <= PREVIEW_LENGTH) preview += length === PREVIEW_LENGTH ? "…" : char;
		length++;
	}
	// A fence is a navigation hint only. Trusted handoffs still come exclusively from ttt's handoffs field.
	const handoffBlock = /^```toon[ \t]+ttt-handoff[ \t]*\r?$/m.test(body);
	return { ...header, length, preview, handoffBlock };
}

export function commentIndex(doc: TicketDoc, before?: string, limit = 10) {
	const start = before === undefined ? 0 : commentPosition(doc, before) + 1;
	const entries = doc.comments.slice(start, start + limit).map(indexEntry);
	return { entries, total: doc.comments.length, older: doc.comments.length - start - entries.length };
}

export function commentHeader({ id, author, createdAt }: Omit<TicketComment, "body">): string {
	return `${id} | ${author.replace(/[\r\n\t\u2028\u2029]/gu, " ") || "(unknown author)"} | ${createdAt || "(unknown time)"}`;
}

export function describeIndex(ticket: string, index: ReturnType<typeof commentIndex>): string {
	if (!index.total) return `${ticket}: no comments.`;
	if (!index.entries.length) return `${ticket}: no older comments.`;
	const lines = [`Comments (${index.entries.length} of ${index.total}, newest first):`];
	for (const c of index.entries) lines.push(`${commentHeader(c)} | ${c.length} chars${c.handoffBlock ? " [handoff block]" : ""} | ${c.preview}`);
	if (index.older) lines.push(`${index.older} older, read with team_work action=comments ticket=${ticket} list=true before=${index.entries.at(-1)!.id}`);
	return lines.join("\n");
}
