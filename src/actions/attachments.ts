import { lstatSync, mkdirSync } from "node:fs";
import { isAbsolute, join, relative, sep } from "node:path";
import { bodyLinks, readCommentWire, record } from "../comment-wire.ts";
import { teamWorkDir } from "../decisions.ts";
import { readTicket, type TicketDoc } from "../ticket.ts";
import { TeamWorkRefusal, type Ttt } from "../ttt.ts";
import type { ActionResult } from "./types.ts";

export interface CommentContext { features: readonly string[]; env: NodeJS.ProcessEnv }

function outputDir(env: NodeJS.ProcessEnv, ticket: string) {
	let dir = teamWorkDir(env);
	mkdirSync(dir, { recursive: true, mode: 0o700 });
	for (const part of ["attachments", encodeURIComponent(ticket).replace(/^\.{1,2}$/u, s => "%2E".repeat(s.length))]) {
		if (!part) throw new TeamWorkRefusal("Missing attachment directory id.");
		dir = join(dir, part);
		mkdirSync(dir, { recursive: true, mode: 0o700 });
		if (!lstatSync(dir).isDirectory()) throw new TeamWorkRefusal(`Not an attachment directory: ${dir}`);
	}
	return dir;
}

export function legacyLinks(bodies: string[]) {
	const links = [...new Set(bodies.flatMap(body => bodyLinks(body).urls))];
	return { text: ["This ttt lacks the attachments capability; no files downloaded. URLs in the source text:", ...links].join("\n"), attachments: [], links };
}

export async function downloadFiles(ttt: Ttt, ticket: string, env: NodeJS.ProcessEnv, comment?: string) {
	const ids = comment === undefined ? [ticket] : [ticket, comment];
	if (ids.some(id => !id || id.startsWith("-"))) throw new TeamWorkRefusal("Invalid attachment selector.");
	// Both commands take the ticket root; ttt creates the per-comment directory and owns its manifest.
	const dir = outputDir(env, ticket);
	const args = comment === undefined ? ["attachments", ticket, "--out", dir] : ["comments", ticket, "--show", comment, "--attachments", dir];
	const raw = await readCommentWire(ttt, args, ticket);
	const invalid = () => new TeamWorkRefusal(`ttt ${args[0]} ${ticket} returned an invalid attachment document.`);
	if (!Array.isArray(raw.attachments) || !Array.isArray(raw.links)) throw invalid();
	const links = raw.links.map((v: unknown) => {
		if (typeof v === "string") return v;
		if (record(v) && typeof v.url === "string" && typeof v.reason === "string") return { url: v.url, reason: v.reason };
		throw invalid();
	});
	const attachments = raw.attachments.map((a: unknown) => {
		if (!record(a) || typeof a.name !== "string" || typeof a.url !== "string" || typeof a.path !== "string" || !isAbsolute(a.path)
			|| typeof a.bytes !== "number" || !Number.isSafeInteger(a.bytes) || a.bytes < 0 || typeof a.mime !== "string") throw invalid();
		const rel = relative(dir, a.path);
		if (!rel || rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) throw invalid();
		return { name: a.name, url: a.url, path: a.path, bytes: a.bytes, mime: a.mime };
	});
	const linkLines = links.map(link => typeof link === "string" ? link : `${link.url} — not downloaded: ${link.reason}`);
	const text = [`Downloaded ${attachments.length} attachment(s):`, ...attachments.map(a => a.path), ...(linkLines.length ? ["Links not downloaded:", ...linkLines] : [])].join("\n");
	return { rawComment: raw.comment, text, attachments, links };
}

export async function attachments(ttt: Ttt, ticket: string, context: CommentContext): Promise<ActionResult> {
	const doc: TicketDoc = await readTicket(ttt, ticket);
	const result = context.features.includes("attachments") ? await downloadFiles(ttt, doc.ticket.id, context.env)
		: legacyLinks([doc.ticket.description, ...doc.comments.map(c => c.body)]);
	return { text: result.text, details: { action: "attachments", ticket: doc.ticket.id, attachments: result.attachments, links: result.links } };
}
