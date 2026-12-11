/**
 * The ticket as `ttt show <id> --remote --toon` reads it at its source: the
 * fields, the comments, and the handoff blocks ttt trusts (the comment's
 * author signed them), newest first.
 */

import { decode } from "@toon-format/toon";
import { TeamWorkRefusal, type Ttt } from "./ttt.ts";

export interface HandoffTest {
	command: string;
	sha: string;
	result: string;
}

export interface Handoff {
	ticket: string;
	by: string;
	at: string;
	branch: string;
	head: string;
	reviewed_head?: string;
	review?: string;
	tests: HandoffTest[];
	blockers: string[];
	next: string;
	pr?: number;
	order?: string;
	released?: boolean;
}

export function isPriority(value: unknown): value is number {
	return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 4;
}

export interface TicketInfo {
	priority?: number;
	id: string;
	ticketSource?: string;
	title: string;
	status: string;
	state: string;
	labels: string[];
	assignees: string[];
	url: string;
	description: string;
	/** The ticket's status in this workspace's local cycle data (e.g. pending, in-progress); absent when it is not there. */
	localStatus?: string;
}

export interface TicketComment {
	id: string;
	author: string;
	createdAt: string;
	body: string;
}

export interface TicketDoc {
	ticket: TicketInfo;
	commentCount: number;
	/** Newest first, including ordinary comments. */
	comments: TicketComment[];
	/** Latest trusted declaration, whether from a handoff or a later re-declaration. */
	risk?: string;
	/** Newest first. */
	handoffs: Handoff[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

const text = (value: unknown) => (typeof value === "string" ? value : value === null || value === undefined ? "" : String(value));
const list = (value: unknown) => (Array.isArray(value) ? value.map(text) : []);

const compareIds = new Intl.Collator("en", { numeric: true });

function toHandoff(value: unknown): Handoff | undefined {
	if (!isRecord(value)) return undefined;
	const { ticket, by, branch, head, next } = value;
	if (![ticket, by, branch, head, next].every((v) => typeof v === "string" && v !== "")) return undefined;
	const tests = Array.isArray(value.tests)
		? value.tests.filter(isRecord).map((t) => ({ command: text(t.command), sha: text(t.sha), result: text(t.result) }))
		: [];
	return {
		ticket: text(ticket),
		by: text(by),
		at: text(value.at),
		branch: text(branch),
		head: text(head),
		...(typeof value.reviewed_head === "string" && value.reviewed_head ? { reviewed_head: value.reviewed_head } : {}),
		...(typeof value.review === "string" && value.review ? { review: value.review } : {}),
		tests,
		blockers: list(value.blockers),
		next: text(next),
		...(typeof value.pr === "number" ? { pr: value.pr } : {}),
		...(typeof value.order === "string" && value.order ? { order: value.order } : {}),
		...(value.released === true ? { released: true } : {}),
	};
}

export function parseTicketDoc(raw: string): TicketDoc | undefined {
	let doc: unknown;
	try {
		doc = decode(raw);
	} catch {
		return undefined;
	}
	if (!isRecord(doc) || !isRecord(doc.ticket) || typeof doc.ticket.id !== "string") return undefined;
	const t = doc.ticket;
	const provider = isRecord(t.ref) ? t.ref.provider : undefined;
	const comments: TicketComment[] = [];
	for (const c of Array.isArray(doc.comments) ? doc.comments : []) {
		if (!isRecord(c) || typeof c.id !== "string" || typeof c.body !== "string") return undefined;
		comments.push({ id: c.id, author: text(c.user), createdAt: text(c.createdAt), body: c.body });
	}
	return {
		ticket: {
			id: t.id as string,
			...(typeof provider === "string" && provider ? { ticketSource: provider } : {}),
			title: text(t.title),
			...(isPriority(t.priority) ? {priority: t.priority} : {}),
			status: text(t.status),
			state: text(t.state),
			labels: list(t.labels),
			assignees: list(t.assignees),
			url: text(t.url),
			description: text(t.description),
			...(typeof t.localStatus === "string" && t.localStatus ? { localStatus: t.localStatus } : {}),
		},
		...(typeof doc.risk === "string" ? { risk: doc.risk } : {}),
		commentCount: comments.length,
		// Tracker order varies. Match the CLI's descending id tie-break for same-time comments.
		comments: comments.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt) || compareIds.compare(b.id, a.id)),
		handoffs: Array.isArray(doc.handoffs) ? doc.handoffs.map(toHandoff).filter((h): h is Handoff => h !== undefined) : [],
	};
}

/** Reads the ticket at its source through ttt. */
export async function readTicket(ttt: Ttt, ticket: string): Promise<TicketDoc> {
	const result = await ttt.ok(["show", ticket, "--remote", "--toon"], `ttt show ${ticket}`);
	const doc = parseTicketDoc(result.stdout);
	if (!doc) throw new TeamWorkRefusal(`ttt show ${ticket} --remote --toon printed no ticket document this package can read.`);
	return doc;
}

export function describeTicket(t: TicketInfo): string {
	const assignees = t.assignees.length > 0 ? t.assignees.join(", ") : "nobody";
	const labels = t.labels.length > 0 ? ` | labels: ${t.labels.join(", ")}` : "";
	return [`${t.id}: ${t.title}`, `status: ${t.status} (${t.state})${t.priority !== undefined ? ` | priority: ${t.priority}` : ""} | assigned: ${assignees}${labels}`, ...(t.url ? [t.url] : [])].join("\n");
}

export function describeHandoff(h: Handoff): string {
	const lines = [`Handoff by ${h.by} at ${h.at}`, `branch: ${h.branch} @ ${h.head}`];
	if (h.reviewed_head) lines.push(`review: ${h.review ?? "?"} on ${h.reviewed_head}`);
	for (const t of h.tests) lines.push(`test: ${t.command} @ ${t.sha} = ${t.result}`);
	lines.push(h.blockers.length > 0 ? `blockers: ${h.blockers.join("; ")}` : "blockers: none");
	if (h.pr !== undefined) lines.push(`pr: ${h.pr}`);
	if (h.order) lines.push(`order: ${h.order}`);
	if (h.released) lines.push("released: the poster took back its claim");
	lines.push(`next: ${h.next}`);
	return lines.join("\n");
}
