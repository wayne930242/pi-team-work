/** The team_work tool's parameters: the schema pi shows the model, and its TypeScript shape. */

import { type JsonObject, StringEnum, validateToolArguments } from "@earendil-works/pi-ai";
import { Type, type Static } from "typebox";
import { Value } from "typebox/value";
import { record } from "./around.ts";
import { SOURCES } from "./sanitize.ts";
import { TeamWorkRefusal } from "./ttt.ts";

export const TICKET_ACTIONS = ["start", "handoff", "declare", "pickup", "comments", "attachments", "release", "close"] as const;
export const EVERYDAY_ACTIONS = ["create", "comment", "edit", "show", "list"] as const;
export const PROJECT_ACTIONS = ["setup", "decline", "forget", "labels", "claims", "next"] as const;
export const LABEL_OPS = ["list", "create", "edit", "bind"] as const;
export const BIND_ROLES = ["in-progress", "in-review", "canceled"] as const;

const TestRun = Type.Object({
	command: Type.String({ description: "As it ran, with its filter." }),
	sha: Type.String(),
	result: StringEnum(["pass", "fail"] as const),
});

const SetupLabel = Type.Object({
	name: Type.String({ description: "An existing label to bind, or a new one to create (with createLabels)." }),
	color: Type.Optional(Type.String({ description: "A new label's color, six hex digits." })),
	description: Type.Optional(Type.String({ description: "A new label's description." })),
}, { additionalProperties: false });

const CloseTicket = Type.Object({
	ticket: Type.String(),
	commit: Type.Optional(Type.String({ description: "Its own commit, not the train's merge." })),
	repo: Type.Optional(Type.String({ description: "Checkout holding commit, e.g. apps/web." })),
	message: Type.Optional(Type.String()),
	messageFile: Type.Optional(Type.String()),
});

export const Params = Type.Object({
	action: StringEnum([...EVERYDAY_ACTIONS, ...TICKET_ACTIONS, ...PROJECT_ACTIONS, "help"] as const),
	topic: Type.Optional(Type.String()),
	ticket: Type.Optional(Type.String({ description: "KEY-42, 42, owner/repo#42 or URL." })),
	title: Type.Optional(Type.String()),
	body: Type.Optional(Type.String({ description: "The comment, or the ticket's description." })),
	bodyFile: Type.Optional(Type.String({ description: "A file instead of body." })),
	label: Type.Optional(Type.String({ description: "Names, comma-separated. edit replaces all; list needs all to match." })),
	priority: Type.Optional(Type.Integer({ minimum: 0, maximum: 4, description: "1 urgent to 4 low, 0 none." })),
	status: Type.Optional(Type.String({ description: "The tracker's own names (Linear Done, GitHub Closed). create: one. list: several, comma-separated; default every open one." })),
	assignee: Type.Optional(Type.String({ description: "create: a ttt user key or none (default you). list: a login (Linear, It's a Plan: email), any or unassigned." })),
	parent: Type.Optional(Type.String({ description: "create: a ticket." })),
	todo: Type.Optional(Type.Integer({ description: "create: your todo to link." })),
	query: Type.Optional(Type.String({ description: "list: search text." })),
	tickets: Type.Optional(Type.Array(CloseTicket, { description: "close: each with its message or messageFile." })),
	message: Type.Optional(Type.String({ description: "close with ticket: its completion comment." })),
	mergedSha: Type.Optional(Type.String({ description: "close with ticket: the work order's merge commit." })),
	limit: Type.Optional(Type.Integer({ minimum: 1, description: "next, comments (10), list (20)." })),
	repos: Type.Optional(Type.Array(Type.String({ minLength: 1 }), { minItems: 1, description: "next: workspace folders (default: here)." })),
	commentId: Type.Optional(Type.String({ description: "comments: the one to read; default last." })),
	before: Type.Optional(Type.String({ description: "comments: previews older than this id; limit alone previews the newest." })),
	download: Type.Optional(Type.Boolean({ description: "false skips attachments." })),
	order: Type.Optional(Type.String({ description: "start: `auto` or a work order to join. handoff: the ticket's." })),
	project: Type.Optional(Type.String({ description: "start: the project for order `auto`." })),
	branch: Type.Optional(Type.String({ description: "handoff: pushed to origin." })),
	head: Type.Optional(Type.String({ description: "The sha origin/<branch> holds." })),
	risk: Type.Optional(Type.String({ description: "declare, handoff: <light|medium|heavy> @ <sha40> | scope: <who and what, to 160 characters> | signals: <1–6, to 80 each, split by ;>." })),
	next: Type.Optional(Type.String({ description: "handoff: the one next step, on one line." })),
	reviewedHead: Type.Optional(Type.String({ description: "The head the review saw." })),
	review: Type.Optional(Type.String({ description: 'Its verdict, e.g. "P0/P1=0".' })),
	tests: Type.Optional(Type.Array(TestRun, { description: "handoff: your runs, on the head or an ancestor." })),
	blockers: Type.Optional(Type.Array(Type.String(), { description: "One line each." })),
	pr: Type.Optional(Type.Integer({ description: "The branch's open pull request." })),
	release: Type.Optional(Type.Boolean({ description: "handoff: give up your claim." })),
	options: Type.Optional(Type.Object({}, { additionalProperties: true, description: "setup, labels: fields in the team-work skill. Never a token value." })),
});

// Extract the field notes once, before registration. Keep TypeBox's non-enumerable
// type and optional markers, constraints and nested schemas intact.
function takeNotes(fields: Record<string, object>, prefix = ""): string[] {
	const notes: string[] = [];
	for (const [key, field] of Object.entries(fields)) {
		if (!("description" in field) || typeof field.description !== "string") continue;
		notes.push(`${prefix}${key}: ${field.description}`);
		delete field.description;
	}
	return notes;
}
export const FIELD_HELP = [
	...takeNotes(Params.properties),
	...takeNotes(CloseTicket.properties, "tickets[]."),
	...takeNotes(TestRun.properties, "tests[]."),
];

// Checked on use, not sent to the model on every turn.
const Options = Type.Object({
	source: Type.Optional(Type.Enum(SOURCES, { description: "setup: the tracker the user chose." })),
	repo: Type.Optional(Type.String({ description: "setup: the GitHub owner/name or GitLab group/project; default: origin's." })),
	host: Type.Optional(Type.String({ description: "setup: a GitHub or GitLab host other than github.com or gitlab.com." })),
	user: Type.Optional(Type.String({ description: "setup: the user's login (forges; default the authenticated one), email (Linear), email or username (It's a Plan; default is the API key's user), or name (local)." })),
	team: Type.Optional(Type.String({ description: "setup: the local board's key (MP), the Linear team, or the Trello board." })),
	key: Type.Optional(Type.String({ description: "setup: a forge's ticket key (default the repo name upper-cased)." })),
	project: Type.Optional(Type.String({ description: "setup with itsaplan: the project ref, <team>.<KEY> (e.g. acme.MKT)." })),
	baseUrl: Type.Optional(Type.String({ description: "setup with itsaplan: the REST API root (e.g. https://plan.example.com/api)." })),
	webUrl: Type.Optional(Type.String({ description: "setup with itsaplan: the web app URL for issue links, if different." })),
	apiKeyEnv: Type.Optional(Type.String({ description: "setup with itsaplan: the NAME of the environment variable holding the API key (default ITSAPLAN_API_KEY), never the key." })),
	labels: Type.Optional(
		Type.Object(
			{ inProgress: Type.Optional(SetupLabel), inReview: Type.Optional(SetupLabel), canceled: Type.Optional(SetupLabel) },
			{ additionalProperties: false, description: "setup on GitHub or GitLab: the labels the user chose for In Progress, In Review, and (GitLab) Canceled." },
		),
	),
	createLabels: Type.Optional(Type.Boolean({ description: "setup: create the labels the repo lacks (ttt init --create-labels)." })),
	shareProject: Type.Optional(
		Type.Boolean({ description: "setup: make .ttt/project.toon committable for the team (ttt init --share-project, ttt >= 3.21.0); default false keeps project settings local." }),
	),
	auth: Type.Optional(Type.Enum(["cli", "token"] as const, { description: "setup on a forge: the logged-in gh/glab (cli, default) or a token from tokenEnv." })),
	tokenEnv: Type.Optional(Type.String({ description: "setup with auth token: the NAME of the environment variable holding the token, never the token." })),
	op: Type.Optional(Type.Enum(LABEL_OPS, { description: "labels: list, create, edit, or bind." })),
	name: Type.Optional(Type.String({ description: "labels: the label to create, edit, or bind." })),
	newName: Type.Optional(Type.String({ description: "labels edit: the label's new name." })),
	color: Type.Optional(Type.String({ description: "labels create or edit: six hex digits." })),
	description: Type.Optional(Type.String({ description: "labels create or edit: the label's description." })),
	role: Type.Optional(Type.Enum(BIND_ROLES, { description: "labels bind: the status the label stands for." })),
}, { additionalProperties: false });

export type SetupLabelParam = Static<typeof SetupLabel>;
type ProjectOptions = Static<typeof Options>;

/** Old sessions can finish a flat call. Never combine two sets of choices. */
export function projectParams({ action, options, ...flat }: TeamWorkParams): TeamWorkParams {
	const choices = Object.fromEntries(Object.entries(flat).filter(([key]) => !Object.hasOwn(Params.properties, key)));
	// `project` is also start's field, so only an itsaplan setup means it as a choice.
	if (action === "setup" && (options ?? flat).source === "itsaplan" && flat.project?.trim()) choices.project = flat.project;
	if (options !== undefined && Object.keys(choices).length) throw new TeamWorkRefusal(`${action}: do not mix flat fields and options. Nothing ran.`);
	const fields = (options === undefined ? choices : options) as JsonObject;
	try {
		const parsed: unknown = validateToolArguments({ name: action, description: "", parameters: Options }, {
			type: "toolCall", id: "options", name: action, arguments: { ...fields },
		});
		if (Value.Check(Options, parsed)) return { action, ...parsed };
	} catch (error) {
		// pi's diagnostic also contains the full input. Use the field path only, never the value.
		const path = error instanceof Error ? /^  - ([\w.-]+):/m.exec(error.message)?.[1] : undefined;
		const parts = path?.split(".") ?? [];
		let schema = record(Options);
		for (const segment of parts) {
			const properties = record(schema.properties);
			if (!Object.hasOwn(properties, segment)) break;
			schema = record(properties[segment]);
		}
		const allowed = Array.isArray(schema.enum) ? schema.enum : Object.keys(record(schema.properties ?? Options.properties));
		throw new TeamWorkRefusal(`${action}: invalid options${path ? `.${path}` : ""}. Valid choices: ${allowed.join(", ")}. Nothing ran.`);
	}
	throw new TeamWorkRefusal(`${action}: invalid options. Nothing ran.`);
}

export interface TeamWorkParams extends ProjectOptions {
	action: (typeof EVERYDAY_ACTIONS)[number] | (typeof TICKET_ACTIONS)[number] | (typeof PROJECT_ACTIONS)[number];
	ticket?: string;
	title?: string;
	body?: string;
	bodyFile?: string;
	label?: string;
	priority?: number;
	status?: string;
	assignee?: string;
	parent?: string;
	todo?: number;
	query?: string;
	tickets?: { ticket: string; commit?: string; repo?: string; message?: string; messageFile?: string }[];
	download?: boolean;
	commentId?: string;
	/** The name of `commentId` before 0.10; still read, no longer in the schema. */
	comment?: string;
	/** Previews; `before` or `limit` means it too. Still read, no longer in the schema. */
	list?: boolean;
	before?: string;
	limit?: number;
	order?: string;
	project?: string;
	branch?: string;
	head?: string;
	risk?: string;
	next?: string;
	reviewedHead?: string;
	review?: string;
	tests?: { command: string; sha: string; result: "pass" | "fail" }[];
	blockers?: string[];
	pr?: number;
	release?: boolean;
	message?: string;
	mergedSha?: string;
	repos?: string[];
	options?: ProjectOptions;
}
