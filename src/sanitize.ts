/**
 * Encoding for text that comes from repository files or git and goes into
 * the system prompt. Such text must never read as an instruction: it loses
 * control and format characters, keeps only a safe charset (every other run
 * becomes `?`), and is capped per field and per line.
 */

export const FIELD_MAX = 64;
export const PATH_MAX = 160;
export const LINE_MAX = 200;

export const SOURCES = ["github", "gitlab", "linear", "trello", "local"] as const;
export type KnownSource = (typeof SOURCES)[number];

const INVISIBLE = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu;
/** Ids, logins, keys, and repo paths: letters, digits, and . _ @ + / - */
const UNSAFE = /[^A-Za-z0-9._@+/-]+/g;

function cap(text: string, max: number): string {
	const chars = [...text];
	return chars.length > max ? `${chars.slice(0, max - 1).join("")}…` : text;
}

/** An id, login, key, or repo path; undefined when nothing safe is left. */
export function safeId(value: unknown, max = FIELD_MAX): string | undefined {
	if (typeof value !== "string") return undefined;
	const cleaned = value.replace(INVISIBLE, "").trim().replace(UNSAFE, "?");
	return cleaned && cleaned !== "?" ? cap(cleaned, max) : undefined;
}

/** A filesystem path, for messages: the same charset, a longer cap. */
export function safePath(value: string): string {
	return safeId(value, PATH_MAX) ?? "?";
}

export function knownSource(value: unknown): KnownSource | undefined {
	return typeof value === "string" && (SOURCES as readonly string[]).includes(value) ? (value as KnownSource) : undefined;
}

/** A provider identifier is data, not a claim that this ttt supports it. Keep malformed values out of prompts. */
export function sourceId(value: unknown): string | undefined {
	return typeof value === "string" && /^[a-z][a-z0-9_-]{0,63}$/.test(value) ? value : undefined;
}

export function safeDate(value: unknown): string | undefined {
	return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : undefined;
}

export function capLine(line: string): string {
	return cap(line.replace(INVISIBLE, " "), LINE_MAX);
}
