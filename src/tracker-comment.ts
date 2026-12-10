import type { TeamWorkParams } from "./params.ts";
import { TeamWorkRefusal } from "./ttt.ts";

/** Check the agent's text, not historical comments or ttt-generated metadata. */
export async function checkTrackerComment(params: TeamWorkParams, currentName: () => Promise<string | undefined>): Promise<void> {
	const fields = params.action === "handoff"
		? [params.next, params.review, params.risk, ...(params.blockers ?? []), ...(params.tests ?? []).map(test => test.command)]
		: params.action === "declare" ? [params.risk] : params.action === "close" ? [params.message] : [];
	if (!fields.some(value => value && /老闆|\bthe\s+boss\b/i.test(value))) return;
	const name = await currentName();
	throw new TeamWorkRefusal(`Use the person's tracker display name${name ? ` (current user: ${JSON.stringify(name)})` : ""} instead of a role nickname; nothing posted.`);
}
