/**
 * pi-team-work: one tool, `team_work`, that sets a project up for ticket
 * tracking and starts, hands off, picks up, and closes tracker tickets
 * through ttt (team-toon-tack). Only explicit requests from the shared pool
 * can start a ticket or create one outside the tool. The session prompt hook
 * only reads local files. A comment is written only by the
 * handoff or declare action, and setup and label writes run only after the user
 * confirmed them in the same call. It needs neither sb nor a subagent host.
 */

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { attachments } from "./actions/attachments.ts";
import { close } from "./actions/close.ts";
import { comments } from "./actions/comments.ts";
import { type Confirmer, declare, handoff } from "./actions/handoff.ts";
import { labels } from "./actions/labels.ts";
import { pickup } from "./actions/pickup.ts";
import { decline, forget, LABELS_TTT, setup } from "./actions/setup.ts";
import type { ActionResult } from "./actions/types.ts";
import { Params, type TeamWorkParams } from "./params.ts";
import { overrideName, resolveProject, sessionEnv, workspaceDir } from "./project.ts";
import { createPathsCache } from "./paths.ts";
import { readWorkspace } from "./status.ts";
import { checkTrackerComment } from "./tracker-comment.ts";
import { registerSeam, startForSession } from "./seam.ts";
import { registerPrompt } from "./prompt.ts";
import { type Capabilities, checkCapabilities, createTtt, REQUIRED_TTT, type Runner, spawnRunner, TeamWorkRefusal, type Ttt } from "./ttt.ts";

export type { TeamWorkParams } from "./params.ts";

export const TOOL_NAME = "team_work";

export const DESCRIPTION = [
	`Work a tracker ticket (GitHub, GitLab, Linear, Trello, It's a Plan, or a local board) through ttt (team-toon-tack >= ${REQUIRED_TTT}), run in the current ttt workspace.`,
	"action=start reads the ticket at its source with its latest handoff, then claims it with `ttt claim` (order and project put the claim in a work order); it returns a todo seed for you to add with your todo tool, passing its metadata unchanged to todo create, and a refused claim is reported, never retried.",
	"action=handoff has ttt build and verify a handoff comment (head = origin/<branch>, reviewed head and test runs on that head or its ancestors, PR, order), shows it to the user, and posts it only when the user confirms; without a UI it returns the preview and posts nothing. Include the worker's functional risk declaration at the final head when the project uses risk. Pass only evidence you ran: verified commits, test runs, review verdicts, blockers, and one next step.",
	"action=declare previews the worker's new risk declaration and posts only after confirmation. Use risk as specified by integrating/playbooks/receive-car.md.",
	"action=pickup is read-only: the latest worker risk declaration (including re-declarations), the latest handoff, and whether its head and reviewed head are still origin/<branch> after a fetch; it claims nothing.",
	"start and pickup include the newest ten comment previews. action=comments reads the full text by comment id (last by default), or pages through previews with list: true, before and limit. Full-text reads download attachments to the local pi agent directory by default; pass download: false for text alone. action=attachments downloads files from the ticket body and all comments. Neither action changes the ticket; without ttt's attachments capability they return URLs instead.",
	"action=close binds integrating's Handoff route ticket closer for a local work order to the copy that writes it (`ttt order close --merged <mergedSha>`), else it refuses and names who writes it; a standalone ticket closes with `ttt done -m <message>`.",
	"Never close tickets from a todo list or a status board, and never use gh/glab issue commands for these steps.",
	"Project actions (no ticket): action=setup runs `ttt init` non-interactively in the checkout for the source the user chose (github, gitlab, linear, trello, itsaplan, or local); it shows the user the exact options (source, repo, user, labels, auth, and with ttt >= 3.21 whether project settings are shared: shareProject, default false) and runs only when they confirm, then records the project as configured. In a clone whose team shared .ttt/project.toon, setup takes no source or labels: it runs ttt's personal init (user and auth only) for the shared target, after the user confirms that target.",
	"On GitHub or GitLab a setup without labels runs nothing and returns the repo's existing labels with proposed names in their style: let the user bind existing labels or create new ones (createLabels: true, ttt >= " +
		LABELS_TTT +
		"), then call setup again with labels. Never pass a token value: auth token takes the variable's name in tokenEnv; Linear and Trello keys come from the environment.",
	"With itsaplan, give baseUrl (the REST API root) and project (<team>.<KEY>); apiKeyEnv names the key variable (default ITSAPLAN_API_KEY). Personal setup keeps the API root and project from .ttt/project.toon and accepts apiKeyEnv.",
	"action=decline records that the user wants no ticket tracking in this project, so no session asks again; action=forget clears the decision.",
	`action=labels changes the workspace's forge labels through \`ttt label\` (ttt >= ${LABELS_TTT}): op list reads; create, edit, and bind (role in-progress, in-review, canceled) run only after the user confirms.`,
].join(" ");

function required(params: TeamWorkParams, names: (keyof TeamWorkParams)[]): void {
	const missing = names.filter((name) => {
		const value = params[name];
		return typeof value !== "string" || value.trim() === "";
	});
	if (missing.length > 0) throw new TeamWorkRefusal(`${params.action} needs ${missing.join(", ")}.`);
}

export interface TeamWorkOptions {
	env?: NodeJS.ProcessEnv;
	runner?: Runner;
}

export function createTeamWork(options: TeamWorkOptions = {}) {
	const baseEnv = options.env ?? process.env;
	const runner = options.runner ?? spawnRunner;
	// Checked once per workspace folder in this session; a refusal is not kept, so an upgrade takes effect at once.
	const checked = new Map<string, Capabilities>();

	async function ticketAction(params: TeamWorkParams, ttt: Ttt, pi: ExtensionAPI, sessionId: string, ui: Confirmer, signal?: AbortSignal): Promise<ActionResult> {
		required(params, ["ticket"]);
		const ticket = params.ticket ?? "";
		const { cwd } = ttt;
		const caps = checked.get(cwd) ?? await checkCapabilities(ttt);
		checked.set(cwd, caps);
		const { features } = caps;
		const nativeIndex = features.includes("comment-read");
		if ((params.action === "declare" || (params.action === "handoff" && params.risk !== undefined)) && !features.includes("risk-declaration")) {
			checked.delete(cwd);
			throw new TeamWorkRefusal("This ttt lacks risk-declaration. Install a ttt build with that feature before submitting a worker's risk; nothing posted.");
		}
		switch (params.action) {
			case "start":
				return startForSession(ttt, { ...params, ticket }, caps, { events: pi.events, sessionId });
			case "handoff":
				required(params, ["branch", "head", "next"]);
				return handoff(ttt, { ...params, ticket, branch: params.branch ?? "", head: params.head ?? "", next: params.next ?? "" }, ui, signal);
			case "declare":
				required(params, ["risk"]);
				return declare(ttt, ticket, params.risk ?? "", ui, signal);
			case "pickup":
				return pickup(ttt, { ticket, readsRisk: features.includes("risk-declaration"), nativeIndex });
			case "comments":
				return comments(ttt, { ...params, ticket }, { features, env: baseEnv });
			case "attachments":
				if ([params.comment, params.download, params.list, params.before, params.limit].some(value => value !== undefined)) {
					throw new TeamWorkRefusal("attachments downloads the whole ticket. Use comments for a single comment or a text-only read.");
				}
				return attachments(ttt, ticket, { features, env: baseEnv });
			case "close":
				return close(ttt, { ...params, ticket });
			default:
				throw new TeamWorkRefusal(`${params.action} is not a ticket action.`);
		}
	}

	return (pi: ExtensionAPI) => {
		// One cache for the status line; a setup that ran clears it, so the next turn reads the new layout.
		const paths = createPathsCache(runner);
		registerPrompt(pi, baseEnv, paths);
		registerSeam(pi, runner, baseEnv);
		pi.registerTool({
			name: TOOL_NAME,
			label: "Team Work",
			description: DESCRIPTION,
			promptSnippet: "Set up ticket tracking for a project, edit its labels, read ticket comments, and start, hand off, re-declare risk, pick up, or close a tracker ticket through ttt",
			parameters: Params,
			async execute(_toolCallId, raw, signal, _onUpdate, ctx) {
				const params = raw as TeamWorkParams;
				// One absolute workspace override for every ttt call this action makes.
				const env = sessionEnv(baseEnv, ctx.cwd);
				const via = overrideName(baseEnv);
				const ui = { hasUI: ctx.hasUI, confirm: (t: string, m: string, o?: { signal?: AbortSignal }) => ctx.ui.confirm(t, m, o) };
				const project = { env, cwd: ctx.cwd, project: resolveProject };

				let result: ActionResult;
				switch (params.action) {
					case "setup":
						result = await setup(params, {
							...project,
							ttt: (cwd, override) => createTtt(runner, override ?? env, cwd, signal),
							ui,
							...(via ? { workspaceVia: via } : {}),
						});
						if (result.details.ran === true) {
							paths.clear();
							checked.clear();
						}
						break;
					case "decline":
						result = await decline(project);
						break;
					case "forget":
						result = await forget(project);
						break;
					case "labels":
						result = await labels(createTtt(runner, env, ctx.cwd, signal), params, ui);
						break;
					case "start":
					case "handoff":
					case "declare":
					case "pickup":
					case "comments":
					case "attachments":
					case "close": {
						const currentName = async () => {
							const ws = workspaceDir(env, ctx.cwd, true);
							if (!ws) return undefined;
							const files = await paths.lookup(env, ctx.cwd, await resolveProject(ctx.cwd), ws.dir);
							return readWorkspace(ws.dir, files)?.currentUserDisplayName;
						};
						await checkTrackerComment(params, currentName);
						result = await ticketAction(params, createTtt(runner, env, ctx.cwd, signal), pi, ctx.sessionManager.getSessionId(), ui, signal);
						if (params.action === "start" || params.action === "pickup") {
							const name = await currentName();
							if (name) {
								result.details.currentUserDisplayName = name;
								result.text += `\nCurrent user's tracker display name: ${JSON.stringify(name)}`;
							}
						}
						break;
					}
					default:
						throw new TeamWorkRefusal(
							`Unknown action ${String((params as { action: unknown }).action)}: use start, handoff, declare, pickup, comments, attachments, close, setup, decline, forget, or labels.`,
						);
				}
				return { content: [{ type: "text", text: result.text }], details: result.details };
			},
		});
	};
}

export default createTeamWork();
