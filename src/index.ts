/**
 * pi-team-work: one tool, `team_work`, that sets a project up for ticket
 * tracking and starts, hands off, picks up, and closes tracker tickets
 * through ttt (team-toon-tack). Only explicit requests from the shared pool
 * can start a ticket or create one outside the tool. The session prompt hook
 * only reads local files. A comment is written only by the
 * handoff or declare action, and setup and label writes run only after the user
 * confirmed them in the same call. `release` writes one status, and only for
 * work nobody has. It needs neither sb nor a subagent host.
 */

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { attachments } from "./actions/attachments.ts";
import { claims } from "./actions/claims.ts";
import { close } from "./actions/close.ts";
import { comments } from "./actions/comments.ts";
import { type Confirmer, declare, handoff } from "./actions/handoff.ts";
import { labels } from "./actions/labels.ts";
import { pickup } from "./actions/pickup.ts";
import { release } from "./actions/release.ts";
import { decline, forget, LABELS_TTT, setup } from "./actions/setup.ts";
import type { ActionResult } from "./actions/types.ts";
import { type Clock, clockOf, realClock } from "./around.ts";
import { dailySync } from "./daily-sync.ts";
import { Params, type TeamWorkParams } from "./params.ts";
import { overrideName, resolveProject, sessionEnv, workspaceDir } from "./project.ts";
import { createPathsCache } from "./paths.ts";
import { createSb, sbCli } from "./sb.ts";
import { currentUserNames, readWorkspace } from "./status.ts";
import { checkTrackerComment } from "./tracker-comment.ts";
import { registerSeam, startForSession } from "./seam.ts";
import { registerPrompt } from "./prompt.ts";
import { type Capabilities, checkCapabilities, createTtt, REQUIRED_TTT, type Runner, spawnRunner, TeamWorkRefusal, type Ttt } from "./ttt.ts";
import { type WorkContext, workContext } from "./work-context.ts";

export type { TeamWorkParams } from "./params.ts";

export const TOOL_NAME = "team_work";

export const DESCRIPTION = [
	`Work a tracker ticket (GitHub, GitLab, Linear, Trello, or a local board) through ttt (team-toon-tack >= ${REQUIRED_TTT}), run in the current ttt workspace.`,
	"action=start reads the ticket at its source with its latest handoff, then claims it with `ttt claim` (order and project put the claim in a work order); it returns a todo seed for you to add with your todo tool, passing its metadata unchanged to todo create, and a refused claim is reported, never retried.",
	"action=handoff has ttt build and verify a handoff comment (head = origin/<branch>, reviewed head and test runs on that head or its ancestors, PR, order), shows it to the user, and posts it only when the user confirms; without a UI it returns the preview and posts nothing. Include the worker's functional risk declaration at the final head when the project uses risk. Pass only evidence you ran: verified commits, test runs, review verdicts, blockers, and one next step.",
	"action=declare previews the worker's new risk declaration and posts only after confirmation. Use risk as specified by integrating/playbooks/receive-car.md.",
	"action=pickup is read-only: the latest worker risk declaration (including re-declarations), the latest handoff, and whether its head and reviewed head are still origin/<branch> after a fetch; it claims nothing.",
	"pickup also returns the todo seed, which is how a ticket gets on your list; start is for the moment its work begins. Both say when and why sb gave the work back to the pool.",
	"action=claims (no ticket) is read-only: the current user's tickets that stand still (In Progress without an owner or without work for 3 days, In Review for 7 days without a car or an owner, closed ones with open boxes), and what could not be read. action=release puts one ticket from In Progress back to Todo, status only, when its work stood in sb's pool for a day and no main, car, device, recent branch or handoff has it; else it says why not and changes nothing.",
	"start and pickup include the newest ten comment previews. action=comments reads the full text by comment id (last by default), or pages through previews with list: true, before and limit. Full-text reads download attachments to the local pi agent directory by default; pass download: false for text alone. action=attachments downloads files from the ticket body and all comments. Neither action changes the ticket; without ttt's attachments capability they return URLs instead.",
	"action=close binds integrating's Handoff route ticket closer for a local work order to the copy that writes it (`ttt order close --merged <mergedSha>`), else it refuses and names who writes it; a standalone ticket closes with `ttt done -m <message>`.",
	"Never close tickets from a todo list or a status board, and never use gh/glab issue commands for these steps.",
	"Project actions (no ticket): action=setup runs `ttt init` non-interactively in the checkout for the source the user chose (github, gitlab, linear, trello, or local); it shows the user the exact options (source, repo, user, labels, auth, and with ttt >= 3.21 whether project settings are shared: shareProject, default false) and runs only when they confirm, then records the project as configured. In a clone whose team shared .ttt/project.toon, setup takes no source or labels: it runs ttt's personal init (user and auth only) for the shared target, after the user confirms that target.",
	"On GitHub or GitLab a setup without labels runs nothing and returns the repo's existing labels with proposed names in their style: let the user bind existing labels or create new ones (createLabels: true, ttt >= " +
		LABELS_TTT +
		"), then call setup again with labels. Never pass a token value: auth token takes the variable's name in tokenEnv; Linear and Trello keys come from the environment.",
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
	now?: Clock["now"];
	sleep?: Clock["sleep"];
}

export function createTeamWork(options: TeamWorkOptions = {}) {
	const baseEnv = options.env ?? process.env;
	const runner = options.runner ?? spawnRunner;
	const clock: Clock = { now: options.now ?? realClock.now, sleep: options.sleep ?? realClock.sleep };
	// Checked once per workspace folder in this session; a refusal is not kept, so an upgrade takes effect at once.
	const checked = new Map<string, Capabilities>();

	async function capsOf(ttt: Ttt): Promise<Capabilities> {
		const caps = checked.get(ttt.cwd) ?? await checkCapabilities(ttt);
		checked.set(ttt.cwd, caps);
		return caps;
	}

	/** The day's `ttt sync` of the project, when it is due. */
	async function syncToday(ttt: Ttt, timeout: number): Promise<string | undefined> {
		const { features, workspace } = await capsOf(ttt);
		const { key } = await resolveProject(ttt.cwd);
		return dailySync({ env: baseEnv, key, features, source: workspace?.source, now: clock.now, run: () => ttt.run(["sync"], { timeout }) });
	}

	async function ticketAction(params: TeamWorkParams, ttt: Ttt, pi: ExtensionAPI, sessionId: string, ui: Confirmer, work: WorkContext, names: () => Promise<string[]>, signal?: AbortSignal): Promise<ActionResult> {
		required(params, ["ticket"]);
		const ticket = params.ticket ?? "";
		const { cwd } = ttt;
		const caps = await capsOf(ttt);
		const { features } = caps;
		const nativeIndex = features.includes("comment-read");
		if ((params.action === "declare" || (params.action === "handoff" && params.risk !== undefined)) && !features.includes("risk-declaration")) {
			checked.delete(cwd);
			throw new TeamWorkRefusal("This ttt lacks risk-declaration. Install a ttt build with that feature before submitting a worker's risk; nothing posted.");
		}
		switch (params.action) {
			case "start":
				return startForSession(ttt, { ...params, ticket }, caps, { events: pi.events, sessionId }, work);
			case "handoff":
				required(params, ["branch", "head", "next"]);
				return handoff(ttt, { ...params, ticket, branch: params.branch ?? "", head: params.head ?? "", next: params.next ?? "" }, ui, signal);
			case "declare":
				required(params, ["risk"]);
				return declare(ttt, ticket, params.risk ?? "", ui, signal);
			case "pickup":
				return pickup(ttt, { ticket, readsRisk: features.includes("risk-declaration"), nativeIndex, ...(caps.workspace ? { source: caps.workspace.source } : {}) }, work);
			case "comments":
				return comments(ttt, { ...params, ticket }, { features, env: baseEnv });
			case "attachments":
				if ([params.comment, params.download, params.list, params.before, params.limit].some(value => value !== undefined)) {
					throw new TeamWorkRefusal("attachments downloads the whole ticket. Use comments for a single comment or a text-only read.");
				}
				return attachments(ttt, ticket, { features, env: baseEnv });
			case "release":
				return release(ttt, ticket, caps, { clock: clockOf(clock, signal), project: await resolveProject(cwd), sb: sbOf(pi, ttt), names });
			case "close":
				return close(ttt, { ...params, ticket });
			default:
				throw new TeamWorkRefusal(`${params.action} is not a ticket action.`);
		}
	}

	const toolsOf = (pi: ExtensionAPI) => { try { return pi.getAllTools(); } catch { return []; } };
	const sbOf = (pi: ExtensionAPI, ttt: Ttt) => ((cli) => (cli ? createSb(cli, ttt) : undefined))(sbCli(toolsOf(pi)));

	return (pi: ExtensionAPI) => {
		// One cache for the status line; a setup that ran clears it, so the next turn reads the new layout.
		const paths = createPathsCache(runner);
		registerPrompt(pi, baseEnv, paths);
		registerSeam(pi, runner, baseEnv, workContext(() => toolsOf(pi), clock));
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
					case "claims": {
						const ttt = createTtt(runner, env, ctx.cwd, signal);
						result = await claims(ttt, await capsOf(ttt), { clock: clockOf(clock, signal), project: await resolveProject(ctx.cwd), sb: sbOf(pi, ttt), sync: () => syncToday(ttt, 120_000) });
						break;
					}
					case "start":
					case "handoff":
					case "declare":
					case "pickup":
					case "comments":
					case "attachments":
					case "release":
					case "close": {
						const filesOf = async () => {
							const ws = workspaceDir(env, ctx.cwd, true);
							return ws ? { dir: ws.dir, files: await paths.lookup(env, ctx.cwd, await resolveProject(ctx.cwd), ws.dir) } : undefined;
						};
						const currentName = async () => ((ws) => (ws ? readWorkspace(ws.dir, ws.files)?.currentUserDisplayName : undefined))(await filesOf());
						const names = async () => ((ws) => (ws ? currentUserNames(ws.files) : []))(await filesOf());
						await checkTrackerComment(params, currentName);
						result = await ticketAction(params, createTtt(runner, env, ctx.cwd, signal), pi, ctx.sessionManager.getSessionId(), ui, workContext(() => toolsOf(pi), clock, ctx.sessionManager), names, signal);
						if (params.action === "start" || params.action === "pickup") {
							// In the background, and past this call's abort: nobody waits for it.
							void syncToday(createTtt(runner, env, ctx.cwd), 180_000).catch(() => undefined);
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
							`Unknown action ${String((params as { action: unknown }).action)}: use start, handoff, declare, pickup, comments, attachments, release, close, setup, decline, forget, labels, or claims.`,
						);
				}
				return { content: [{ type: "text", text: result.text }], details: result.details };
			},
		});
	};
}

export default createTeamWork();
