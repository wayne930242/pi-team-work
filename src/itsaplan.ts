import { TeamWorkRefusal } from "./ttt.ts";

/** Team-qualified project refs in ttt's portable It's a Plan settings. */
export const ITSAPLAN_PROJECT = /^[\w-]+(?:\.[\w-]+)+$/;
export const ITSAPLAN_KEY_ENV = "ITSAPLAN_API_KEY";

/** Match ttt's canonical API and web URLs without echoing rejected input. */
export function itsaplanUrl(field: "baseUrl" | "webUrl", raw: string): string {
	let url: URL;
	try {
		url = new URL(raw);
	} catch {
		throw new TeamWorkRefusal(`setup: ${field} is not a URL; nothing ran.`);
	}
	const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
	if (url.protocol !== "https:" && !(url.protocol === "http:" && loopback)) {
		throw new TeamWorkRefusal(`setup: ${field} must use https (http only for localhost); nothing ran.`);
	}
	if (url.username || url.password || url.search || url.hash) {
		throw new TeamWorkRefusal(`setup: ${field} takes no credentials, query, or fragment; nothing ran.`);
	}
	const path = url.pathname.replace(/\/+$/, "");
	if (path.includes("//")) throw new TeamWorkRefusal(`setup: ${field} has an empty path segment (//); nothing ran.`);
	return `${url.origin}${path}`;
}
