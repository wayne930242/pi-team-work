import { decode } from "@toon-format/toon";
import { bodyLinks, readCommentWire, record } from "./comment-wire.ts";
import type { TicketComment, TicketDoc } from "./ticket.ts";
import { TeamWorkRefusal, type Ttt } from "./ttt.ts";

export function commentPosition(doc: TicketDoc, id: string): number {
	const position = doc.comments.findIndex(c => c.id === id);
	if (position === -1) throw new TeamWorkRefusal(`${doc.ticket.id}: no comment with id ${JSON.stringify(id)}.`);
	return position;
}

function trustedBlock(doc: TicketDoc, c: TicketComment): boolean {
	for (const match of c.body.replaceAll("\r\n", "\n").matchAll(/^```toon[ \t]+ttt-handoff[ \t]*\n([\s\S]*?)\n```/gm)) {
		try {
			const h = decode(match[1]);
			if (record(h) && typeof h.by === "string" && c.author.toLowerCase() === h.by.toLowerCase()
				&& doc.handoffs.some(t => t.ticket === h.ticket && t.by === h.by && t.head === h.head && t.next === h.next)) return true;
		} catch { /* A malformed fence is not a handoff. */ }
	}
	return false;
}

function legacyEntry(doc: TicketDoc, c: TicketComment) {
	const { body, ...header } = c;
	const line = Array.from(body.split(/[\n\r\u2028\u2029]/u, 1)[0]);
	return { ...header, length: Array.from(body).length, preview: line.length > 80 ? `${line.slice(0, 79).join("")}…` : line.join(""),
		handoffBlock: trustedBlock(doc, c), attachmentCount: bodyLinks(body).count };
}

type Entry = ReturnType<typeof legacyEntry>;
interface Index { entries: Entry[]; total: number; older: number }

export async function commentIndex(ttt: Ttt, doc: TicketDoc, native: boolean, before?: string, limit = 10): Promise<Index> {
	const start = before === undefined ? 0 : commentPosition(doc, before) + 1;
	const total = doc.commentCount;
	if (!native) {
		const entries = doc.comments.slice(start, start + limit).map(c => legacyEntry(doc, c));
		return { entries, total, older: total - start - entries.length };
	}
	const ticket = doc.ticket.id;
	const wire = await readCommentWire(ttt, ["comments", ticket, ...(before !== undefined ? ["--before", before] : []), "-n", String(limit)], ticket);
	const invalid = () => new TeamWorkRefusal(`ttt comments ${ticket} returned an invalid index.`);
	if (!Array.isArray(wire.comments)) throw invalid();
	const entries = wire.comments.map((c: unknown) => {
		if (!record(c) || typeof c.id !== "string" || typeof c.user !== "string" || typeof c.createdAt !== "string" || typeof c.preview !== "string"
			|| typeof c.length !== "number" || typeof c.handoff !== "boolean") throw invalid();
		const attachmentCount = c.attachments ?? bodyLinks(doc.comments.find(row => row.id === c.id)?.body ?? "").count;
		if (typeof attachmentCount !== "number" || !Number.isSafeInteger(attachmentCount) || attachmentCount < 0) throw invalid();
		return { id: c.id, author: c.user, createdAt: c.createdAt, length: c.length, preview: c.preview, handoffBlock: c.handoff, attachmentCount };
	});
	return { entries, total: Math.max(total, start + entries.length), older: Math.max(0, total - start - entries.length) };
}

export function commentHeader({ id, author, createdAt }: Omit<TicketComment, "body">): string {
	return `${id} | ${author.replace(/[\r\n\t\u2028\u2029]/gu, " ") || "(unknown author)"} | ${createdAt || "(unknown time)"}`;
}

export function describeIndex(ticket: string, index: Index): string {
	if (!index.total) return `${ticket}: no comments.`;
	if (!index.entries.length) return `${ticket}: no older comments.`;
	const lines = [`Comments (${index.entries.length} of ${index.total}, newest first):`];
	for (const c of index.entries) lines.push(`${commentHeader(c)} | ${c.length} chars${c.handoffBlock ? " [handoff block]" : ""} 📎${c.attachmentCount} | ${c.preview}`);
	if (index.older) lines.push(`${index.older} older, read with team_work action=comments ticket=${ticket} list=true before=${index.entries.at(-1)!.id}`);
	return lines.join("\n");
}
