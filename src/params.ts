/** The team_work tool's parameters: the schema pi shows the model, and its TypeScript shape. */

import { StringEnum } from "@earendil-works/pi-ai";
import { Type } from "typebox";
import { type KnownSource, SOURCES } from "./sanitize.ts";

export const TICKET_ACTIONS = ["start", "handoff", "declare", "pickup", "comments", "attachments", "close"] as const;
export const PROJECT_ACTIONS = ["setup", "decline", "forget", "labels"] as const;
export const LABEL_OPS = ["list", "create", "edit", "bind"] as const;
export const BIND_ROLES = ["in-progress", "in-review", "canceled"] as const;

const TestRun = Type.Object({
	command: Type.String({ description: "The command as it ran, with its filter." }),
	sha: Type.String({ description: "The commit it ran on: the head or an ancestor." }),
	result: StringEnum(["pass", "fail"] as const),
});

const SetupLabel = Type.Object({
	name: Type.String({ description: "An existing label to bind, or a new one to create (with createLabels)." }),
	color: Type.Optional(Type.String({ description: "A new label's color, six hex digits." })),
	description: Type.Optional(Type.String({ description: "A new label's description." })),
});

export const Params = Type.Object({
	action: StringEnum([...TICKET_ACTIONS, ...PROJECT_ACTIONS], {
		description: "Ticket: start, handoff, declare, pickup, comments, attachments, close. Project: setup, decline, forget, labels.",
	}),
	ticket: Type.Optional(Type.String({ description: "The ticket for a ticket action: KEY-42, 42, owner/repo#42, or its issue URL." })),
	download: Type.Optional(Type.Boolean({ description: "comments full text: download attachments to the local agent directory (default true); false reads only text." })),
	comment: Type.Optional(Type.String({ description: "comments: read the full body by comment id, or last (default) for the newest." })),
	list: Type.Optional(Type.Boolean({ description: "comments: return an index page instead of a full comment." })),
	before: Type.Optional(Type.String({ description: "comments with list: true: start after this comment id, going from newest to oldest." })),
	limit: Type.Optional(Type.Integer({ minimum: 1, description: "comments with list: true: number of previews per page (default 10)." })),
	order: Type.Optional(
		Type.String({ description: "start: `auto` or a work order id to claim into. handoff: a local work order that holds the ticket." }),
	),
	project: Type.Optional(Type.String({ description: "start: the project for order `auto`; setup with itsaplan: the project ref, <team>.<KEY> (e.g. acme.MKT)." })),
	branch: Type.Optional(Type.String({ description: "handoff: the work branch, pushed to origin." })),
	head: Type.Optional(Type.String({ description: "handoff: the sha origin/<branch> holds." })),
	risk: Type.Optional(Type.String({ description: "handoff (optional), declare (required): worker's risk at the final head: <light|medium|heavy> @ <sha40> | scope: <who and what changes, up to 160 characters> | signals: <1–6 items, up to 80 characters each, separated by ; >." })),
	next: Type.Optional(Type.String({ description: "handoff: the one next step, on one line." })),
	reviewedHead: Type.Optional(Type.String({ description: "handoff: the head the review saw; goes with review." })),
	review: Type.Optional(Type.String({ description: 'handoff: the review verdict, e.g. "P0/P1=0"; goes with reviewedHead.' })),
	tests: Type.Optional(Type.Array(TestRun, { description: "handoff: test runs you ran on the head or an ancestor." })),
	blockers: Type.Optional(Type.Array(Type.String(), { description: "handoff: one line each." })),
	pr: Type.Optional(Type.Integer({ description: "handoff: an open pull request of the branch in the ticket's repository." })),
	release: Type.Optional(Type.Boolean({ description: "handoff: release your claim (assignment and label) before the post, so another user can claim." })),
	message: Type.Optional(Type.String({ description: "close: the completion comment for a standalone ticket." })),
	mergedSha: Type.Optional(
		Type.String({ description: "close: the merge commit. Required for a ticket in a work order; for a standalone ticket, the commit to record." }),
	),
	source: Type.Optional(StringEnum(SOURCES, { description: "setup: the tracker the user chose." })),
	repo: Type.Optional(Type.String({ description: "setup: the GitHub owner/name or GitLab group/project; default: origin's." })),
	host: Type.Optional(Type.String({ description: "setup: a GitHub or GitLab host other than github.com or gitlab.com." })),
	user: Type.Optional(Type.String({ description: "setup: the user's login (forges; default the authenticated one), email (Linear), email or username (It's a Plan; default is the API key's user), or name (local)." })),
	team: Type.Optional(Type.String({ description: "setup: the local board's key (MP), the Linear team, or the Trello board." })),
	key: Type.Optional(Type.String({ description: "setup: a forge's ticket key (default the repo name upper-cased)." })),
	baseUrl: Type.Optional(Type.String({ description: "setup with itsaplan: the REST API root (e.g. https://plan.example.com/api)." })),
	webUrl: Type.Optional(Type.String({ description: "setup with itsaplan: the web app URL for issue links, if different." })),
	apiKeyEnv: Type.Optional(Type.String({ description: "setup with itsaplan: the NAME of the environment variable holding the API key (default ITSAPLAN_API_KEY), never the key." })),
	labels: Type.Optional(
		Type.Object(
			{ inProgress: Type.Optional(SetupLabel), inReview: Type.Optional(SetupLabel), canceled: Type.Optional(SetupLabel) },
			{ description: "setup on GitHub or GitLab: the labels the user chose for In Progress, In Review, and (GitLab) Canceled." },
		),
	),
	createLabels: Type.Optional(Type.Boolean({ description: "setup: create the labels the repo lacks (ttt init --create-labels)." })),
	shareProject: Type.Optional(
		Type.Boolean({ description: "setup: make .ttt/project.toon committable for the team (ttt init --share-project, ttt >= 3.21.0); default false keeps project settings local." }),
	),
	auth: Type.Optional(StringEnum(["cli", "token"] as const, { description: "setup on a forge: the logged-in gh/glab (cli, default) or a token from tokenEnv." })),
	tokenEnv: Type.Optional(Type.String({ description: "setup with auth token: the NAME of the environment variable holding the token, never the token." })),
	op: Type.Optional(StringEnum(LABEL_OPS, { description: "labels: list, create, edit, or bind." })),
	name: Type.Optional(Type.String({ description: "labels: the label to create, edit, or bind." })),
	newName: Type.Optional(Type.String({ description: "labels edit: the label's new name." })),
	color: Type.Optional(Type.String({ description: "labels create or edit: six hex digits." })),
	description: Type.Optional(Type.String({ description: "labels create or edit: the label's description." })),
	role: Type.Optional(StringEnum(BIND_ROLES, { description: "labels bind: the status the label stands for." })),
});

export interface SetupLabelParam {
	name: string;
	color?: string;
	description?: string;
}

export interface TeamWorkParams {
	action: (typeof TICKET_ACTIONS)[number] | (typeof PROJECT_ACTIONS)[number];
	ticket?: string;
	download?: boolean;
	comment?: string;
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
	source?: KnownSource;
	repo?: string;
	host?: string;
	user?: string;
	team?: string;
	key?: string;
	baseUrl?: string;
	webUrl?: string;
	apiKeyEnv?: string;
	labels?: { inProgress?: SetupLabelParam; inReview?: SetupLabelParam; canceled?: SetupLabelParam };
	createLabels?: boolean;
	shareProject?: boolean;
	auth?: "cli" | "token";
	tokenEnv?: string;
	op?: (typeof LABEL_OPS)[number];
	name?: string;
	newName?: string;
	color?: string;
	description?: string;
	role?: (typeof BIND_ROLES)[number];
}
