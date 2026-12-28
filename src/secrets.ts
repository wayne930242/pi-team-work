/**
 * Refuses text that holds a credential. Each rule has a name, and a refusal
 * gives that name, never the text it matched, so a false alarm can be
 * reworded and a real one does not spread.
 */

import { TeamWorkRefusal } from "./ttt.ts";

interface Rule {
	name: string;
	/** Its last group, or the whole match, is the credential. */
	shape: RegExp;
	/** Whether what it matched is a real one, where the shape alone cannot tell. */
	real?(value: string): boolean;
}

/** What people write in place of a credential: `<token>`, `$TOKEN`, `xxxx`, `password`, or where it is kept (`op://…`). */
function isPlaceholder(value: string): boolean {
	return /^[<$%{[(*.…]|^op:\/\/|EXAMPLE|^(?:user|username|pass|passwd|password|secret|token)$/i.test(value) || new Set(value.slice(-16).toLowerCase()).size <= 2 && value.length > 2;
}

const lettersAndDigits = (value: string) => /[A-Za-z]/.test(value) && /\d/.test(value);

/** The right side of `NAME=…` that is a value, not a name, a path, a date or code. */
const isAssigned = (value: string) => lettersAndDigits(value) && !/^(?:[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+$|\/|\d{4}-\d\d-\d\d|[A-Za-z_$][\w$]*[.([])/.test(value);

/** The same for a name in any case, where prose and code are more common: no path, URL, date, code, constant or ticket ID. */
const isSetting = (value: string) => lettersAndDigits(value) && !/^[<$%{[(*.…/]|^~\/|^[A-Z][A-Z0-9]{0,9}-\d{1,7}$|[.([{]|^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+$|^\d{4}-|^[a-z]+:\/\//.test(value);

const SECRET_WORD = "(?:SECRET|TOKEN|PASSWORD|PASSWD|PASSPHRASE|PWD|(?:API|SECRET|ACCESS|PRIVATE|SIGNING|ENCRYPTION|MASTER)_?KEY)";

const RULES: readonly Rule[] = [
	{ name: "private key", shape: /-----BEGIN [A-Z ]{0,40}PRIVATE KEY(?: BLOCK)?-----(?:\\[nr]|[\s>|"'`+])*(?:[A-Z][\w-]{0,40}: [^\n]{0,200}\n\s*){0,5}([A-Za-z0-9+/]{32,})/g },
	{ name: "GitHub token", shape: /\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_\w{40,})/g },
	{ name: "GitLab token", shape: /\bgl(?:pat|rt|dt|ft|cbt|ptt|soat|agent)-[\w-]{20,}/g },
	{ name: "npm token", shape: /\bnpm_[A-Za-z0-9]{36}/g },
	{ name: "Linear key", shape: /\blin_(?:api|oauth|wh)_[A-Za-z0-9]{32,}/g },
	{ name: "Trello token", shape: /\bATTA[A-Za-z0-9]{50,}/g },
	{ name: "OpenAI, Anthropic or OpenRouter key", shape: /\bsk-(?:(?:ant|proj|svcacct|admin|or-v1)-[\w-]{20,}|[A-Za-z0-9]{40,})/g },
	{ name: "Stripe key", shape: /\b(?:[sr]k_(?:live|test)_[A-Za-z0-9]{20,}|whsec_[A-Za-z0-9+/]{24,})/g },
	{ name: "Slack token or webhook", shape: /\bxox[a-z]-[\w-]{10,}|\bxapp-[\w-]{20,}|\bhooks\.slack\.com\/services\/T\w+\/B\w+\/\w{16,}/g },
	{ name: "Hugging Face token", shape: /\bhf_[A-Za-z0-9]{30,}/g },
	{ name: "Tailscale key", shape: /\btskey-[a-z]+-[\w-]{20,}/g },
	{ name: "AWS access key", shape: /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g },
	{ name: "Google API key", shape: /\bAIza[\w-]{35}/g },
	{ name: "JWT", shape: /\beyJ[\w-]{10,}\.eyJ[\w-]{10,}\.[\w-]{10,}/g },
	{ name: "URL with a password", shape: /\b[a-z][a-z0-9+.-]{1,20}:\/\/([^\s/:@]{0,200}):(?!\1@)([^\s/?#@]{1,400})@/gi },
	{ name: "Authorization header", shape: /\bAuthorization["'`]?\s{0,5}[:=]\s{0,5}["'`]?(?:Bearer|Basic|token)\s{1,5}([\w.~+/=-]{16,})/gi, real: lettersAndDigits },
	{ name: "bearer token", shape: /\bBearer\s{1,5}([\w.~+/=-]{20,})/gi, real: lettersAndDigits },
	{ name: "assignment to a secret's name", shape: new RegExp(`(?<![A-Z0-9_])(?:[A-Z0-9]{1,40}_){0,8}[A-Z0-9]{0,40}${SECRET_WORD}(?:\\s{0,3}=\\s{0,3}["'\`]?(?=\\S{8})|\\s{0,3}:\\s{1,3}["'\`]?(?=\\S{16}))([^\\s"'\`,;)]{8,})`, "g"), real: isAssigned },
	{ name: "value of a secret's name", shape: /(?<![A-Za-z0-9])(?:password|passwd|pwd|passphrase|secret|token|api[ _-]?key|access[ _-]?key|密碼|密码)["'`]?\s{0,3}[:=：]\s{0,3}["'`]?([^\s"'`,;)]{8,})/gi, real: isSetting },
];

const SECRET_NAME = /(?:^|_)(?:TOKEN|SECRET|CREDENTIALS?|KEY|APIKEY|PWD)(?:_|$)|PASSWORD|PASSWD|PASSPHRASE/i;
/** Names that hold a place, a kind or a public value: SSH_KEY_PATH, SECRET_BACKEND, STRIPE_PUBLISHABLE_KEY. */
const OPEN_NAME = /_(?:PATH|FILE|DIR|NAME|ID|URL|ENV|BACKEND|PROVIDER|STORE|MANAGER|ENGINE|TYPE|MODE|ALGORITHM|HEADER|PREFIX|VERSION|HOST)$|PUBLISHABLE|(?:^|_)PUBLIC(?:_|$)|^GIT_CONFIG_KEY_\d+$/i;
const URL_PASSWORD = /^[a-z][a-z0-9+.-]*:\/\/[^\s/:@]*:([^\s/?#@]+)@/i;

/** What an environment variable keeps secret: its value, or the password of the URL it holds. */
function secretOf([name, value]: [string, string | undefined]): [string, string][] {
	if (!value) return [];
	const secret = URL_PASSWORD.exec(value)?.[1] ?? (SECRET_NAME.test(name) && !OPEN_NAME.test(name) && !value.startsWith("/") ? value : "");
	return secret.length >= 12 && !isPlaceholder(secret) ? [[name, secret]] : [];
}

function ruleOf(text: string): string | undefined {
	return RULES.find(({ shape, real }) => {
		for (const match of text.matchAll(shape)) {
			const value = match.at(-1)!;
			if (!isPlaceholder(value) && (real?.(value) ?? true)) return true;
		}
		return false;
	})?.name;
}

/** The set variable among `names` whose value a text holds. For variables known to keep a key, whatever they are called. */
export function heldKey(texts: readonly (string | undefined)[], env: NodeJS.ProcessEnv, names: readonly string[]): string | undefined {
	return names.find((name) => {
		const value = env[name]?.trim();
		return Boolean(value) && texts.some((text) => text?.includes(value!));
	});
}

/** `keyNames` are variables the workspace is configured to read a key from. */
export function refuseSecrets(texts: readonly (string | undefined)[], env: NodeJS.ProcessEnv, keyNames: readonly string[] = []): void {
	const held = Object.entries(env).flatMap(secretOf);
	for (const text of texts) {
		if (!text) continue;
		const variable = heldKey([text], env, keyNames) ?? held.find(([, value]) => text.includes(value))?.[0];
		const rule = variable ? undefined : ruleOf(text);
		if (!variable && !rule) continue;
		throw new TeamWorkRefusal(
			`The text ${variable ? `holds the value of ${variable}, which looks like a secret` : `looks like a secret (rule: ${rule})`}; nothing posted. Take it out, and replace the credential if it was shown elsewhere. For an example write a placeholder such as <token>.`,
		);
	}
}
