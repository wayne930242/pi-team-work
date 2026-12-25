/** What `start` and `pickup` learn from sb about a ticket's work. Without sb, or when it does not answer, they say nothing of it. */

import { age, type Clock, each, fold, record, text } from "./around.ts";
import { type CameBack, cameBack, createSb, isCar, sbCli, works } from "./sb.ts";
import type { Ttt } from "./ttt.ts";

/** How many earlier claims one start asks sb about, the newest: each question starts a process. */
const CLAIMS = 6;

export interface WorkContext {
	readonly clock: Clock;
	cameBack(ttt: Ttt, ticket: string): Promise<CameBack | undefined>;
	/** The tickets this session claimed before that have no worker and no car. */
	idleClaims(ttt: Ttt, ticket: string): Promise<{ tickets: string[]; text: string } | undefined>;
}

interface SessionView {
	getSessionId(): string;
	getBranch(): readonly unknown[];
}
type Tools = () => Parameters<typeof sbCli>[0];

/** Each ticket a `team_work start` of this session claimed, with the time of its last start. */
function startedHere(entries: readonly unknown[]): Map<string, { ticket: string; at: number }> {
	const found = new Map<string, { ticket: string; at: number }>();
	for (const entry of entries) {
		const e = record(entry), message = record(e.message), details = record(message.details), ticket = text(details.ticket), at = Date.parse(String(e.timestamp));
		if (message.role !== "toolResult" || message.toolName !== "team_work" || details.action !== "start" || details.claimed !== true || !ticket || !Number.isFinite(at)) continue;
		found.delete(fold(ticket));
		found.set(fold(ticket), { ticket, at });
	}
	return found;
}

export function workContext(tools: Tools, clock: Clock, session?: SessionView): WorkContext {
	const sbOf = (ttt: Ttt) => ((cli) => (cli ? createSb(cli, ttt) : undefined))(sbCli(tools()));
	return {
		clock,
		cameBack: async (ttt, ticket) => ((items) => (items ? cameBack(items, ticket) : undefined))(await sbOf(ttt)?.items(true)),
		async idleClaims(ttt, ticket) {
			if (!session) return undefined;
			const own = session.getSessionId(), started = startedHere(session.getBranch());
			started.delete(fold(ticket));
			const sb = started.size > 0 ? sbOf(ttt) : undefined;
			if (!sb) return undefined;
			const claims = [...started.values()].slice(-CLAIMS);
			const idle = (await each(claims, 6, async (claim) => {
				// Whose claim it is, this computer knows. The devices' answers stay for a start, which needs them.
				const owners = await sb.here(claim.ticket);
				if (!owners || owners.gaps.length > 0) return [];
				const rows = owners.rows.filter(works), mine = rows.filter((r) => r.session === own && r.bound);
				return mine.length > 0 && !rows.some((r) => r.running || isCar(r)) ? [{ ...claim, todos: [...new Set(mine.flatMap((r) => r.todo ?? []))] }] : [];
			})).flat();
			if (idle.length === 0) return undefined;
			const named = idle.map((c) => `${c.ticket} (${[...c.todos.map((n) => `#${n}`), `${age(clock.now() - c.at)} ago`].join(", ")})`).join(", ");
			const todos = idle.flatMap((c) => c.todos), bare = idle.filter((c) => c.todos.length === 0).map((c) => c.ticket);
			return { tickets: idle.map((c) => c.ticket), text: [
				`This session already claimed ${named}, with no worker and no car on them. Claim a ticket when its work begins; what comes later goes on your list with action=pickup.`,
				`What you will not do goes back to the pool by its todo's number: pool {action: "answer", back: [${todos.join(", ") || "<its number>"}]}.`,
				...(bare.length > 0 ? [`${bare.join(", ")} ${bare.length === 1 ? "has" : "have"} no open todo here: add one first, todo {action: "create", subject: "…", metadata: {ticket: "${bare[0]}"}}.`] : []),
			].join(" ") };
		},
	};
}
