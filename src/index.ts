/**
 * pi-team-work: one tool, `team_work`, that sets a project up for ticket
 * tracking and creates, reads, edits, comments on, starts, hands off, picks
 * up, and closes tracker tickets through ttt (team-toon-tack). Only explicit
 * requests from the shared pool can start a ticket or create one outside the
 * tool. The session prompt hook only reads local files. Creating, commenting,
 * editing and closing run without a dialog in the workspace's own project
 * (own-project.ts); a handoff, a risk declaration, setup and label writes run
 * only after the user confirmed them in the same call. `release` writes one
 * status, and only for work nobody has. It needs neither sb nor a subagent host.
 */

import { statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, resolve } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { attachments } from "./actions/attachments.ts";
import { claims } from "./actions/claims.ts";
import { close } from "./actions/close.ts";
import { comments } from "./actions/comments.ts";
import { type Confirmer, declare, handoff } from "./actions/handoff.ts";
import { labels } from "./actions/labels.ts";
import { next, NEXT_MS } from "./actions/next.ts";
import { pickup } from "./actions/pickup.ts";
import { release } from "./actions/release.ts";
import { decline, forget, setup } from "./actions/setup.ts";
import type { ActionResult } from "./actions/types.ts";
import { type Clock, clockOf, realClock } from "./around.ts";
import { dailySync } from "./daily-sync.ts";
import { checkAbilities, FIELDS, isEveryday, prepare, runEveryday } from "./everyday.ts";
import { refuseElsewhere } from "./own-project.ts";
import { FIELD_HELP, Params, projectParams, type TeamWorkParams } from "./params.ts";
import { overrideName, resolveProject, sessionEnv, workspaceDir } from "./project.ts";
import { createPathsCache, lookupPaths } from "./paths.ts";
import { createSb, sbCli } from "./sb.ts";
import { refuseSecrets } from "./secrets.ts";
import { currentUserNames, planKeyName, readWorkspace } from "./status.ts";
import { checkTrackerComment, postedTexts } from "./tracker-comment.ts";
import { refuseFlags, ticketOf } from "./ticket-ref.ts";
import { registerSeam, startForSession } from "./seam.ts";
import { registerPrompt } from "./prompt.ts";
import { type Capabilities, checkCapabilities, createTtt, LacksAbility, REQUIRED_TTT, type Runner, spawnRunner, TeamWorkRefusal, type Ttt, UPGRADE } from "./ttt.ts";
import { type WorkContext, workContext } from "./work-context.ts";

export type { TeamWorkParams } from "./params.ts";

export const TOOL_NAME = "team_work";

export const DESCRIPTION = [
	"Use for workspace tickets instead of gh/glab/ttt. No dialog in own projects: create title (+body, todo to link, priority 1 urgent–4 low, 0 none, assignee none for nobody; default you); comment ticket + body; edit ticket + title/body/priority/label (replaces all). bodyFile instead of body. close: choose ONE form. A ticket with its own commit goes in tickets, even one: {action:'close',tickets:[{ticket,commit,repo,message}]} ONLY. Otherwise ticket + message; work order: ticket + mergedSha from writer.",
	"show ticket; list query, status (tracker names; omit status with query to search all, otherwise open), label (match all), assignee any for everyone, priority, limit. pickup reads the latest handoff without claiming. comments reads newest; limit gives previews. handoff: ticket, branch, head, next, tests; release:true gives up claim. action:release is NOT a handoff. start claims ticket when work begins. Keep todo seed metadata. Check holders if already yours; never retry a refused claim. handoff/declare require confirmation. setup/labels/decline/forget: read team-work skill first. Never pass tokens. action:help, optional topic for fields and other steps.",
].join(" ");

const ACTION_HELP = [
	"Work with tickets (GitHub, GitLab, Linear, Trello, It's a Plan, local board) through ttt, in the current workspace. Use this instead of gh, glab or ttt; rarer steps go to those.",
	"No dialog in your own project: create opens a ticket and returns a todo seed (todo links an existing todo); comment posts body as a progress note; edit; close completes merged work. A ticket with its own commit goes in tickets, even one. A ticket in a work order closes alone, with mergedSha, from the copy that writes the order.",
	"Read-only: show; list (search and filters); next (free Todo tickets by priority); comments (one in full, or previews); attachments (downloads); claims (your stalled tickets); pickup (latest handoff and risk, checked against origin/<branch>, with a todo seed).",
	"start claims a ticket when work begins and returns its handoff, comments and todo seed; keep the seed's metadata. If it was already yours, check the holders first. Never retry a refused claim. release returns an untaken ticket to Todo.",
	"handoff passes unfinished work to someone else: verified commits, tests you ran, review verdicts, blockers, one next step. declare posts a new risk. Both post only after the user confirms.",
	"setup, labels, decline and forget manage tracking: read the team-work skill first.",
].join(" ");

const HANDOFF_FIELDS = ["order", "branch", "head", "risk", "next", "reviewedHead", "review", "tests", "blockers", "pr", "release"] as const;

function help(topic?: string): string {
	const key = topic?.trim().toLowerCase();
	const everyday = Object.entries(FIELDS).filter(([action]) => !key || action === key);
	const names = new Set<string>(everyday.flatMap(([, fields]) => fields));
	if (key === "handoff") for (const name of HANDOFF_FIELDS) names.add(name);
	if (key === "comments" || key === "next") names.add("limit");
	if (key === "comments" || key === "attachments") names.add("download");
	const fields = FIELD_HELP.filter(line => {
		const [name, prefix] = line.split(":", 2);
		const fieldTopic = key !== "release" && key !== "next" && name!.toLowerCase() === key;
		return !key || fieldTopic || names.has(name!.split("[", 1)[0]!) || prefix?.trim().split(", ").includes(key);
	});
	const actions = key ? ACTION_HELP.split(/(?<=\.) /).filter(line => line.toLowerCase().split(/\W+/).includes(key)).join(" ") : ACTION_HELP;
	return [actions, ...everyday.map(([action, args]) => `${action}: ${args.join(", ")}`), ...fields].filter(Boolean).join("\n") || "Unknown topic. Call action:help without topic for all actions and fields.";
}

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

	/** For a post: asked anew, since the workspace may have moved to another tracker, and with it to another key. */
	function capsForPost(ttt: Ttt): Promise<Capabilities> {
		checked.delete(ttt.cwd);
		return capsOf(ttt);
	}

	/** The day's `ttt sync` of the project, when it is due. */
	async function syncToday(ttt: Ttt, timeout: number): Promise<string | undefined> {
		const { features, workspace } = await capsOf(ttt);
		const { key } = await resolveProject(ttt.cwd);
		return dailySync({ env: baseEnv, key, features, source: workspace?.source, now: clock.now, run: () => ttt.run(["sync"], { timeout }) });
	}

	async function ticketAction(params: TeamWorkParams, ttt: Ttt, pi: ExtensionAPI, sessionId: string, ui: Confirmer, work: WorkContext, names: () => Promise<string[]>, personalMissing: () => Promise<boolean>, signal?: AbortSignal): Promise<ActionResult> {
		required(params, ["ticket"]);
		const { cwd } = ttt;
		const caps = await capsOf(ttt);
		const { features } = caps;
		const nativeIndex = features.includes("comment-read");
		if ((params.action === "declare" || (params.action === "handoff" && params.risk !== undefined)) && !features.includes("risk-declaration")) {
			checked.delete(cwd);
			throw new TeamWorkRefusal("This ttt lacks risk-declaration. Install a ttt build with that feature before submitting a worker's risk; nothing posted.");
		}
		const ticket = await ticketOf(ttt, caps, params.ticket ?? "");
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
				if ([params.commentId, params.download, params.list, params.before, params.limit].some(value => value !== undefined)) {
					throw new TeamWorkRefusal("attachments downloads the whole ticket. Use comments for a single comment or a text-only read.");
				}
				return attachments(ttt, ticket, { features, env: baseEnv });
			case "release":
				return release(ttt, ticket, caps, { clock: clockOf(clock, signal), project: await resolveProject(cwd), sb: sbOf(pi, ttt), names });
			case "close":
				refuseElsewhere(caps, [ticket]);
				return close(ttt, { ...params, ticket }, { caps, ui, personalMissing, ...(signal ? { signal } : {}) }).catch((error) => {
					if (error instanceof LacksAbility) checked.delete(cwd);
					throw error;
				});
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
			promptSnippet: "Create, find, read, comment on, edit, start, hand off and close tickets",
			parameters: Params,
			async execute(_toolCallId, raw, signal, _onUpdate, ctx) {
				if (raw.action === "help") return { content: [{ type: "text", text: help(raw.topic) }], details: {} };
				const params = { ...(raw as TeamWorkParams) };
				if (params.action === "release" && HANDOFF_FIELDS.some(field => params[field] !== undefined)) {
					throw new TeamWorkRefusal("release does not post a handoff. Use action:handoff with release:true to pass unfinished work and give up the claim.");
				}
				// `comment` was commentId's name when only reading existed; an old session may still pass it.
				if (params.action !== "comment" && params.comment !== undefined) {
					params.commentId ??= params.comment;
					delete params.comment;
				}
				// One absolute workspace override for every ttt call this action makes.
				const env = sessionEnv(baseEnv, ctx.cwd);
				const via = overrideName(baseEnv);
				const ui = { hasUI: ctx.hasUI, confirm: (t: string, m: string, o?: { signal?: AbortSignal }) => ctx.ui.confirm(t, m, o) };
				const project = { env, cwd: ctx.cwd, project: resolveProject };

				let result: ActionResult;
				switch (params.action) {
					case "setup":
						result = await setup(projectParams(params), {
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
						result = await labels(createTtt(runner, env, ctx.cwd, signal), projectParams(params), ui);
						break;
					case "next": {
						const upgrade = "next needs ttt with list-fields. Upgrade with `npm i -g team-toon-tack@^4.3.0`.";
						const deadline = AbortSignal.timeout(NEXT_MS);
						const stop = signal ? AbortSignal.any([signal, deadline]) : deadline;
						const dirs = [...new Set((params.repos ?? ["."]).map(dir => {
							const folder = resolve(ctx.cwd, dir.replace(/^~(?=\/|$)/, () => env.HOME || homedir()));
							if (!statSync(folder, { throwIfNoEntry: false })?.isDirectory()) throw new TeamWorkRefusal(`next: workspace folder not found: ${folder}`);
							return folder;
						}))];
						const workspaces = await Promise.all(dirs.map(async cwd => {
							// An explicit sibling workspace must not inherit this session's ttt override.
							const vars = { ...env };
							if (cwd !== ctx.cwd) { delete vars.TOON_DIR; delete vars.LINEAR_TOON_DIR; }
							const ttt = createTtt(runner, vars, cwd, stop);
							const caps = await capsOf(ttt).catch(error => {
								signal?.throwIfAborted();
								if (deadline.aborted) throw new TeamWorkRefusal(`next: ttt capabilities timed out after 10 s in ${cwd}; holders not known.`);
								if (error instanceof TeamWorkRefusal && error.message.includes(UPGRADE)) throw new TeamWorkRefusal(upgrade);
								throw error;
							});
							if (!caps.features.includes("list-fields")) {
								checked.delete(cwd);
								throw new TeamWorkRefusal(upgrade);
							}
							const ws = workspaceDir(vars, cwd, true);
							const repo = await resolveProject(ws ? dirname(ws.dir) : cwd, stop);
							signal?.throwIfAborted();
							if (deadline.aborted) throw new TeamWorkRefusal(`next: git timed out after 10 s in ${cwd}; branches not known.`);
							if (repo.mismatch) throw new TeamWorkRefusal(`next: git reports a different checkout for ${cwd}; branches unknown.`);
							const own = ws ? await resolveProject(cwd, stop) : repo;
							if (own.mismatch) throw new TeamWorkRefusal(`next: git reports a different checkout for ${cwd}; branches unknown.`);
							return { ttt, top: repo.checkout, tops: [...new Set([repo, own].map(p => p.checkout))], source: caps.workspace!.source, project: caps.workspace?.project, sb: sbOf(pi, ttt) };
						}));
						result = await next(workspaces, params.limit ?? 10, clock.now, deadline, signal);
						break;
					}
					case "claims": {
						const ttt = createTtt(runner, env, ctx.cwd, signal);
						result = await claims(ttt, await capsOf(ttt), { clock: clockOf(clock, signal), project: await resolveProject(ctx.cwd), sb: sbOf(pi, ttt), sync: () => syncToday(ttt, 120_000) });
						break;
					}
					case "create":
					case "comment":
					case "edit":
					case "show":
					case "list":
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
						// ttt says what the workspace is and where its settings are, asked anew: a guess could miss the variable.
						const refusePlanKey = async (caps: Capabilities, texts: readonly (string | undefined)[]) => {
							if (caps.workspace?.source !== "itsaplan" || !texts.some(Boolean)) return;
							const files = await lookupPaths(runner, env, ctx.cwd, signal);
							const name = files && planKeyName(files);
							if (!name) throw new TeamWorkRefusal("Could not read which variable holds the It's a Plan key, so the text was not checked for it; nothing posted. Run `ttt config paths`: it must work, and the local.toon it names must exist (without one, run setup).");
							refuseSecrets(texts, env, [name]);
						};
						const personalMissing = async () => ((ws) => (ws ? readWorkspace(ws.dir, ws.files)?.personalMissing === true : false))(await filesOf());
						refuseFlags([params.ticket, params.parent, ...(params.tickets ?? []).map((t) => t.ticket)]);
						const everyday = isEveryday(params) ? prepare(params, ctx.cwd, env) : undefined;
						await checkTrackerComment(params, env, currentName, everyday?.texts);
						if (params.action === "comments" && (params.body !== undefined || params.bodyFile !== undefined)) throw new TeamWorkRefusal("comments only reads; action=comment posts.");
						if (everyday) {
							const ttt = createTtt(runner, env, ctx.cwd, signal);
							const caps = await (everyday.texts.some(Boolean) ? capsForPost(ttt) : capsOf(ttt));
							try {
								checkAbilities(everyday, caps);
							} catch (error) {
								checked.delete(ttt.cwd);
								throw error;
							}
							await refusePlanKey(caps, everyday.texts);
							result = await runEveryday(ttt, everyday, { caps, ui, personalMissing, ...(signal ? { signal } : {}) });
							break;
						}
						const ttt = createTtt(runner, env, ctx.cwd, signal), texts = postedTexts(params);
						if (texts.some(Boolean)) {
							required(params, ["ticket"]);
							await refusePlanKey(await capsForPost(ttt), texts);
						}
						result = await ticketAction(params, ttt, pi, ctx.sessionManager.getSessionId(), ui, workContext(() => toolsOf(pi), clock, ctx.sessionManager), names, personalMissing, signal);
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
							`Unknown action ${String((params as { action: unknown }).action)}: use create, comment, edit, show, list, next, start, handoff, declare, pickup, comments, attachments, release, close, setup, decline, forget, labels, claims, or help.`,
						);
				}
				return { content: [{ type: "text", text: result.text }], details: result.details };
			},
		});
	};
}

export default createTeamWork();
