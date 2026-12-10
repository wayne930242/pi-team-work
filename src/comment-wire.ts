import { decode } from "@toon-format/toon";
import { TeamWorkRefusal, type Ttt } from "./ttt.ts";

export function record(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

export async function readCommentWire(ttt: Ttt, args: string[], ticket: string) {
	const what = `ttt ${args[0]} ${ticket}`;
	const result = await ttt.ok([...args, "--toon"], what);
	try {
		const doc = decode(result.stdout);
		if (record(doc) && doc.ticket === ticket) return doc;
	} catch { /* Report a bad document without printing arbitrary tracker content. */ }
	throw new TeamWorkRefusal(`${what} returned an unreadable document or a different ticket.`);
}

/** Older ttt exposes only the text: these are references, never authenticated or fetched here. */
export function bodyLinks(body: string) {
	const urls = new Set<string>();
	const files = new Set<string>();
	for (const match of body.matchAll(/(?:https?:\/\/|\/uploads\/)[^\s<>"'`]+/giu)) {
		let url = match[0].replace(/[.,;:!?\]}]+$/u, "");
		const extra = url.split(")").length - url.split("(").length;
		if (extra > 0 && url.endsWith(")")) url = url.slice(0, -Math.min(extra, /\)+$/u.exec(url)![0].length));
		urls.add(url);
		if (/\.(?:png|jpe?g|webp|gif|svg|avif|heic|bmp|pdf|docx?|xlsx?|pptx?|csv|txt|zip|gz|7z|mp[34]|mov|webm)(?:[?#]|$)|\/user-attachments\/|\/uploads\/|\/\/uploads\.linear\.app\//iu.test(url)
			|| /!\[[^\]\n]*\]\(<?$/u.test(body.slice(Math.max(0, match.index - 512), match.index))) files.add(url);
	}
	return { urls: [...urls], count: files.size };
}
