/**
 * setup, decline, forget: the project's ticket-tracking decision.
 *
 * setup runs `ttt init` non-interactively in the checkout's top folder, only
 * after the user confirmed the exact options in a dialog (without a UI the
 * preview comes back and nothing runs). On GitHub and GitLab a call without
 * labels runs nothing: it lists the repo's labels and proposes new names, so
 * the user can bind or create. Creating needs `ttt init --create-labels`
 * (ttt 3.20.0); this package never creates a label itself. No argument ever
 * carries a token value. Where ttt keeps the files (the repo's `.ttt`, and
 * from ttt 3.21 a personal folder in the user config dir) comes from
 * `ttt config paths --json`; the share-project choice is shown and passed
 * explicitly, keeping project settings local unless the user chose to share.
 * decline and forget only edit the decision record.
 */

import { createHash, timingSafeEqual } from "node:crypto";
import { existsSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, sep } from "node:path";
import { readDecision, today, writeDecision } from "../decisions.ts";
import { ITSAPLAN_KEY_ENV, ITSAPLAN_PROJECT, itsaplanUrl } from "../itsaplan.ts";
import { candidates, type ExistingLabel, type LabelRole, normalizeColor, propose, readForgeLabels, ROLE_TITLES, sameLabel } from "../labels.ts";
import type { SetupLabelParam, TeamWorkParams } from "../params.ts";
import { atLeast, legacyPaths, PATHS_TTT, parsePaths, parseVersion, type TttPaths } from "../paths.ts";
import { DEFAULT_HOST, describeShared, parseSharedProject, type SharedProject, type SharedSnapshot, sameSnapshot, snapshotShared } from "../shared-project.ts";
import { type Project, workspaceDir } from "../project.ts";
import { heldKey } from "../secrets.ts";
import { outputOf, parseCapabilities, TeamWorkRefusal, type Ttt, UPGRADE } from "../ttt.ts";
import type { Confirmer } from "./handoff.ts";
import { type ActionResult, tail } from "./types.ts";

export const LABELS_TTT = "3.20.0";
/** The first ttt whose personal init checks a Linear team or Trello board against the confirmed target. */
export const PERSONAL_TEAM_TTT = "3.21.1";
export const UPGRADE_320 = UPGRADE.replace(/@\^[\d.]+/, `@^${LABELS_TTT}`);

/** Prefixes of GitHub and GitLab tokens, refused as a variable name (as ttt's forge/auth.ts does). */
const TOKEN_PREFIX = /^(gh[pousr]_|github_pat_|glpat-|gloas-)/i;

/** An UPPER_CASE variable name of at most 64 characters that is not a token: at least as strict as ttt's isTokenEnvName. */
export function isTokenEnvName(value: string): boolean {
	return /^[A-Z_][A-Z0-9_]{0,63}$/.test(value) && !TOKEN_PREFIX.test(value);
}

/** The token variables each platform's CLI reads, as ttt's forge/auth.ts lists them. */
const KNOWN_TOKEN_VARS: Record<"github" | "gitlab", string[]> = {
	github: ["GH_TOKEN", "GITHUB_TOKEN", "GH_ENTERPRISE_TOKEN", "GITHUB_ENTERPRISE_TOKEN"],
	gitlab: ["GITLAB_TOKEN", "GITLAB_ACCESS_TOKEN", "OAUTH_TOKEN"],
};

/** The variable ttt reads a forge token from when init names none. */
const DEFAULT_TOKEN_ENV: Record<"github" | "gitlab", string> = { github: "GH_TOKEN", gitlab: "GITLAB_TOKEN" };

/**
 * Names (never values) of token variables set in the environment: the provider's known ones first, then other *TOKEN* or *_PAT names.
 * A name equal to any credential's value is left out, so no list or preview can carry a secret.
 */
export function tokenEnvChoices(vars: NodeJS.ProcessEnv, source: "github" | "gitlab"): string[] {
	const other = source === "github" ? KNOWN_TOKEN_VARS.gitlab : KNOWN_TOKEN_VARS.github;
	const isSet = (name: string) => Boolean(vars[name]?.trim()) && isTokenEnvName(name) && !isCredentialValue(name, vars);
	const known = KNOWN_TOKEN_VARS[source].filter(isSet);
	const rest = Object.keys(vars)
		.filter((name) => /TOKEN|_PAT$|_PAT_/.test(name) && !known.includes(name) && !other.includes(name) && isSet(name))
		.sort();
	return [...known, ...rest];
}

/** Variables whose names say they hold a credential. */
const CREDENTIAL_NAME = /TOKEN|SECRET|PASSWORD|PASSWD|PASS$|_PAT$|_PAT_|KEY|AUTH|CRED/i;

function digest(value: string): Buffer {
	return createHash("sha256").update(value).digest();
}

/** Whether `value` equals a set credential variable's value, compared by digest so neither is printed or kept. */
function isCredentialValue(value: string, vars: NodeJS.ProcessEnv): boolean {
	const probe = digest(value);
	return Object.entries(vars).some(([name, held]) => CREDENTIAL_NAME.test(name) && typeof held === "string" && held !== "" && timingSafeEqual(digest(held), probe));
}

/**
 * tokenEnv must be the name of a variable set in pi's environment, pass ttt's
 * name rule, and not be any credential's value. A refusal never repeats the
 * input: it may be a pasted token.
 */
function checkTokenEnv(tokenEnv: string, vars: NodeJS.ProcessEnv, source: "github" | "gitlab"): void {
	if (isCredentialValue(tokenEnv, vars)) {
		// A fixed message: no list of names, since any name could be the value just pasted.
		throw new TeamWorkRefusal("setup: the token variable name (tokenEnv, or its default) is the value of a credential variable, not a variable's name; it is not shown. Nothing ran.");
	}
	const choices = choicesLine(tokenEnvChoices(vars, source));
	if (!isTokenEnvName(tokenEnv)) {
		throw new TeamWorkRefusal(
			`setup: tokenEnv must name an environment variable (UPPER_CASE letters, digits, and underscores), never hold a token; the value given is not shown. ${choices} Nothing ran.`,
		);
	}
	if (!vars[tokenEnv]?.trim()) {
		throw new TeamWorkRefusal(`setup: the token variable (tokenEnv, or its default) must be one of the variables set in pi's environment; it is not set, and is not shown. ${choices} Nothing ran.`);
	}
}

function choicesLine(choices: string[]): string {
	return choices.length > 0 ? `Token variables set in pi's environment: ${choices.join(", ")}.` : "No token variable is set in pi's environment.";
}
const FORGE_ROLES: Record<"github" | "gitlab", LabelRole[]> = { github: ["inProgress", "inReview"], gitlab: ["inProgress", "inReview", "canceled"] };
const LABEL_FLAGS: Record<LabelRole, string> = { inProgress: "--in-progress-label", inReview: "--in-review-label", canceled: "--canceled-label" };

/** One shell-readable line for the preview; argv itself never passes through a shell. */
export function shellLine(argv: string[]): string {
	return argv.map((a) => (/^[\w@%+=:,./-]+$/.test(a) ? a : JSON.stringify(a))).join(" ");
}

function needs320(what: string): TeamWorkRefusal {
	return new TeamWorkRefusal(`${what} needs ttt ≥${LABELS_TTT}. Upgrade with \`${UPGRADE_320}\`; nothing ran.`);
}

/** One value: trimmed first, then checked, so no leading space hides a flag. The value is never echoed (it may be a pasted token). */
function normalizeValue(name: string, raw: string | undefined): string | undefined {
	if (raw === undefined) return undefined;
	const value = raw.trim();
	if (value === "") return undefined;
	if (/[\p{Cc}\p{Cf}]/u.test(value)) throw new TeamWorkRefusal(`setup: ${name} must not hold control or format characters; nothing ran.`);
	if (value.startsWith("-")) throw new TeamWorkRefusal(`setup: ${name} must not start with "-"; nothing ran.`);
	return value;
}

const ITSAPLAN_FIELDS = ["baseUrl", "apiKeyEnv", "webUrl"] as const;
const VALUE_FIELDS = ["user", "team", "repo", "host", "key", "tokenEnv", "project", ...ITSAPLAN_FIELDS] as const;

/**
 * Every free-text parameter, trimmed then checked, before anything reads it.
 * Values still go to ttt as one `--flag=value` argument each (see flag()).
 */
function normalizeParams(params: TeamWorkParams): TeamWorkParams {
	const out: TeamWorkParams = { ...params };
	for (const field of VALUE_FIELDS) {
		const value = normalizeValue(field, params[field]);
		if (value === undefined) delete out[field];
		else out[field] = value;
	}
	if (params.labels) {
		const labels: NonNullable<TeamWorkParams["labels"]> = {};
		for (const [role, label] of Object.entries(params.labels) as [keyof typeof labels, SetupLabelParam | undefined][]) {
			if (!label) continue;
			const name = normalizeValue(`labels.${role}.name`, label.name);
			if (name !== undefined) labels[role] = { ...label, name };
		}
		out.labels = labels;
	}
	return out;
}

/** `--flag=value`: ttt, gh, and glab read it as one option whatever the value starts with. */
const flag = (name: string, value: string) => `${name}=${value}`;

export type ProjectFactory = (cwd: string) => Promise<Project>;
/** A ttt run in `cwd`; `env` replaces the session environment when given. */
export type TttFactory = (cwd: string, env?: NodeJS.ProcessEnv) => Ttt;

interface PlannedLabel {
	role: LabelRole;
	name: string;
	/** Bind an existing label, create a new one, or let ttt decide (the repo's labels could not be read). */
	mode: "bind" | "create" | "unknown";
	color?: string;
	description?: string;
}

interface Plan {
	source: NonNullable<TeamWorkParams["source"]>;
	argv: string[];
	summary: string[];
	target?: string;
	labels: PlannedLabel[];
	/** `ttt label edit` runs after init for created labels with a color or description. */
	styleAfter: PlannedLabel[];
	json: boolean;
}

function forgeTarget(params: TeamWorkParams, project: Project): { target: string; host?: string } {
	const source = params.source as "github" | "gitlab";
	if (params.repo?.trim()) return { target: params.repo.trim(), ...(params.host ? { host: params.host } : {}) };
	const remote = project.remote;
	const wantHost = params.host ?? (source === "github" ? "github.com" : "gitlab.com");
	if (remote && (remote.host === wantHost || (!params.host && remote.host.includes(source)))) {
		return { target: remote.path, ...(remote.host !== (source === "github" ? "github.com" : "gitlab.com") ? { host: remote.host } : {}) };
	}
	throw new TeamWorkRefusal(
		`setup: origin of ${project.checkout} is not a ${source} repository${remote ? ` (it is ${remote.host}/${remote.path})` : ""}; pass repo${source === "gitlab" ? " (group/project)" : " (owner/name)"} and, for another host, host.`,
	);
}

function labelsChoiceResult(params: TeamWorkParams, target: string, existing: { labels: ExistingLabel[] } | { error: string }, roles: LabelRole[], tokenChoices: string[]): ActionResult {
	const list = "labels" in existing ? existing.labels : [];
	const proposals = propose(list);
	const found = candidates(list);
	const lines = [
		`${params.source} ${target}: setup needs the In Progress and In Review labels${roles.includes("canceled") ? " (and optionally Canceled)" : ""}; nothing ran.`,
		"",
		"labels" in existing
			? `Existing labels (${list.length}):\n${list.map((l) => `- ${l.name}${l.color ? ` (#${l.color})` : ""}${l.description ? `: ${l.description}` : ""}`).join("\n") || "- none"}`
			: `The repo's labels could not be read: ${existing.error}`,
		"",
		"Proposed new labels in this repo's style (adjust names and colors to fit; the user decides):",
		...roles.map((r) => `- ${ROLE_TITLES[r]}: ${proposals[r].name} (#${proposals[r].color}) — ${proposals[r].description}`),
		"",
		...roles.flatMap((r) => (found[r].length > 0 ? [`Existing labels that look like ${ROLE_TITLES[r]}: ${found[r].join(", ")}`] : [])),
		"Show the user the existing labels beside your proposal and ask, for each status, whether to bind an existing label or create a new one (they may edit the names).",
		`Then call team_work action=setup again with options: { source: "${params.source}", labels: { inProgress: { name }, inReview: { name }${roles.includes("canceled") ? ", canceled: { name }" : ""} } }. For new labels add color and description and set options.createLabels to true.`,
		"Also confirm the user (default: the authenticated login) and the auth mode (cli: the logged-in CLI, default; token: a variable named in tokenEnv).",
		`${choicesLine(tokenChoices)} For auth token, offer these names as tokenEnv choices.`,
	];
	return {
		text: lines.join("\n"),
		details: { action: "setup", phase: "labels", source: params.source, target, tokenEnvChoices: tokenChoices, existing: list, proposals, candidates: found, ...("error" in existing ? { labelsError: existing.error } : {}) },
	};
}

/** A forge's auth mode and the effective token variable, explicit or ttt's default, checked before any read, preview, or run. */
function forgeAuth(params: TeamWorkParams, vars: NodeJS.ProcessEnv, source: "github" | "gitlab") {
	const auth = params.auth ?? "cli";
	if (params.tokenEnv !== undefined && auth !== "token") throw new TeamWorkRefusal("setup: tokenEnv goes with auth: token; nothing ran.");
	const tokenEnv = auth === "token" ? (params.tokenEnv ?? DEFAULT_TOKEN_ENV[source]) : undefined;
	if (tokenEnv !== undefined) checkTokenEnv(tokenEnv, vars, source);
	const cli = source === "github" ? "gh" : "glab";
	return {
		auth,
		tokenEnv,
		tokenNote: tokenEnv ? `token from $${tokenEnv}, read by ttt at each request` : `cli (the logged-in ${cli})`,
		/** Whose credentials ttt sends to the forge. */
		credentials: tokenEnv ? `$${tokenEnv}` : `the logged-in ${cli}`,
		argv: [flag("--auth", auth), ...(tokenEnv ? [flag("--token-env", tokenEnv)] : [])],
	};
}

function requireLinearKey(vars: NodeJS.ProcessEnv): void {
	if (!vars.LINEAR_API_KEY?.trim() && !vars.LINEAR_ACCESS_TOKEN?.trim()) {
		throw new TeamWorkRefusal(
			"setup of Linear reads its key from LINEAR_API_KEY (or LINEAR_ACCESS_TOKEN) in pi's environment, which is not set. Have the user store the key with your secret tool into their shell profile or .ttt/.env, never in a tool argument, then restart pi and call setup again. Nothing ran.",
		);
	}
}

function requireTrelloKeys(vars: NodeJS.ProcessEnv): void {
	if (!vars.TRELLO_API_KEY?.trim() || !vars.TRELLO_TOKEN?.trim()) {
		throw new TeamWorkRefusal(
			"setup of Trello reads TRELLO_API_KEY and TRELLO_TOKEN from pi's environment, and at least one is not set. Have the user store them with your secret tool, never in a tool argument, then restart pi and call setup again. Nothing ran.",
		);
	}
}

/** ttt before 3.21.1 may take a Linear team or Trello board from project.toon unchecked against the confirmed one. */
function needsPersonalTeam(source: string, what: string): TeamWorkRefusal {
	return new TeamWorkRefusal(
		`setup: ${what} ${source} target needs ttt ≥${PERSONAL_TEAM_TTT}, which checks the team or board against the one you confirm. Upgrade with \`${UPGRADE.replace(/@\^[\d.]+/, `@^${PERSONAL_TEAM_TTT}`)}\`; nothing ran.`,
	);
}

/** Personal init pins the shared target for ttt and never changes the team's settings. */
function planPersonal(params: TeamWorkParams, shared: SharedProject, file: string, vars: NodeJS.ProcessEnv, version: string | undefined): Plan {
	const fixed = `the shared project in ${file}`;
	// ttt 3.21.0 checks a forge's repo and host at run time, but on a first personal init it takes a Linear
	// team or Trello board from project.toon as it reads it then, unchecked against the target confirmed here.
	if ((shared.source === "linear" || shared.source === "trello") && !atLeast(version, PERSONAL_TEAM_TTT)) throw needsPersonalTeam(shared.source, "personal setup of a shared");
	if (params.source && params.source !== shared.source) {
		throw new TeamWorkRefusal(`setup: ${file} sets ${describeShared(shared)}; personal setup cannot switch to ${params.source}. Nothing ran.`);
	}
	for (const name of ["labels", "createLabels", "key"] as const) {
		if (params[name] !== undefined) {
			throw new TeamWorkRefusal(`setup: ${name} belongs to ${fixed}, which personal setup never changes; change it with team_work action=labels or in project.toon. Nothing ran.`);
		}
	}
	const named = params.user;
	const user = named ? [flag("--user", named)] : [];
	const userLine = `User: ${named || (shared.source === "local" ? "your OS user name" : shared.source === "linear" ? "ttt's default" : "the authenticated login")}`;
	const header = [`Personal setup for ${fixed}: only your identity and credentials are set; the team's settings there are not changed.`, `Shared target: ${describeShared(shared)}`];
	const plan = (argv: string[], summary: string[]): Plan => ({ source: shared.source, argv, summary: [...header, ...summary], target: shared.target, labels: [], styleAfter: [], json: false });

	if (shared.source === "github" || shared.source === "gitlab") {
		const targetFlag = shared.source === "github" ? "--repo" : "--project";
		if ((params.repo && params.repo.trim() !== shared.target) || (params.host && params.host.trim().toLowerCase() !== shared.host)) {
			throw new TeamWorkRefusal(`setup: ${file} sets ${shared.target} on ${shared.host}; personal setup confirms that target and no other. Nothing ran.`);
		}
		if (params.team) throw new TeamWorkRefusal("setup: team is not a GitHub or GitLab option. Nothing ran.");
		const auth = forgeAuth(params, vars, shared.source);
		return plan(
			["init", "--source", shared.source, "-y", flag(targetFlag, shared.target), ...(shared.host !== DEFAULT_HOST[shared.source] ? [flag("--host", shared.host)] : []), ...user, ...auth.argv],
			[`Confirming this target lets your credentials (${auth.credentials}) go to ${shared.host} for ${shared.target}.`, userLine, `Auth: ${auth.tokenNote}`],
		);
	}
	if (params.repo || params.host || params.auth || params.tokenEnv) throw new TeamWorkRefusal(`setup: repo, host, auth, and tokenEnv are for GitHub and GitLab, not ${shared.source}. Nothing ran.`);
	if (shared.source === "itsaplan") {
		const plan = planItsaplan(params, vars, { project: shared, file });
		return { ...plan, summary: [...header, ...plan.summary] };
	}
	if (params.team && params.team.trim() !== shared.target) {
		throw new TeamWorkRefusal(`setup: ${file} sets ${describeShared(shared)}; personal setup confirms that target and no other. Nothing ran.`);
	}
	switch (shared.source) {
		case "local":
			return plan(["init", "--source", "local", "-y", flag("--team", shared.target), ...user], ["Confirming this target pins it for you; no credentials leave this machine (local board).", userLine]);
		case "linear":
			requireLinearKey(vars);
			return plan(["init", "--source", "linear", "-y", flag("--team", shared.target), ...user], [`Confirming this target lets your LINEAR_API_KEY go to Linear for team ${shared.target}.`, userLine]);
		case "trello":
			if (!named) throw new TeamWorkRefusal("setup of a shared Trello board needs user (the member), as the user named it; ttt matches it exactly or refuses. Nothing ran.");
			requireTrelloKeys(vars);
			// The `=` form, so a value can never be read as another flag.
			return plan(
				["init", "--source", "trello", "-y", `--team-id=${shared.target}`, `--user=${named}`],
				[`Confirming this target lets your TRELLO_API_KEY and TRELLO_TOKEN go to Trello for board ${shared.target}.`, `Member: ${named} (ttt matches the id, username, or full name exactly, or refuses)`],
			);
	}
}

async function planForge(params: TeamWorkParams, project: Project, ttt: Ttt, version: string | undefined, vars: NodeJS.ProcessEnv): Promise<Plan | ActionResult> {
	const source = params.source as "github" | "gitlab";
	const { target, host } = forgeTarget(params, project);
	const roles = FORGE_ROLES[source];
	const { auth, tokenEnv, tokenNote } = forgeAuth(params, vars, source);
	const chosen = params.labels ?? {};
	const existing = await readForgeLabels(ttt, source, host, target);
	if (!chosen.inProgress?.name?.trim() || !chosen.inReview?.name?.trim()) return labelsChoiceResult(params, target, existing, roles, tokenEnvChoices(vars, source));
	if (chosen.canceled && source !== "gitlab") throw new TeamWorkRefusal("setup: a canceled label is GitLab only (GitHub closes as not planned).");

	const known = "labels" in existing ? existing.labels : undefined;
	const labels: PlannedLabel[] = [];
	for (const role of roles) {
		const choice: SetupLabelParam | undefined = chosen[role];
		if (!choice?.name?.trim()) continue;
		const name = choice.name.trim();
		const mode = known ? (known.some((l) => sameLabel(l.name, name)) ? "bind" : "create") : "unknown";
		const styled = choice.color !== undefined || choice.description !== undefined;
		if (styled && mode === "bind") {
			throw new TeamWorkRefusal(`setup: ${name} already exists, so its color and description stay; change them later with team_work action=labels options.op=edit. Nothing ran.`);
		}
		labels.push({ role, name, mode, ...(choice.color !== undefined ? { color: normalizeColor(choice.color) } : {}), ...(choice.description ? { description: choice.description } : {}) });
	}
	const missing = labels.filter((l) => l.mode === "create");
	if (missing.length > 0 && !params.createLabels) {
		throw new TeamWorkRefusal(
			`setup: ${missing.map((l) => JSON.stringify(l.name)).join(", ")} ${missing.length === 1 ? "is" : "are"} not a label of ${target}. Bind an existing label, or pass createLabels: true to create ${missing.length === 1 ? "it" : "them"}. Nothing ran.`,
		);
	}
	if (params.createLabels && !atLeast(version, LABELS_TTT)) throw needs320("Creating labels at setup (ttt init --create-labels)");
	const styleAfter = labels.filter((l) => l.mode !== "bind" && (l.color || l.description));
	if (styleAfter.length > 0) {
		if (!params.createLabels) throw new TeamWorkRefusal("setup: a label color or description is for a new label: pass createLabels: true.");
		if (!atLeast(version, LABELS_TTT)) throw needs320("Setting a new label's color or description (ttt label edit)");
	}

	const json = atLeast(version, LABELS_TTT);
	const argv = [
		"init",
		"--source",
		source,
		"-y",
		flag(source === "github" ? "--repo" : "--project", target),
		...(host ? [flag("--host", host)] : []),
		...(params.key ? [flag("--key", params.key)] : []),
		...(params.user ? [flag("--user", params.user)] : []),
		...labels.flatMap((l) => [flag(LABEL_FLAGS[l.role], l.name)]),
		flag("--auth", auth),
		...(tokenEnv ? [flag("--token-env", tokenEnv)] : []),
		...(params.createLabels ? ["--create-labels"] : []),
		...(json ? ["--json"] : []),
	];
	const describe = (l: PlannedLabel) =>
		l.mode === "bind" ? `${l.name} (bind existing)` : `${l.name} (${l.mode === "create" ? "create" : "create if missing"}${l.color ? `, color ${l.color}` : ""})`;
	const summary = [
		`Source: ${source}`,
		`${source === "github" ? "Repo" : "Project"}: ${target}${host ? ` on ${host}` : ""}`,
		`User: ${params.user ?? "the authenticated login"}`,
		...roles.map((r) => {
			const l = labels.find((x) => x.role === r);
			return `${ROLE_TITLES[r]} label: ${l ? describe(l) : "none"}`;
		}),
		`Auth: ${tokenNote}`,
	];
	return { source, argv, summary, target, labels, styleAfter, json };
}

interface TrelloResolved {
	board: { id: string; name: string };
	member: { id: string; username: string; fullName?: string };
}

function parseResolved(stdout: string): TrelloResolved | undefined {
	let doc: unknown;
	try {
		doc = JSON.parse(stdout.slice(Math.max(0, stdout.indexOf("{"))));
	} catch {
		return undefined;
	}
	const d = doc as { board?: Record<string, unknown>; member?: Record<string, unknown> } | null;
	const { board, member } = d ?? {};
	if (typeof board?.id !== "string" || typeof board.name !== "string" || typeof member?.id !== "string" || typeof member.username !== "string") return undefined;
	return {
		board: { id: board.id, name: board.name },
		member: { id: member.id, username: member.username, ...(typeof member.fullName === "string" ? { fullName: member.fullName } : {}) },
	};
}

/**
 * Trello: the board and member the user named are resolved first with ttt's
 * read-only `init --resolve --json`, so the confirmation shows their ids and a
 * name that matches nothing is refused instead of falling back to the first.
 * init then selects the confirmed ids with `--team-id=`/`--user-id=`.
 */
async function planTrello(params: TeamWorkParams, vars: NodeJS.ProcessEnv, ttt: Ttt, version: string | undefined): Promise<Plan> {
	if (params.labels || params.createLabels) throw new TeamWorkRefusal("setup: labels and createLabels are for GitHub and GitLab, not trello.");
	if (params.auth || params.tokenEnv) throw new TeamWorkRefusal("setup: auth and tokenEnv are for GitHub and GitLab, not trello.");
	if (!params.team?.trim() || !params.user?.trim()) {
		throw new TeamWorkRefusal("setup of Trello needs team (the board) and user (the member), as the user named them: ttt would otherwise pick the first. Nothing ran.");
	}
	requireTrelloKeys(vars);
	if (!atLeast(version, LABELS_TTT)) {
		throw needs320("Setting up Trello (ttt init --resolve, --team-id, and --user-id, which check the board and member and select them by id)");
	}
	// The `=` form, so a value can never be read as another flag.
	const resolve = await ttt.run(["init", "--source", "trello", `--team=${params.team}`, `--user=${params.user}`, "--resolve", "--json"]);
	if (resolve.code !== 0) throw new TeamWorkRefusal(`ttt could not resolve the Trello board or member; nothing ran: ${outputOf(resolve)}`);
	const found = parseResolved(resolve.stdout);
	if (!found) throw new TeamWorkRefusal("ttt init --resolve --json printed no board and member this package can read; nothing ran.");
	const { board, member } = found;
	return {
		source: "trello",
		// The confirmed ids, matched exactly by ttt: a board renamed meanwhile, or named like a flag, cannot change the choice.
		argv: ["init", "--source", "trello", "-y", `--team-id=${board.id}`, `--user-id=${member.id}`],
		summary: [
			"Source: trello",
			`Board: ${board.name} (id ${board.id})`,
			`Member: ${member.fullName ? `${member.fullName} (@${member.username}, id ${member.id})` : `@${member.username} (id ${member.id})`}`,
			"Auth: TRELLO_API_KEY and TRELLO_TOKEN from the environment",
		],
		target: board.id,
		labels: [],
		styleAfter: [],
		json: false,
	};
}

/** The local board's key as ttt's local-init.ts makes it: the one named, an existing board's, or the folder's first three letters. */
function boardKeyLine(team: string | undefined, workspace: string): string {
	if (team?.trim()) return `Board key: ${team.trim().toUpperCase()}`;
	if (existsSync(join(workspace, "local", "board.toon"))) return "Board key: the existing board's key (its tickets keep their numbers)";
	const letters = basename(dirname(workspace)).replace(/[^a-zA-Z]/g, "");
	return `Board key: ${letters ? letters.slice(0, 3).toUpperCase() : "TTT"} (the first three letters of the folder name, upper-cased)`;
}

function planOther(params: TeamWorkParams, env: NodeJS.ProcessEnv, workspace: string): Plan {
	const source = params.source as "local" | "linear";
	if (params.labels || params.createLabels) throw new TeamWorkRefusal(`setup: labels and createLabels are for GitHub and GitLab, not ${source}.`);
	if (params.auth || params.tokenEnv) throw new TeamWorkRefusal(`setup: auth and tokenEnv are for GitHub and GitLab, not ${source}.`);
	if (source === "linear") requireLinearKey(env);
	const argv = ["init", "--source", source, "-y", ...(params.team ? [flag("--team", params.team)] : []), ...(params.user ? [flag("--user", params.user)] : [])];
	const summary = [
		`Source: ${source === "local" ? "local board (.ttt/local, no account)" : source}`,
		source === "local" ? boardKeyLine(params.team, workspace) : `Team: ${params.team ?? "ttt's default"}`,
		`User: ${params.user ?? (source === "local" ? "your OS user name" : "ttt's default")}`,
		...(source === "local" ? [] : ["Auth: LINEAR_API_KEY from the environment"]),
	];
	return { source, argv, summary, ...(params.team ? { target: params.team } : {}), labels: [], styleAfter: [], json: false };
}

function planItsaplan(params: TeamWorkParams, vars: NodeJS.ProcessEnv, shared?: { project: Extract<SharedProject, { source: "itsaplan" }>; file: string }): Plan {
	if (params.labels || params.createLabels) throw new TeamWorkRefusal("setup: labels and createLabels are for GitHub and GitLab, not itsaplan.");
	if (params.auth || params.tokenEnv) throw new TeamWorkRefusal("setup: auth and tokenEnv are for GitHub and GitLab, not itsaplan.");
	if (params.repo || params.host || params.key) throw new TeamWorkRefusal("setup: repo and host are for GitHub and GitLab, as is key; these are not itsaplan options.");
	if (params.team) throw new TeamWorkRefusal("setup: itsaplan uses project (<team>.<KEY>), not team; nothing ran.");

	const givenBase = params.baseUrl === undefined ? undefined : itsaplanUrl("baseUrl", params.baseUrl);
	const givenWeb = params.webUrl === undefined ? undefined : itsaplanUrl("webUrl", params.webUrl);
	const fixed = shared?.project;
	if (shared && fixed && (
		(givenBase !== undefined && givenBase !== fixed.baseUrl) ||
		(params.project !== undefined && params.project !== fixed.target) ||
		(givenWeb !== undefined && givenWeb !== fixed.webUrl)
	)) throw new TeamWorkRefusal(`setup: ${shared.file} sets ${describeShared(fixed)}; personal setup cannot change it. Nothing ran.`);
	const baseUrl = fixed?.baseUrl ?? givenBase;
	const webUrl = fixed?.webUrl ?? givenWeb;
	const target = fixed?.target ?? params.project;
	if (!baseUrl) throw new TeamWorkRefusal("setup with itsaplan needs baseUrl (its REST API root); nothing ran.");
	if (!target || !ITSAPLAN_PROJECT.test(target)) throw new TeamWorkRefusal("setup with itsaplan needs project, the ref <team>.<KEY> (e.g. acme.MKT); nothing ran.");

	const keyEnv = params.apiKeyEnv ?? ITSAPLAN_KEY_ENV;
	if (!isTokenEnvName(keyEnv) || isCredentialValue(keyEnv, vars)) {
		throw new TeamWorkRefusal("setup: apiKeyEnv must name an UPPER_CASE environment variable, never hold a key; its input is not shown. Nothing ran.");
	}
	if (!vars[keyEnv]?.trim()) {
		throw new TeamWorkRefusal("setup with itsaplan needs the apiKeyEnv variable (default ITSAPLAN_API_KEY) set in pi's environment. Store the key with your secret tool, never in a tool argument; nothing ran.");
	}
	// The dialog, ttt's arguments and the reply show these.
	if (heldKey([params.user, target, baseUrl, webUrl], vars, [keyEnv])) {
		throw new TeamWorkRefusal(`setup: a field holds the value of ${keyEnv}, which is the API key; it is not shown. Pass only the variable's name, in apiKeyEnv. Nothing ran.`);
	}

	return {
		source: "itsaplan",
		target,
		argv: [
			"init", "--source", "itsaplan", "-y", flag("--base-url", baseUrl), flag("--project", target),
			...(webUrl && !shared ? [flag("--web-url", webUrl)] : []),
			...(params.user ? [flag("--user", params.user)] : []),
			// Pin the confirmed name even when it is the default: ttt could otherwise reuse a previous name.
			flag("--api-key-env", keyEnv),
		],
		summary: [
			...(shared ? [] : ["Source: itsaplan", `API root: ${baseUrl}`, `Project: ${target}`]),
			...(webUrl ? [`Web URL: ${webUrl}`] : []),
			`User: ${params.user ?? "the API key's user"}`,
			`Auth: ${keyEnv} from the environment`,
			`Confirming this target lets your ${keyEnv} go to ${new URL(baseUrl).host} for ${target}.`,
		],
		labels: [], styleAfter: [], json: false,
	};
}

interface InitJson {
	labels?: Record<string, { name?: string; action?: string } | null>;
	user?: string;
	repo?: string;
	project?: string;
}

function parseInitJson(stdout: string): InitJson | undefined {
	const start = stdout.indexOf("{");
	if (start < 0) return undefined;
	try {
		const doc = JSON.parse(stdout.slice(start));
		return typeof doc === "object" && doc !== null ? (doc as InitJson) : undefined;
	} catch {
		return undefined;
	}
}

/** The workspace's place relative to the checkout, or undefined when it lies outside. */
function inside(checkout: string, dir: string): string | undefined {
	const rel = relative(checkout, dir);
	// Whole segments: `..cfg/ws` is a folder inside; only `..` itself or `../…` leaves.
	return rel && rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel) ? rel : undefined;
}

/** Where ttt keeps this workspace's files; the legacy layout when this ttt cannot say. */
async function filePaths(ttt: Ttt, workspace: string, version: string | undefined): Promise<TttPaths> {
	if (!atLeast(version, PATHS_TTT)) return legacyPaths(workspace);
	const result = await ttt.run(["config", "paths", "--json"]);
	return (result.code === 0 ? parsePaths(result.stdout) : undefined) ?? legacyPaths(workspace);
}

type Share = "yes" | "no" | "kept" | "unsupported";

/** The share-project choice for the run: its flag, and the confirmation's line. */
function shareChoice(params: TeamWorkParams, version: string | undefined, shared: SharedSnapshot, file: string): { share: Share; flag?: string; line?: string } {
	if (!atLeast(version, PATHS_TTT)) {
		if (params.shareProject === true) {
			throw new TeamWorkRefusal(`setup: sharing project settings (ttt init --share-project) needs ttt ≥${PATHS_TTT}; nothing ran. Upgrade: ${UPGRADE.replace(/@\^[\d.]+/, `@^${PATHS_TTT}`)}.`);
		}
		return { share: "unsupported" };
	}
	if (shared.exists) {
		if (params.shareProject === false) {
			throw new TeamWorkRefusal(
				`setup: this project is already shared (${file} exists); ttt cannot unshare it. To stop sharing, untrack that file in git yourself, then call setup again; nothing ran.`,
			);
		}
		return { share: "kept", line: "Share project settings: already shared (.ttt/project.toon exists)" };
	}
	return params.shareProject
		? { share: "yes", flag: "--share-project", line: "Share project settings: yes (.ttt/project.toon can be committed; ttt never stages it)" }
		: { share: "no", flag: "--no-share-project", line: "Share project settings: no (.ttt/project.toon is not written; pass shareProject: true to make it committable)" };
}

/**
 * Every ttt file inside the checkout except project.toon must be ignored by
 * git: personal settings, any .env, the cache, and the cycle. project.toon
 * may be tracked when shared.
 */
async function gitignored(ttt: Ttt, project: Project, paths: TttPaths, share: Share): Promise<{ text: string; ok: boolean }> {
	if (!project.git) return { text: "Not a git repository: there is no .gitignore to check.", ok: false };
	// project.toon may be committed only when the project is shared; otherwise it is private like the rest.
	const shared = share === "yes" || share === "kept";
	const personal = ([...(shared ? [] : (["project"] as const)), "config", "local", "env", "cache", "cycle"] as const).map((name) => paths[name]);
	const checked = personal.map((path) => inside(project.checkout, path)).filter((rel): rel is string => rel !== undefined);
	const outside = dirname(paths.config) !== dirname(paths.cycle) && !inside(project.checkout, paths.config);
	const lines: string[] = [];
	const missed: string[] = [];
	for (const rel of checked) {
		if ((await ttt.exec("git", ["check-ignore", "-q", "--", rel])).code !== 0) missed.push(rel);
	}
	const ignored = checked.filter((rel) => !missed.includes(rel));
	if (ignored.length > 0) lines.push(`Ignored by git: ${ignored.join(", ")}.`);
	if (missed.length > 0) lines.push(`NOT ignored by git: ${missed.join(", ")}. Add them to .gitignore before committing, so personal settings, any .env, and the cache stay out of the repository.`);
	if (outside) lines.push(`Personal settings are outside the checkout (${dirname(paths.config)}).`);
	if (share === "yes" || share === "kept") lines.push(".ttt/project.toon may be committed: it holds the shared project settings, no credentials.");
	if (checked.length === 0 && !outside) lines.push("The workspace is outside the checkout: there is no .gitignore to check.");
	return { text: lines.join(" "), ok: missed.length === 0 };
}

export interface SetupDeps {
	env: NodeJS.ProcessEnv;
	cwd: string;
	project: ProjectFactory;
	ttt: TttFactory;
	ui: Confirmer;
	/** The variable the user set the workspace with, when the env carries it already resolved as TOON_DIR. */
	workspaceVia?: "TOON_DIR" | "LINEAR_TOON_DIR";
}

export async function setup(raw: TeamWorkParams, deps: SetupDeps): Promise<ActionResult> {
	const params = normalizeParams(raw);
	const project = await deps.project(deps.cwd);
	if (project.mismatch) {
		throw new TeamWorkRefusal(
			`setup: git reports ${project.mismatch} as the top folder, but the folder holding .git is ${project.checkout} (core.worktree or GIT_WORK_TREE redirects git). Fix that, then call setup again; nothing ran.`,
		);
	}
	// One workspace, resolved as ttt resolves it, for the preview, the overwrite check, the run, and the record.
	const workspace = workspaceDir(deps.env, project.checkout, false) ?? { dir: join(project.checkout, ".ttt"), via: "folder" as const };
	const pinned: NodeJS.ProcessEnv = { ...deps.env, TOON_DIR: workspace.dir };
	delete pinned.LINEAR_TOON_DIR;
	const ttt = deps.ttt(project.checkout, pinned);
	// `ttt --version` is offline on every release, while `init --help` loads .env
	// and prepares Linear OAuth. Before confirmation, only read-only probes run.
	const version = parseVersion((await ttt.run(["--version"])).stdout);
	// A team's shared project.toon (always in the workspace itself) fixes source, target, and labels: only the personal parts are asked.
	const sharedFile = join(workspace.dir, "project.toon");
	// One snapshot decides personal-only and sharing; a second one just before ttt runs must match it.
	const snapshot = snapshotShared(sharedFile);
	const personalOnly = snapshot.exists;
	if (personalOnly && !atLeast(version, PATHS_TTT)) {
		throw new TeamWorkRefusal(
			`setup: this project shares its ttt settings in ${sharedFile}, which needs ttt ≥${PATHS_TTT}. Upgrade with \`${UPGRADE.replace(/@\^[\d.]+/, `@^${PATHS_TTT}`)}\`; nothing ran.`,
		);
	}
	const shared = personalOnly ? parseSharedProject(snapshot, sharedFile) : undefined;
	const source = shared?.source ?? params.source;
	if (!source) throw new TeamWorkRefusal("setup needs source: github, gitlab, linear, trello, itsaplan, or local.");
	if (source !== "itsaplan" && ITSAPLAN_FIELDS.some((field) => params[field] !== undefined)) {
		throw new TeamWorkRefusal("setup: baseUrl, apiKeyEnv, and webUrl are for itsaplan; nothing ran.");
	}
	let planned: Plan | ActionResult;
	if (shared) planned = planPersonal(params, shared, inside(project.checkout, sharedFile) ?? sharedFile, deps.env, version);
	else if (source === "github" || source === "gitlab") planned = await planForge(params, project, ttt, version, deps.env);
	else if (source === "trello") planned = await planTrello(params, deps.env, ttt, version);
	else if (source === "itsaplan") planned = planItsaplan(params, deps.env);
	else planned = planOther(params, deps.env, workspace.dir);
	if (!("argv" in planned)) return planned;
	const plan = planned;
	if (plan.source === "itsaplan") {
		// A build can advertise this source even before a matching release exists.
		const capabilities = await ttt.run(["capabilities", "--toon"]);
		if (capabilities.code !== 0 || !parseCapabilities(capabilities.stdout)?.sources.includes("itsaplan")) {
			throw new TeamWorkRefusal("setup needs a ttt build whose `ttt capabilities --toon` lists itsaplan in sources; nothing ran.");
		}
	}

	const paths = await filePaths(ttt, workspace.dir, version);
	const share = shareChoice(params, version, snapshot, sharedFile);
	// A shared Linear project is compared by its team: name the team, so ttt (3.21.1) always has a target to check.
	if (plan.source === "linear" && share.flag === "--share-project" && !params.team) {
		throw new TeamWorkRefusal("setup: sharing the project settings of a Linear setup needs team (the team's key or id), shown in the confirmation so ttt can check it against project.toon; nothing ran.");
	}
	// Sharing a Linear or Trello project can turn into ttt's personal init if project.toon appears before the
	// run (another clone, a pull): the same version gate as personal-only setup, decided here, not by the file.
	if ((plan.source === "linear" || plan.source === "trello") && (personalOnly || share.flag === "--share-project") && !atLeast(version, PERSONAL_TEAM_TTT)) {
		throw needsPersonalTeam(plan.source, personalOnly ? "personal setup of a shared" : "sharing the project settings of a");
	}
	if (share.flag) plan.argv.push(share.flag);
	const personal = dirname(paths.config) !== workspace.dir ? dirname(paths.config) : undefined;
	// ttt init refuses to overwrite your config or local settings without --force, wherever they live.
	const replaces = existsSync(paths.config) || existsSync(paths.local);
	const where = [workspace.via === "folder" ? undefined : `from $${deps.workspaceVia ?? workspace.via}`, inside(project.checkout, workspace.dir) ? undefined : "outside the checkout"].filter(Boolean);
	if (replaces) plan.argv.push("--force");
	const commands = [plan.argv, ...plan.styleAfter.map((l) => labelEditArgv(l))].map((a) => `ttt ${shellLine(a)}`);
	const message = [
		`Set up ttt in ${project.checkout}:`,
		"",
		`Workspace: ${workspace.dir}${where.length > 0 ? ` (${where.join(", ")})` : ""}`,
		...(personal ? [`Personal settings: ${personal} (${inside(project.checkout, personal) ? "inside the checkout" : "outside the checkout"})`] : []),
		...(share.line ? [share.line] : []),
		...plan.summary,
		...(replaces ? [`This replaces the existing ttt config${plan.source === "local" ? " (the local board's issues are kept)" : ""}.`] : []),
		"",
		"Runs:",
		...commands,
	].join("\n");
	const base = {
		action: "setup",
		source: plan.source,
		checkout: project.checkout,
		workspace: workspace.dir,
		...(personal ? { personal } : {}),
		share: share.share,
		personalOnly,
		argv: plan.argv,
		commands,
	};
	if (!deps.ui.hasUI) {
		return { text: `${message}\n\nNo UI to confirm in: nothing ran. Show this to the user; call setup again from an interactive session.`, details: { ...base, ran: false } };
	}
	if (!(await deps.ui.confirm("Set up ticket tracking with ttt?", message))) {
		return { text: `The user did not confirm; nothing ran. Ask which option to change, then call setup again.\n\n${message}`, details: { ...base, ran: false } };
	}

	if (!sameSnapshot(snapshot, snapshotShared(sharedFile))) {
		throw new TeamWorkRefusal(`setup: the shared project settings changed while you were confirming; run setup again. ${sharedFile} appeared, changed, or went away; nothing ran.`);
	}
	const run = await ttt.ok(plan.argv, "ttt init");
	const result = plan.json ? parseInitJson(run.stdout) : undefined;
	const reported = Object.values(result?.labels ?? {}).filter((l): l is { name: string; action: string } => typeof l?.name === "string" && typeof l?.action === "string");
	const styled: string[] = [];
	for (const label of plan.styleAfter) {
		const action = reported.find((r) => sameLabel(r.name, label.name))?.action;
		if (action === "bound") continue; // It existed after all: its look stays the user's.
		await ttt.ok(labelEditArgv(label), `ttt label edit ${label.name}`);
		styled.push(label.name);
	}
	// After init, ask again: init may have moved legacy files to the personal folder.
	const after = await filePaths(ttt, workspace.dir, version);
	const ignore = await gitignored(ttt, project, after, share.share);
	const home = dirname(after.config) !== dirname(after.cycle) ? dirname(after.config) : undefined;
	writeDecision(deps.env, project.key, {
		state: "configured",
		source: plan.source,
		...(plan.target ? { target: plan.target } : {}),
		workspace: dirname(after.cycle),
		...(home ? { personal: home } : {}),
		at: today(),
	});

	const lines = [
		`ttt is set up in ${workspace.dir} (${plan.source}${plan.target ? ` ${plan.target}` : ""}); the decision is recorded for ${project.key}.`,
		...(reported.length > 0 ? [`Labels: ${reported.map((r) => `${r.name}: ${r.action}`).join(", ")}.`] : []),
		...(styled.length > 0 ? [`Set color/description: ${styled.join(", ")}.`] : []),
		ignore.text,
		plan.source === "local" ? "Next: `ttt create -t <title>` adds a ticket." : "Next: run `ttt sync` before the first claim.",
		"",
		"ttt init said:",
		tail(run.stdout || run.stderr),
	];
	return { text: lines.join("\n"), details: { ...base, ran: true, labels: reported, styled, ignored: ignore.ok } };
}

function labelEditArgv(label: PlannedLabel): string[] {
	return ["label", "edit", label.name, ...(label.color ? [flag("--color", label.color)] : []), ...(label.description ? [flag("--description", label.description)] : [])];
}

export async function decline(deps: Pick<SetupDeps, "env" | "cwd" | "project">): Promise<ActionResult> {
	const project = await deps.project(deps.cwd);
	const at = today();
	writeDecision(deps.env, project.key, { state: "declined", at });
	const hasTtt = existsSync(workspaceDir(deps.env, project.checkout, false)?.dir ?? join(project.checkout, ".ttt"));
	return {
		text: `Recorded: no ticket tracking for ${project.key} (declined ${at}); no session asks again.${hasTtt ? " A .ttt workspace is still here and keeps working; remove it yourself if it should go." : ""} To change this later: team_work action=setup or action=forget.`,
		details: { action: "decline", project: project.key, at },
	};
}

export async function forget(deps: Pick<SetupDeps, "env" | "cwd" | "project">): Promise<ActionResult> {
	const project = await deps.project(deps.cwd);
	const previous = readDecision(deps.env, project.key);
	writeDecision(deps.env, project.key, undefined);
	return {
		text: previous
			? `Forgot the ${previous.state} decision for ${project.key}; the next session asks again (unless a .ttt workspace is here). Nothing in .ttt changed.`
			: `${project.key} had no recorded decision; nothing changed.`,
		details: { action: "forget", project: project.key, previous: previous ?? null },
	};
}

