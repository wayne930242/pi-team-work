/** list: tickets at the source by text and filters, one line each. Read-only. */

import { oneLine, text as nonempty } from "../around.ts";
import { dataOf, isRecord, TeamWorkRefusal, type Ttt } from "../ttt.ts";
import type { ActionResult } from "./types.ts";

export interface ListParams {
	query?: string;
	status?: string;
	label?: string;
	assignee?: string;
	priority?: number;
	limit?: number;
}

const DEFAULT_LIMIT = 20;
const words = (value: unknown) => (Array.isArray(value) ? value.map((v) => oneLine(v, 60)).filter(Boolean) : []);

function row(t: Record<string, unknown>) {
	const assignees = words(t.assignees);
	const one = oneLine(t.assignee, 60);
	return {
		id: String(t.id ?? ""), title: oneLine(t.title, 120), status: oneLine(t.status, 40), assignees: assignees.length ? assignees : one ? [one] : [],
		labels: words(t.labels), ...(typeof t.priority === "number" && t.priority > 0 ? { priority: t.priority } : {}), ...(nonempty(t.url) ? { url: String(t.url) } : {}),
	};
}

export async function list(ttt: Ttt, p: ListParams): Promise<ActionResult> {
	// ttt show takes its filters as separate arguments, so a value may not look like a flag.
	const filter = (name: "query" | "status" | "label" | "assignee", flag: string) => {
		const value = p[name]?.trim();
		if (!value) return [];
		if (value.startsWith("-")) throw new TeamWorkRefusal(`list: ${name} must not start with "-".`);
		return [flag, value];
	};
	if (/^(?:\*|all)$/i.test(p.assignee?.trim() ?? "")) {
		throw new TeamWorkRefusal("list: assignee must be any (everyone), unassigned, or a login (Linear, It's a Plan: email).");
	}
	if (p.status?.split(",").some(value => /^(?:\*|all)$/i.test(value.trim()))) {
		throw new TeamWorkRefusal("list status: omit status with query to search all, or give tracker status names separated by commas (GitHub: Open, Closed; Linear: e.g. Done).");
	}
	const limit = p.limit ?? DEFAULT_LIMIT;
	if (!Number.isSafeInteger(limit) || limit < 1) throw new TeamWorkRefusal("list: limit must be a positive integer.");
	const anyStatus = Boolean(p.status?.trim() || p.query?.trim());
	const args = [
		"show", "--remote", "--any-cycle", "--limit", String(limit),
		...filter("query", "--query"), ...filter("status", "--status"), ...filter("label", "--label"), ...filter("assignee", "--user"),
		...(p.priority !== undefined ? ["--priority", String(p.priority)] : []),
		...(anyStatus ? [] : ["--open"]),
	];
	const data = await dataOf(ttt, args, "show");
	if (!Array.isArray(data.tickets)) throw new TeamWorkRefusal("ttt show returned no list this package can read.");
	const unmatched = Array.isArray(data.unmatched) ? data.unmatched.map((n) => oneLine(n, 1000)).filter(Boolean) : [];
	if (unmatched.length) throw new TeamWorkRefusal(`list: ${unmatched.join("\n")}\nA list with that filter would look empty or miss tickets, so none is shown. Correct it and call again.`);
	const tickets = data.tickets.filter(isRecord).map(row);
	// ttt's own defaults: a text search looks at everyone's tickets, any other list at yours.
	const scope = [
		p.assignee?.trim() ? `assignee ${p.assignee.trim()}` : p.query?.trim() ? "anyone's" : "assigned to you (assignee: any for everyone's)",
		...(anyStatus ? [] : ["every open status (pass status for closed ones)"]),
	].join("; ");
	return {
		text: [
			`${tickets.length ? `${tickets.length} ticket${tickets.length === 1 ? "" : "s"}` : "No tickets"}, ${scope}.`,
			...tickets.map((t) => [t.id, t.status, ...("priority" in t ? [`P${t.priority}`] : []), t.assignees.join(", ") || "nobody", t.title, ...(t.labels.length ? [t.labels.join(", ")] : [])].join(" | ")),
			...(data.truncated === true ? ["More tickets match: raise limit or narrow the filters."] : []),
		].join("\n"),
		details: { action: "list", tickets, truncated: data.truncated === true },
	};
}
