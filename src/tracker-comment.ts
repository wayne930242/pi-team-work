/**
 * What the agent's text may not carry to a tracker: a credential, a block
 * ttt would trust as a confirmed handoff or declaration, and a session
 * nickname for the user.
 */

import type { TeamWorkParams } from "./params.ts";
import { refuseSecrets } from "./secrets.ts";
import { TeamWorkRefusal } from "./ttt.ts";

/**
 * A line that opens a handoff or declaration fence. ttt reads one written
 * exactly as it posts it; a tracker may rewrite Markdown on the way, so
 * quotes, lists, indents, longer or tilde fences and any case count too.
 */
const BLOCK_LINE = /^\s*(?:(?:[>*+-]|\d+[.)])\s*)*(?:`{3,}|~{3,}).*ttt-(handoff|declaration)\b/i;

function refuseBlocks(texts: readonly (string | undefined)[]): void {
	for (const text of texts) {
		for (const line of text?.split(/[\n\r\u2028\u2029]+/) ?? []) {
			const kind = BLOCK_LINE.exec(line)?.[1]?.toLowerCase();
			if (!kind) continue;
			throw new TeamWorkRefusal(
				`The text holds a ttt ${kind} block, which the next session would trust as verified and confirmed. Use action=${kind === "handoff" ? "handoff" : "declare"}, which checks it and asks the user; nothing posted.`,
			);
		}
	}
}

const DECIDES = "(?:approve[sd]?|confirm(?:s|ed)?|decide[sd]?|agree[sd]?|reject(?:s|ed)?|request(?:s|ed)?|ask(?:s|ed)?|sa(?:y|ys|id)|told|want(?:s|ed)?|prefer(?:s|red)?|repl(?:y|ies|ied)|answer(?:s|ed)?|reads?|review(?:s|ed)?|accept(?:s|ed)?|sign(?:s|ed)? off)";
const DECIDES_ZH = "(?:說|問|決定|裁示|指示|交代|拍板|點頭|核准|核可|批准|同意|確認|回覆|答應|要求|希望|想要|覺得|認為|表示|看過|看完|驗收|放行|授權)";
/** Not a character's boss ("NPC 老闆") nor somebody's ("客戶的老闆"). */
const BOSS_ZH = "(?<!NPC\\s?|的)老闆";
/**
 * The nickname as a person who decides, is asked or is addressed, or alone.
 * A game's boss ("the boss drops below 0 HP") or a customer's role is none.
 */
const NICKNAME = [
	new RegExp(`\\bthe\\s+boss(?:['’]s\\s+(?:decision|approval|call|answer|reply|request|review|word|confirmation|ok)|(?:\\s+(?:has|had|will|would|must|should|can|could|may|already|just|still|also|not|never|then|later)){0,3}\\s+${DECIDES})\\b`, "i"),
	/\b(?:ask(?:s|ed|ing)?|tell(?:s|ing)?|told|wait(?:s|ed|ing)?\s+(?:for|on)|await(?:s|ing)?|check(?:ed)?\s+with|up\s+to|according\s+to|per|report(?:s|ed)?\s+to|(?:approv|confirm|decid|decision|request|review|accept|reject|signed\s+off|answer|reply|word|ok)[a-z]{0,8}\s+(?:by|from|with|of))\s+the\s+boss\b(?!\s+(?:fight|battle|room|door|level|to\s+(?:spawn|appear|die|move|attack)))/i,
	/\b(?:hi|hey|dear)\s+boss\b/i,
	/(?:^|;)\s*the\s+boss\s*(?:;|$)/i,
	new RegExp(`${BOSS_ZH}的?(?:已經|已|剛剛|剛才|剛|也|還沒|沒有|沒|尚未|有|都|直接|親自|昨天|今天|後來){0,3}\\s?${DECIDES_ZH}`),
	/老闆的(?:意思|意見|話)/,
	/(?:等|請示|請教|請|詢問|問|回報|(?<![招接對看期])待)(?:過|了|一下)?老闆(?!出現|重生|刷新|死|攻擊|移動|血|技能)/,
	/(?:^|[\n。！？!?])\s?老闆(?:[，,]|[：:]\s?[「『“"])|@老闆/,
	/(?:^|[;；])\s*老闆\s*(?:[;；]|$)/,
];

/** The agent's text a ticket action would post. */
export const postedTexts = (params: TeamWorkParams): (string | undefined)[] => params.action === "handoff"
	? [params.next, params.review, params.risk, ...(params.blockers ?? []), ...(params.tests ?? []).map(test => test.command)]
	: params.action === "declare" ? [params.risk] : params.action === "close" ? [params.message] : [];

/** Check the agent's text, not historical comments or ttt-generated metadata. `texts` is what an everyday action would post. */
export async function checkTrackerComment(params: TeamWorkParams, env: NodeJS.ProcessEnv, currentName: () => Promise<string | undefined>, texts?: string[]): Promise<void> {
	const fields = texts ?? postedTexts(params);
	refuseSecrets(fields, env);
	refuseBlocks(fields);
	if (!fields.some(value => value && NICKNAME.some(rule => rule.test(value)))) return;
	const name = await currentName();
	throw new TeamWorkRefusal(`Use the person's tracker display name${name ? ` (current user: ${JSON.stringify(name)})` : ""} instead of a role nickname such as "the boss" or 「老闆」; nothing posted. If it means a character or a customer's role, call it by its name.`);
}
