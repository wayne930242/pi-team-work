import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { encode } from "@toon-format/toon";
import { CAPS, capsToon, fakeTtt, loadPi } from "./helpers.ts";

const ticket = "SKALD-42";
const date = "2026-12-10T02:00:00Z";
const pic = "https://example.test/diagram.png";
const pdf = "https://example.test/spec.pdf";
const bundle = "https://example.test/artifacts.zip";
const handoff = { ticket, by: "bob", head: "abc", branch: "feat/test", next: "check", at: date };
const block = `\`\`\`toon ttt-handoff\n${encode(handoff)}\n\`\`\``;
const body = `Screenshot ![diagram](${pic}) and [file](${pdf})`;
const remote = { match: ["show"], stdout: encode({ticket: { id: ticket, description: `[archive](${bundle})` }, comments: [
	{ id: "1", createdAt: date, user: "bob", body: block },
	{ id: "2", createdAt: date, user: "eve", body: block },
	{ id: "3", createdAt: date, user: "eve", body: "🎲".repeat(81) },
	{ id: "4", createdAt: date, user: "eve", body },
], handoffs: [handoff] }) };
const cap = (...features: string[]) => ({ ...CAPS, stdout: capsToon({features: ["handoff", "show-toon", ...features]}) });
const list = { action: "comments", ticket, list: true };

test("legacy comment index marks the trusted block, never the other author's copy", async () => {
	const { text } = await loadPi(fakeTtt([CAPS, remote]).env).call(list);
	assert.match(text, /^1 [^\n]*\[handoff block\]/m);
	assert.doesNotMatch(text, /^2 [^\n]*\[handoff block\]/m);
});

test("legacy comment index truncates at 79 code points plus ellipsis", async () => {
	const { text } = await loadPi(fakeTtt([CAPS, remote]).env).call(list);
	assert.ok(text.includes(`| ${"🎲".repeat(79)}…`));
});

test("skill gates native comment reads on the actual capability", () => {
	const skill = readFileSync(new URL("../skills/team-work/SKILL.md", import.meta.url), "utf8");
	assert.match(skill, /comment-read/);
	assert.doesNotMatch(skill, /ttt ≥ next minor/);
});

test("native comment index takes trust, preview and count from ttt", async () => {
	const row = { id: "4", createdAt: date, user: "app", handoff: true, length: 4, preview: "native preview", attachments: 2 };
	const fake = fakeTtt([cap("comment-read", "attachments"), remote, { match: ["comments"], stdout: encode({ticket, comments:[row]}) }]);
	const { text } = await loadPi(fake.env).call({ ...list, limit: 1 });
	assert.match(text, /4 [^\n]*\[handoff block\][^\n]*📎2[^\n]*native preview/);
	assert.ok(fake.work().some(argv => argv.join(" ") === `comments ${ticket} -n 1 --toon`));
});

test("old ttt: count attachment links, return URLs instead of paths, never download", async () => {
	const fake = fakeTtt([CAPS, remote]);
	const pi = loadPi(fake.env);
	assert.match((await pi.call(list)).text, /^4 .*📎2/m);
	for (const action of ["comments", "attachments"]) {
		const { text } = await pi.call({ action, ticket });
		assert.match(text, /ttt.*(too old|lacks)/i);
		assert.ok(text.includes(pic) && text.includes(pdf));
		assert.equal(text.includes(bundle), action === "attachments");
	}
	assert.ok(fake.work().every(([name]) => name === "show"));
});

test("default full-text read downloads into the resolved comment id directory; download: false skips it", async () => {
	const fake = fakeTtt([]);
	const dir = join(fake.agentDir, "team-work", "attachments", ticket, "4");
	const path = join(dir, "diagram.png");
	const attachment = { name: "diagram.png", url: pic, path, bytes: 4, mime: "image/png" };
	writeFileSync(join(fake.dir, "rules.json"), JSON.stringify([cap("attachments", "comment-read"), remote, { match: ["comments", "--attachments"], stdout: encode({ticket, comment:{id:"4", user:"eve", createdAt:date, body}, attachments:[attachment],links:["https://other.test/external"]}) }]));
	const pi = loadPi(fake.env);
	const { text, details } = await pi.call({ action: "comments", ticket });
	assert.ok(text.includes(path) && text.includes("https://other.test/external") && text.endsWith(body));
	assert.deepEqual(details.attachments, [attachment]);
	assert.ok(fake.work().some(argv => argv.join(" ") === `comments ${ticket} --show 4 --attachments ${dir} --toon`));
	await pi.call({ action: "comments", ticket, download: false });
	assert.equal(fake.work().filter(args => args.includes("--attachments")).length, 1);
});

test("ticket attachments use ttt attachments and return its local paths", async () => {
	const fake = fakeTtt([]);
	const dir = join(fake.agentDir, "team-work", "attachments", ticket);
	const attachment = { name: "archive.zip", url: bundle, path: join(dir, "archive.zip"), bytes: 12, mime: "application/zip" };
	writeFileSync(join(fake.dir, "rules.json"), JSON.stringify([cap("attachments"), remote, { match: ["attachments", "--out"], stdout: encode({ticket, attachments:[attachment],links:[]}) }]));
	const { text, details } = await loadPi(fake.env).call({ action: "attachments", ticket });
	assert.ok(text.includes(attachment.path));
	assert.deepEqual(details.attachments, [attachment]);
	assert.ok(fake.work().some(argv => argv.join(" ") === `attachments ${ticket} --out ${dir} --toon`));
});
