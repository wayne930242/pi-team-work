/** Explicit, session-local pool requests. ttt alone records the result of a write. */
import { isAbsolute } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { start, type StartParams, type TodoSeed } from "./actions/start.ts";
import { sessionEnv } from "./project.ts";
import { isPriority } from "./ticket.ts";
import { type Capabilities, checkCapabilities, createTtt, dataOf, isRecord, POOL_FEATURES, type Runner, TeamWorkRefusal, type Ttt } from "./ttt.ts";
import type { WorkContext } from "./work-context.ts";

type StartReply = { ok: true; seed: TodoSeed } | { ok: false; refusal: string };
type CreateReply = { ticket: string } | { refusal: string };

interface Claimant {
	events: ExtensionAPI["events"];
	sessionId: string;
}

function supportsPool(caps: Capabilities): boolean {
	return POOL_FEATURES.every(feature => caps.features.includes(feature));
}

/** Both entry points consult the same synchronous reply immediately before the claim. */
export function startForSession(ttt: Ttt, params: StartParams, caps: Capabilities, { events, sessionId }: Claimant, work?: WorkContext) {
	return start(ttt, params, caps, ticket => {
		if (!supportsPool(caps)) return;
		const out: { refuse?: string } = {};
		const request = { v: 1, sessionId, cwd: ttt.cwd, ticket, out };
		events.emit("teamwork:claiming", request);
		if (request.out?.refuse) throw new TeamWorkRefusal(request.out.refuse);
	}, work);
}

function nonempty(value: unknown): value is string {
	return typeof value === "string" && value.trim() !== "" && !value.includes("\0");
}

function refusal(error: unknown): string {
	return error instanceof TeamWorkRefusal ? error.message : "ttt did not complete. Check the tracker before retrying.";
}

async function createTicket(ttt: Ttt, caps: Capabilities, item: string, priority: number): Promise<CreateReply> {
	// config show reports keys (not display names or source ids), including team mode.
	const { currentUser } = await dataOf(ttt, ["config", "show"], "config show");
	const user = Array.isArray(currentUser) ? (currentUser.length === 1 ? currentUser[0] : undefined) : currentUser;
	const args = ["create", "--item", item, "--no-interactive"];
	if (caps.workspace?.capabilities.priorities !== false) args.push("-p", String(priority));
	if (nonempty(user)) args.push("-a", user);
	const { ticket } = await dataOf(ttt, args, "create");
	if (!isRecord(ticket) || !nonempty(ticket.id)) throw new TeamWorkRefusal("ttt create returned no ticket id. Check the tracker before retrying.");
	return { ticket: ticket.id };
}

function openSlot(value: unknown): value is Record<string, unknown> {
	return isRecord(value) && value.v === 1 && value.out === undefined;
}

export function registerSeam(pi: ExtensionAPI, runner: Runner, env: NodeJS.ProcessEnv, work?: WorkContext): void {
	async function workspace(cwd: unknown) {
		if (!nonempty(cwd) || !isAbsolute(cwd)) throw new TeamWorkRefusal("The pool request needs an absolute cwd.");
		const ttt = createTtt(runner, sessionEnv(env, cwd), cwd);
		const caps = await checkCapabilities(ttt);
		if (!supportsPool(caps)) {
			throw new TeamWorkRefusal(`ttt ${caps.ttt} does not support the shared pool. It needs both ${POOL_FEATURES.join(" and ")} (ttt 4.2.0).`);
		}
		return { ttt, caps };
	}

	// Pi does not await listeners. Reserve out synchronously and defer all I/O until after emit.
	pi.events.on("teamwork:start", request => {
		if (!openSlot(request)) return;
		const { cwd, sessionId, ticket } = request;
		request.out = Promise.resolve().then(async (): Promise<StartReply> => {
			if (!nonempty(sessionId) || !nonempty(ticket)) throw new TeamWorkRefusal("Pool start needs a sessionId and ticket.");
			const { ttt, caps } = await workspace(cwd);
			const result = await startForSession(ttt, { ticket }, caps, { events: pi.events, sessionId }, work);
			return { ok: true, seed: result.details.todoSeed };
		}).catch((error: unknown): StartReply => ({ ok: false, refusal: refusal(error) }));
	});
	pi.events.on("teamwork:create", request => {
		if (!openSlot(request)) return;
		const { cwd, item, priority } = request;
		request.out = Promise.resolve().then(async (): Promise<CreateReply> => {
			if (typeof item !== "string" || !/^p_[a-z2-7]{10}$/.test(item) || !isPriority(priority) || priority === 0) {
				throw new TeamWorkRefusal("Pool create needs an item uid and a priority from 1 to 4.");
			}
			const { ttt, caps } = await workspace(cwd);
			return createTicket(ttt, caps, item, priority);
		}).catch((error: unknown): CreateReply => ({ refusal: refusal(error) }));
	});
}
