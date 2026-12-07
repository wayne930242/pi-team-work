/**
 * The prompt hook. Before each run it puts one ttt status line into the
 * system prompt (a section, so pi patches it only when it changes) and the
 * footer. In an undecided project it adds, once per session, an instruction
 * for the agent to ask the user whether they want ticket tracking. It reads
 * local files and git, and writes nothing. Where a workspace's files are
 * comes from `ttt config paths --json`, run at most once per folder and
 * layout (paths.ts), never every turn and never without a `.ttt` here.
 * Subagents get nothing; non-interactive runs get the status line only.
 */

import { homedir } from "node:os";
import { dirname } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { projectKey, readDecision } from "./decisions.ts";
import type { PathsCache } from "./paths.ts";
import { type Project, type Remote, resolveProject, sessionEnv } from "./project.ts";
import { knownSource, safeId, safePath } from "./sanitize.ts";
import { type ProjectState, projectState, statusLine, type WorkspaceStatus, workspaceTarget } from "./status.ts";

export const SECTION = "team_work";
export const SETUP_MESSAGE = "team-work-setup";
export const STATUS_KEY = "team-work";

export function isSubagent(env: NodeJS.ProcessEnv): boolean {
	return Object.entries(env).some(([key, value]) => key.startsWith("PI_SUBAGENT_") && Boolean(value));
}

function forgeOf(remote: Remote | undefined): string | undefined {
	if (!remote) return undefined;
	const path = safeId(remote.path);
	if (!path) return undefined;
	if (remote.host === "github.com" || remote.host.includes("github")) return `GitHub issues of ${path}`;
	if (remote.host === "gitlab.com" || remote.host.includes("gitlab")) return `GitLab issues of ${path}`;
	return undefined;
}

export function setupInstruction(project: Project): string {
	const forge = forgeOf(project.remote);
	const external = [forge ?? "GitHub or GitLab issues of this repo", "Linear", "Trello"].join(", ");
	return [
		`Ticket tracking is undecided for this project (${safePath(project.key)}).`,
		"Before choosing a source, call `team_work action=sources` to read the installed ttt's supported trackers; offer only sources it advertises, and do not infer support from this repo's Git host. The options below are examples, not the full list.",
		"At the first suitable moment (once the user's current request is clear, not in the middle of a tool chain), ask the user once, with your question tool, whether they want ticket tracking here. Offer:",
		`1. An external tracker: ${external}.`,
		"2. A local ttt board (recommend this as the minimum, even for a solo developer: no account, the tickets stay in .ttt/local).",
		"3. No ticket tracking.",
		"After the answer, call `team_work action=setup` with the chosen source, or `team_work action=decline` for no.",
		"The setup dialog handles github, gitlab, linear, trello, and local. For another source advertised by ttt, follow that installed ttt's setup instructions instead; do not pass it to setup or substitute a different source. Once its workspace is configured, ticket actions check support through ttt capabilities.",
		"For GitHub or GitLab, setup first lists the repo's labels: propose In Progress and In Review label names (and colors if useful) in the style of the existing labels, show them beside the existing ones, and let the user bind existing labels or create the proposed ones and edit their names; then call setup again with `labels` (and `createLabels: true` for new ones).",
		"setup shows the user the ttt init options (source, repo, user, labels, auth) and runs only after they confirm. Never put a token value in any argument; Linear and Trello keys come from the environment.",
		"Ask only once: if the user dismisses the question, do not ask again in this session. Once a decision is recorded this project is never asked again.",
	].join("\n");
}

/** For a clone whose team shared .ttt/project.toon but where this user has no personal ttt config yet. */
export function personalInstruction(workspace: WorkspaceStatus): string {
	return [
		`This project shares its ttt settings in .ttt/project.toon (${workspaceTarget(workspace)}), but the user has no personal ttt config here yet.`,
		"At the first suitable moment (once the user's current request is clear, not in the middle of a tool chain), ask the user once, with your question tool, whether to set up their personal ttt config for this shared project, so they can claim and hand off its tickets. Offer yes or no; this is not the full setup: the source, target, and labels are the team's and stay as they are.",
		knownSource(workspace.source)
			? "For yes, call `team_work action=setup` without source or labels. On GitHub or GitLab confirm the user (default: the authenticated login) and auth (cli by default, or token with tokenEnv naming a variable that is set); Trello needs user (the member); Linear and Trello keys come from the environment. setup shows the shared target and that confirming it lets the user's credentials go to that host, and runs only after they confirm."
			: "For yes, call `team_work action=sources` to check this installed ttt, then follow ttt's own personal-setup instructions for the shared source. This extension's setup dialog does not handle that source; do not substitute github or gitlab.",
		"For no, call `team_work action=decline`. Ask only once: if the user dismisses the question, do not ask again in this session.",
	].join("\n");
}

interface SessionView {
	getSessionId(): string;
	getBranch(): { type: string; customType?: string }[];
}

function alreadyInstructed(sessionManager: SessionView | undefined): boolean {
	try {
		return sessionManager?.getBranch().some((e) => e.type === "custom_message" && e.customType === SETUP_MESSAGE) ?? false;
	} catch {
		return false;
	}
}

/** Whether the user declined tracking for this project; an unreadable record counts as declined, so nothing is asked. */
function declined(env: NodeJS.ProcessEnv, key: string): boolean {
	try {
		return readDecision(env, key)?.state === "declined";
	} catch {
		return true;
	}
}

export function registerPrompt(pi: ExtensionAPI, env: NodeJS.ProcessEnv, paths: PathsCache): void {
	const projects = new Map<string, Promise<Project>>();
	const instructed = new Set<string>();

	pi.on("before_agent_start", async (event, ctx) => {
		if (isSubagent(env)) return;
		let project = projects.get(ctx.cwd);
		if (!project) {
			project = resolveProject(ctx.cwd);
			projects.set(ctx.cwd, project);
		}
		const resolved = await project;
		// The home folder or the filesystem root outside git is not a project: nothing to report or ask.
		if (!resolved.git && (resolved.key === projectKey(env.HOME?.trim() || homedir()) || dirname(resolved.key) === resolved.key)) return;
		let state: ProjectState;
		try {
			const session = sessionEnv(env, ctx.cwd);
			state = await projectState(session, ctx.cwd, resolved, (dir) => paths.lookup(session, ctx.cwd, resolved, dir));
		} catch {
			// Never the exception's text: it can quote file contents.
			event.systemPromptOptions.sections[SECTION] = "ttt: status unavailable (the decision record could not be read)";
			return;
		}
		const line = statusLine(state);
		event.systemPromptOptions.sections[SECTION] = line;
		if (ctx.hasUI) ctx.ui.setStatus(STATUS_KEY, line);

		const personal = state.kind === "workspace" && state.workspace.personalMissing === true && !declined(env, resolved.key);
		if ((state.kind !== "undecided" && !personal) || !ctx.hasUI || event.messageType !== "user") return;
		const sessionManager = ctx.sessionManager as unknown as SessionView | undefined;
		const session = sessionManager?.getSessionId() ?? "";
		if (instructed.has(session) || alreadyInstructed(sessionManager)) return;
		instructed.add(session);
		const content = state.kind === "workspace" ? personalInstruction(state.workspace) : setupInstruction(resolved);
		return { message: { customType: SETUP_MESSAGE, content, display: false } };
	});
}
