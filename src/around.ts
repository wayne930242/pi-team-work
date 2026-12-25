/** What `claims`, `release`, `start` and `pickup` share: the clock, ages, and one-line text from outside. */

import { setTimeout as delay } from "node:timers/promises";
import { isRecord } from "./ttt.ts";

export const HOUR = 3600_000;
export const DAY = 24 * HOUR;

export interface Clock {
	now(): number;
	/** Rejects with an AbortError as soon as `signal` fires. */
	sleep(ms: number, signal?: AbortSignal): Promise<void>;
}

export const realClock: Clock = { now: () => Date.now(), sleep: (ms, signal) => delay(ms, undefined, { signal }) };
/** The clock of one call: its waits end when the call is stopped. */
export const clockOf = (clock: Clock, signal: AbortSignal | undefined): Clock => ({ now: clock.now, sleep: (ms) => clock.sleep(ms, signal) });
export const isAbort = (error: unknown): boolean => error instanceof Error && error.name === "AbortError";

/** `21 h` under two days' hours, else whole days; never rounded up. */
export function age(ms: number): string {
	const hours = Math.max(0, Math.floor(ms / HOUR));
	return hours < 24 ? `${hours} h` : `${Math.floor(hours / 24)} d`;
}

/** Text somebody else wrote, as one line of at most `max` characters. */
export function oneLine(value: unknown, max: number): string {
	if (typeof value !== "string") return "";
	const chars = [...value.replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, " ").replace(/\p{Cf}+/gu, "").replace(/\s+/gu, " ").trim()];
	return chars.length > max ? `${chars.slice(0, max - 1).join("")}…` : chars.join("");
}

export const text = (value: unknown): string | undefined => (typeof value === "string" && value.trim() !== "" ? value : undefined);
export const record = (value: unknown): Record<string, unknown> => (isRecord(value) ? value : {});
export const fold = (id: string) => id.toLowerCase();
export const minute = (at: number) => `${new Date(at).toISOString().slice(0, 16)}Z`;

/** `fn` over `list`, `width` at a time, answers in the list's order. */
export async function each<T, R>(list: readonly T[], width: number, fn: (item: T) => Promise<R>): Promise<R[]> {
	const out = new Array<R>(list.length);
	let next = 0;
	const worker = async () => {
		for (let i = next++; i < list.length; i = next++) out[i] = await fn(list[i]!);
	};
	await Promise.all(Array.from({ length: Math.min(width, list.length) }, worker));
	return out;
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Whether `words` (a subject) holds the ticket's id as a whole token: MP-1 is not in MP-12. */
export function mentions(words: unknown, ticket: string): boolean {
	return typeof words === "string" && new RegExp(`(?<![A-Za-z0-9_#./-])${escape(ticket)}(?![A-Za-z0-9_#-]|[./][A-Za-z0-9_])`, "iu").test(words);
}

/** Whether a branch's name carries the ticket: `feat/mp-1-page` and `fix/MP1` are MP-1's, `feat/MP-12` is not. */
export function branchNames(branch: string, ticket: string): boolean {
	const parts = fold(ticket).split(/[^a-z0-9]+/).filter(Boolean).map(escape);
	return parts.length > 0 && new RegExp(`(?<![a-z0-9])${parts.join("[^a-z0-9]?")}(?!${/\d$/.test(ticket) ? "\\d" : "[a-z0-9]"})`).test(fold(branch));
}
