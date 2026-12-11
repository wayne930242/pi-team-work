import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import type { ActionResult } from "./actions/types.ts";
import type { TeamWorkParams } from "./params.ts";

export type Bus = ExtensionAPI["events"];

/** An optional pool listener cannot invalidate a tracker operation. */
export function emit(bus: Bus, name: string, payload: object) {
	try { bus?.emit(`teamwork:${name}`, payload); } catch { /* no pool */ }
}

export function notify(bus: Bus, sessionId: string, cwd: string, params: TeamWorkParams, {details}: ActionResult) {
	const base = { v: 1, sessionId, cwd, ticket: details.ticket };
	if (params.action === "start" && details.claimed) {
		emit(bus, "started", { ...base, title: details.title, ...(details.priority !== undefined ? { priority: details.priority } : {}) });
	} else if (params.action === "handoff" && details.posted) {
		emit(bus, "handoff", { ...base, release: params.release ?? false, next: params.next });
	} else if (params.action === "close" && !details.skipped) {
		emit(bus, "closed", { ...base, ...(details.mergedSha ? { mergedSha: details.mergedSha } : {}) });
	}
}
