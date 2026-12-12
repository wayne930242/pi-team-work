import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { encode } from "@toon-format/toon";
import { ANCHOR_PLACEHOLDER } from "../src/actions/start.ts";
import { parseTicketDoc } from "../src/ticket.ts";
import { CAPS, FIXTURES, fakeTtt, gitRepo, handoffBlock, loadPi, type Rule, capsToon, showToon } from "./helpers.ts";

const fixture = (name: string) => readFileSync(join(FIXTURES, name), "utf8");

// ---- start

test("start reads the ticket, claims it, and returns the latest handoff and a todo seed", async () => {
	const fake = fakeTtt([
		CAPS,
		{ match: ["show"], stdout: showToon({}, [handoffBlock({ next: "Newest step" }), handoffBlock({ head: "old", next: "Older step" })]) },
		{ match: ["claim"], stdout: "✅ Claimed SKALD-42\nNext: bun test\n" },
	]);
	const { text, details } = await loadPi(fake.env).call({ action: "start", ticket: "42", order: "auto", project: "skald" });
	assert.deepEqual(fake.work(), [
		["show", "42", "--remote", "--toon"],
		["claim", "SKALD-42", "--order", "auto", "--project", "skald"],
	]);
	assert.match(text, /Claimed SKALD-42/);
	assert.match(text, /next: Newest step/);
	assert.match(text, /ttt claim said:\n✅ Claimed SKALD-42/);
	assert.deepEqual(details.todoSeed, {
		metadata: { ticket: "SKALD-42", ticketSource: "github" },
		subject: "SKALD-42: Fix the dice roller",
		description: "https://github.com/wayne930242/skald/issues/42\n\nThe roller drops modifiers.",
		anchor: ANCHOR_PLACEHOLDER,
		next: "Newest step",
	});
});

test("start and pickup keep a reported priority, including zero, and do not invent an absent one", async () => {
	for (const priority of [0, 2, 4, undefined, 5, 1.5]) {
		const fake = fakeTtt([CAPS, { match: ["show"], stdout: showToon({ priority }) }, { match: ["claim"] }]);
		const pi = loadPi(fake.env);
		for (const action of ["pickup", "start"]) {
			const { details, text } = await pi.call({ action, ticket: "42" }, { cwd: fake.dir });
			const expected = priority === 0 || priority === 2 || priority === 4 ? priority : undefined;
			assert.equal(details.priority, expected);
			if (expected === undefined) assert.doesNotMatch(text, /priority:/);
			else assert.ok(text.includes(`priority: ${expected}`));
		}
	}
});

test("start binds the todo to the tracker named by ttt", async () => {
	const caps = { ...CAPS, stdout: capsToon({ workspace: { source: "local" } }) };
	const fake = fakeTtt([caps, { match: ["show"], stdout: fixture("show-skald-42.toon") }, { match: ["claim"], stdout: "Claimed" }]);
	const { details } = await loadPi(fake.env).call({ action: "start", ticket: "42" });
	assert.deepEqual((details.todoSeed as { metadata: unknown }).metadata, { ticket: "SKALD-42", ticketSource: "github" });
});

test("start omits ticketSource for an unrecognized tracker", async () => {
	const caps = { ...CAPS, stdout: capsToon({ sources: ["custom"], workspace: { source: "custom" } }) };
	const fake = fakeTtt([caps, { match: ["show"], stdout: showToon() }, { match: ["claim"], stdout: "Claimed" }]);
	const { details } = await loadPi(fake.env).call({ action: "start", ticket: "42" });
	assert.deepEqual((details.todoSeed as { metadata: unknown }).metadata, { ticket: "SKALD-42" });
});

test("a refused claim is reported with ttt's reason and never retried", async () => {
	const fake = fakeTtt([
		CAPS,
		{ match: ["show"], stdout: showToon({ status: "status: in progress", assignees: ["someone"] }) },
		{ match: ["claim"], stderr: "SKALD-42 is In Progress and assigned to someone; not claimed.\n", code: 1 },
	]);
	await assert.rejects(loadPi(fake.env).call({ action: "start", ticket: "42" }), /refused \(exit 1\); nothing was retried:\nSKALD-42 is In Progress and assigned to someone/);
	assert.equal(fake.work().filter((argv) => argv[0] === "claim").length, 1);
});

test("missing cycle data recommends sync without running it", async () => {
	const fake = fakeTtt([CAPS, { match: ["show"], stdout: showToon() }, { match: ["claim"], stderr: "No cycle data found", code: 1 }]);
	await assert.rejects(loadPi(fake.env).call({ action: "start", ticket: "42" }), /run `ttt sync`/i);
	assert.deepEqual(fake.work().map(args => args[0]), ["show", "claim"]);
});

test("start refuses project without order before reading the ticket", async () => {
	const fake = fakeTtt([CAPS]);
	await assert.rejects(loadPi(fake.env).call({ action: "start", ticket: "42", project: "skald" }), /project goes with order/);
	assert.deepEqual(fake.work(), []);
});

// ---- comments

const commentShow = { match: ["show"], stdout: fixture("show-comments.toon") };
const latestBody = "Latest 🎲\n  Verify modifiers.  \n";

for (const action of ["start", "pickup", "comments"]) {
	test(`comment index: ${action} shows the same ten previews, not the bodies`, async () => {
		const fake = fakeTtt([CAPS, commentShow, { match: ["claim"], stdout: "Claimed" }]);
		const repo = gitRepo(); // origin exists, but has no handoff branch
		const { text, details } = await loadPi(fake.env).call({ action, ticket: "42", ...(action === "comments" ? { list: true } : {}) }, { cwd: repo.work });
		const index = details.commentIndex as { entries: { id: string; preview: string }[]; older: number };
		assert.ok(index, "missing commentIndex");
		assert.deepEqual(index.entries.map(e => e.id), ["c12", "c11", "c10", "c09", "c08", "c07", "c06", "c05", "c04", "c03"]);
		assert.deepEqual(index.entries[0], { id: "c12", author: "bob", createdAt: "2026-12-12T00:00:00Z", length: [...latestBody].length, preview: "Latest 🎲", handoffBlock: false, attachmentCount: 0 });
		assert.match(index.entries[1]!.preview, /…$/u);
		assert.doesNotMatch(index.entries[1]!.preview, /�|CUT/);
		assert.match(text, /c10[^\n]*\[handoff block\]/);
		assert.match(text, /2 older[^\n]*action=comments[^\n]*before=c03/);
		assert.doesNotMatch(text + JSON.stringify(details), /Verify modifiers|DO NOT PREVIEW|Oldest note/);
		assert.equal(index.older, 2);
		assert.deepEqual(fake.work().map(argv => argv[0]), action === "start" ? ["show", "claim"] : ["show"]);
	});
}

test("comment reader: full text defaults to last, accepts an opaque id, and preserves whitespace", async () => {
	const fake = fakeTtt([CAPS, commentShow]);
	const pi = loadPi(fake.env);
	for (const [params, id, author, body] of [
		[{}, "c12", "bob", latestBody], [{ comment: "last" }, "c12", "bob", latestBody],
		[{ comment: "c02" }, "c02", "bob", "\n  Keep this indentation.\r\nSecond paragraph.  \n"],
	] as const) {
		const { text } = await pi.call({ action: "comments", ticket: "42", ...params });
		assert.ok(text.endsWith(`\n${body}`));
		assert.match(text.split("\n")[0]!, new RegExp(`${id}.*${author}.*2026-12-`));
	}
	assert.deepEqual(fake.work(), Array.from({ length: 3 }, () => ["show", "42", "--remote", "--toon"]));
	assert.deepEqual(pi.confirms, []);
});

test("comment reader: before excludes the cursor, limit controls page size, oldest ends paging", async () => {
	const pi = loadPi(fakeTtt([CAPS, commentShow]).env);
	for (const [before, expected, older] of [["c03", ["c02"], 1], ["c02", ["c01"], 0], ["c01", [], 0]] as const) {
		const { details } = await pi.call({ action: "comments", ticket: "42", list: true, before, limit: 1 });
		const page = details.commentIndex as { entries: { id: string }[]; older: number };
		assert.deepEqual(page.entries.map(e => e.id), expected);
		assert.equal(page.older, older);
	}
});

test("comment reader: reject unknown ids and incompatible arguments rather than returning a different comment", async () => {
	const pi = loadPi(fakeTtt([CAPS, commentShow]).env);
	for (const [params, error] of [
		[{ comment: "absent" }, /absent/], [{ list: true, before: "absent" }, /absent/],
		[{ list: true, comment: "c01" }, /comment.*list|list.*comment/], [{ before: "c03" }, /list: true/],
		[{ limit: 1 }, /list: true/], [{ list: true, limit: 0 }, /positive integer/],
	] as const) await assert.rejects(pi.call({ action: "comments", ticket: "42", ...params }), error);
});

test("comment reader: no comments is explicit for last and pickup without a handoff", async () => {
	const pi = loadPi(fakeTtt([CAPS, { match: ["show"], stdout: showToon() }]).env);
	for (const action of ["comments", "pickup"]) assert.match((await pi.call({ action, ticket: "42" })).text, /no comments/i);
});

// ---- handoff

const PREVIEW = { digest: "fc172748bd07933e", at: "2026-11-30T12:03:18+08:00", comment: [{ body: "Handoff of SKALD-42 by wayne930242\n\nNext: Merge\n```toon ttt-handoff\nticket: SKALD-42\n```\n" }] };

function handoffFake(post: Rule = { match: ["handoff", "--digest"], stderr: "SKALD-42: handoff posted.\n" }) {
	return fakeTtt([CAPS, { match: ["handoff", "--dry-run", "--toon"], stdout: encode(PREVIEW) }, post]);
}

const HANDOFF = {
	action: "handoff",
	ticket: "SKALD-42",
	branch: "feat/skald-42",
	head: "2b3c4d5e",
	next: "Merge after review",
	reviewedHead: "2b3c4d5e",
	review: "P0/P1=0",
	tests: [{ command: "npm test", sha: "2b3c4d5e", result: "pass" }],
	blockers: ["Waits for Alice"],
	pr: 51,
	release: true,
};

const ARGS = [
	"handoff",
	"SKALD-42",
	"--branch",
	"feat/skald-42",
	"--head",
	"2b3c4d5e",
	"--next",
	"Merge after review",
	"--reviewed-head",
	"2b3c4d5e",
	"--review",
	"P0/P1=0",
	"--tests",
	"npm test @ 2b3c4d5e = pass",
	"--blocker",
	"Waits for Alice",
	"--pr",
	"51",
	"--release",
];

test("handoff shows ttt's verified preview and, on the user's yes, posts exactly that preview", async () => {
	const fake = handoffFake();
	const pi = loadPi(fake.env);
	const { text, details } = await pi.call(HANDOFF, { answer: true });
	assert.deepEqual(fake.work(), [
		[...ARGS, "--dry-run", "--toon"],
		[...ARGS, "--digest", PREVIEW.digest, "--at", PREVIEW.at],
	]);
	assert.equal(pi.confirms.length, 1);
	assert.equal(pi.confirms[0]?.title, "Post this handoff to SKALD-42?");
	assert.ok(pi.confirms[0]?.message.startsWith(PREVIEW.comment[0]?.body ?? "?"));
	assert.match(pi.confirms[0]?.message ?? "", /releases your claim/);
	assert.match(text, /Handoff posted to SKALD-42/);
	assert.equal(details.posted, true);
});

test("a declined handoff posts nothing", async () => {
	const fake = handoffFake();
	const pi = loadPi(fake.env);
	const { text, details } = await pi.call(HANDOFF, { answer: false });
	assert.deepEqual(fake.work(), [[...ARGS, "--dry-run", "--toon"]]);
	assert.match(text, /declined.*nothing was posted/);
	assert.equal(details.posted, false);
});

test("without a UI, handoff returns the preview and posts nothing", async () => {
	const fake = handoffFake();
	const pi = loadPi(fake.env);
	const { text, details } = await pi.call(HANDOFF, { hasUI: false, answer: true });
	assert.deepEqual(fake.work(), [[...ARGS, "--dry-run", "--toon"]]);
	assert.equal(pi.confirms.length, 0);
	assert.match(text, /No UI to confirm in, so nothing was posted/);
	assert.ok(text.includes(PREVIEW.comment[0]?.body ?? "?"));
	assert.deepEqual([details.posted, details.reason], [false, "no-ui"]);
});

test("a value ttt cannot verify refuses the handoff before the user is asked", async () => {
	const fake = fakeTtt([CAPS, { match: ["handoff"], stderr: "Error: --head 2b3c4d5e is not origin/feat/skald-42 (it is 9f8e7d6c).\n", code: 1 }]);
	const pi = loadPi(fake.env);
	await assert.rejects(pi.call(HANDOFF, { answer: true }), /ttt handoff SKALD-42 refused: --head 2b3c4d5e is not origin\/feat\/skald-42/);
	assert.equal(pi.confirms.length, 0);
	assert.equal(fake.work().length, 1);
});

test("a handoff that is on the ticket already reports that nothing new was posted", async () => {
	const fake = handoffFake({ match: ["handoff", "--digest"], stderr: "SKALD-42: this handoff (head 2b3c4d5e, same next step) is posted already; nothing posted.\n" });
	const { text, details } = await loadPi(fake.env).call(HANDOFF, { answer: true });
	assert.match(text, /on SKALD-42 already; nothing new was posted/);
	assert.deepEqual([details.posted, details.reason], [false, "already-posted"]);
});

test("a post ttt refuses after the yes is reported as refused", async () => {
	const fake = handoffFake({ match: ["handoff", "--digest"], stderr: "Error: the comment is not the one previewed\n", code: 1 });
	await assert.rejects(loadPi(fake.env).call(HANDOFF, { answer: true }), /refused: the comment is not the one previewed/);
});

const RISK = `heavy @ ${"a".repeat(40)} | scope: all writers | signals: shared contract`;
const RISK_CAPS = { match: ["capabilities"], stdout: capsToon({ features: ["show-toon", "handoff", "risk-declaration"] }) };

test("handoff with risk passes the worker's exact declaration to both ttt calls", async () => {
	const fake = fakeTtt([RISK_CAPS, { match: ["handoff", "--dry-run"], stdout: encode(PREVIEW) }, { match: ["handoff", "--digest"], stdout: "posted" }]);
	await loadPi(fake.env).call({ ...HANDOFF, head: "a".repeat(40), risk: RISK }, { answer: true });
	for (const args of fake.work()) assert.deepEqual(args.slice(args.indexOf("--risk"), args.indexOf("--risk") + 2), ["--risk", RISK]);
});

test("requesting risk on an older ttt refuses before previewing a comment", async () => {
	const fake = handoffFake();
	await assert.rejects(loadPi(fake.env).call({ ...HANDOFF, risk: RISK }), /risk-declaration/);
	assert.deepEqual(fake.work(), []);
});

test("declare sends the exact preview digest only after a yes; decline and headless do not post", async () => {
	for (const ui of [{ answer: true, hasUI: true }, { answer: false, hasUI: true }, { answer: true, hasUI: false }]) {
		const fake = fakeTtt([RISK_CAPS, { match: ["declare", "--dry-run"], stdout: encode(PREVIEW) }, { match: ["declare", "--digest"], stdout: "posted" }]);
		const pi = loadPi(fake.env);
		const { details } = await pi.call({ action: "declare", ticket: "42", risk: RISK }, ui);
		const args = ["declare", "42", "--risk", RISK];
		assert.deepEqual(fake.work(), [[...args, "--dry-run", "--toon"], ...(ui.answer && ui.hasUI ? [[...args, "--digest", PREVIEW.digest, "--at", PREVIEW.at]] : [])]);
		assert.equal(details.posted, ui.answer && ui.hasUI);
		if (ui.hasUI) assert.equal(pi.confirms[0]?.message, PREVIEW.comment[0].body);
	}
});

// ---- tracker names

function setIdentity(dir: string, source: string) {
	const ws = join(dir, ".ttt");
	mkdirSync(ws);
	writeFileSync(join(ws, "local.toon"), encode({ current_user: "alice" }));
	writeFileSync(join(ws, "config.toon"), encode({ source: { type: source }, users: { alice: { id: "opaque-42", displayName: "林 小安", login: "Alice-Dev" } } }));
}

for (const source of ["linear", "github", "gitlab", "trello", "local"]) {
	test(`${source}: start and pickup expose the current tracker name`, async () => {
		const caps = { ...CAPS, stdout: capsToon({ workspace: { source } }) };
		const fake = fakeTtt([caps, { match: ["show"], stdout: showToon() }, { match: ["claim"], stdout: "Claimed" }]);
		setIdentity(fake.dir, source);
		const name = ["github", "gitlab"].includes(source) ? "Alice-Dev" : "林 小安";
		const pi = loadPi(fake.env);
		for (const action of ["start", "pickup"]) {
			const { text, details } = await pi.call({ action, ticket: "42" }, { cwd: fake.dir });
			assert.equal(details.currentUserDisplayName, name);
			assert.ok(text.includes(name));
		}
	});
}

test("shared workspace uses the personal config paths ttt reports", async () => {
	const personal = fakeTtt([]).dir;
	setIdentity(personal, "local");
	const files = Object.fromEntries(["config", "local", "project", "cache", "cycle", "env"].map(key => [key, join(personal, ".ttt", `${key}.toon`)]));
	const fake = fakeTtt([CAPS, { match: ["--version"], stdout: "ttt v3.21.0" }, { match: ["config", "paths"], stdout: JSON.stringify(files) }, { match: ["show"], stdout: showToon() }]);
	mkdirSync(join(fake.dir, ".ttt"));
	const { details } = await loadPi(fake.env).call({ action: "pickup", ticket: "42" }, { cwd: fake.dir });
	assert.equal(details.currentUserDisplayName, "林 小安");
});

for (const [field, params] of Object.entries({
	next: { ...HANDOFF, next: "等老闆確認" },
	blockers: { ...HANDOFF, blockers: ["clear", "ask THE BOSS."] },
	review: { ...HANDOFF, review: "the boss approved" },
	command: { ...HANDOFF, tests: [{ command: "test 'the boss'", sha: HANDOFF.head, result: "pass" }] },
	risk: { ...HANDOFF, risk: `${RISK}; 老闆` },
	declare: { action: "declare", ticket: "42", risk: `${RISK}; the boss` },
	close: { action: "close", ticket: "42", message: "As requested by the boss" },
})) {
	test(`${field}: refuse a role nickname before preview or post`, async () => {
		const fake = fakeTtt([RISK_CAPS]);
		setIdentity(fake.dir, "linear");
		const pi = loadPi(fake.env);
		await assert.rejects(pi.call(params, { cwd: fake.dir, answer: true }), /林 小安/);
		assert.deepEqual(fake.work(), []);
		assert.deepEqual(pi.confirms, []);
	});
}

test("role check respects English word boundaries", async () => {
	const fake = handoffFake();
	await loadPi(fake.env).call({ ...HANDOFF, next: "Check the bossy and soothe boss cases" }, { hasUI: false });
	assert.equal(fake.work().length, 1);
});

test("no configured name: reject without guessing a replacement", async () => {
	const fake = fakeTtt([CAPS]);
	await assert.rejects(loadPi(fake.env).call({ ...HANDOFF, next: "老闆" }), /tracker display name/i);
	assert.deepEqual(fake.work(), []);
});

// ---- pickup

function pickupFake(handoff: Record<string, unknown> | undefined) {
	return fakeTtt([CAPS, { match: ["show"], stdout: showToon({}, handoff ? [handoff] : []) }]);
}

test("pickup reports the next step and that the reviewed head is still origin/<branch>, and writes nothing", async () => {
	const repo = gitRepo();
	const head = repo.commit("a");
	repo.push();
	const fake = pickupFake(handoffBlock({ head, reviewed_head: head, review: "P0/P1=0" }));
	const { text, details } = await loadPi(fake.env).call({ action: "pickup", ticket: "42" }, { cwd: repo.work });
	assert.deepEqual(fake.work(), [["show", "42", "--remote", "--toon"]]);
	assert.match(text, /The handoff's head [0-9a-f]{12} is still origin\/feat\/skald-42\./);
	assert.match(text, /The reviewed head [0-9a-f]{12} is still origin\/feat\/skald-42\./);
	assert.match(text, /Next step: Merge after the boss reads the preview/);
	assert.match(text, /claimed nothing/);
	assert.deepEqual(details.reviewedHead, { kind: "current", sha: head });
});

test("pickup counts the commits pushed after the handoff's head", async () => {
	const repo = gitRepo();
	const head = repo.commit("a");
	repo.commit("b");
	repo.commit("c");
	repo.push();
	const fake = pickupFake(handoffBlock({ head }));
	const { text, details } = await loadPi(fake.env).call({ action: "pickup", ticket: "42" }, { cwd: repo.work });
	assert.match(text, /is in origin\/feat\/skald-42 with 2 commits after it/);
	assert.deepEqual(details.head, { kind: "behind", sha: head, after: 2 });
});

test("pickup says when the branch was rewritten or deleted after the handoff", async () => {
	const repo = gitRepo();
	const head = repo.commit("a");
	repo.push();
	repo.git(repo.work, "reset", "-q", "--hard", "HEAD~1");
	repo.commit("other");
	repo.push(true);
	const rewritten = await loadPi(pickupFake(handoffBlock({ head })).env).call({ action: "pickup", ticket: "42" }, { cwd: repo.work });
	assert.match(rewritten.text, /is not in origin\/feat\/skald-42: the branch was rewritten/);

	repo.git(repo.work, "push", "-q", "origin", "--delete", "feat/skald-42");
	const gone = await loadPi(pickupFake(handoffBlock({ head })).env).call({ action: "pickup", ticket: "42" }, { cwd: repo.work });
	assert.match(gone.text, /origin has no branch feat\/skald-42 any more/);
});

test("pickup prints the latest declaration even when it came without a handoff", async () => {
	const fake = fakeTtt([RISK_CAPS, { match: ["show"], stdout: `${showToon()}\nrisk: ${JSON.stringify(RISK)}` }]);
	const { text, details } = await loadPi(fake.env).call({ action: "pickup", ticket: "42" });
	assert.ok(text.includes(`risk: ${RISK}`));
	assert.equal(details.risk, RISK);
	assert.deepEqual(fake.work(), [["show", "42", "--remote", "--toon"]]);
});

test("pickup of a ticket without a handoff says so", async () => {
	const { text, details } = await loadPi(pickupFake(undefined).env).call({ action: "pickup", ticket: "42" });
	assert.match(text, /SKALD-42 has no handoff to pick up/);
	assert.match(text, /cannot report.*risk.*risk-declaration/);
	assert.equal(details.handoff, null);
});

test("ttt's own show document, as 3.18 encodes it, parses with its handoffs newest first", () => {
	const doc = parseTicketDoc(fixture("show-skald-42.toon"));
	assert.equal(doc?.ticket.id, "SKALD-42");
	assert.equal(doc?.ticket.description, "The roller drops modifiers.\nSee the log.");
	assert.equal(doc?.handoffs.length, 2);
	assert.deepEqual(doc?.handoffs[0], {
		ticket: "SKALD-42",
		by: "wayne930242",
		at: "2026-11-30T10:00:00+08:00",
		branch: "feat/skald-42",
		head: "HEAD_SHA",
		reviewed_head: "REVIEWED_SHA",
		review: "P0/P1=0",
		tests: [{ command: "bun test tests/unit/lib", sha: "HEAD_SHA", result: "pass" }],
		blockers: ["Waits for Alice"],
		next: "Merge after Alice reads the preview",
		pr: 51,
		released: true,
	});
	assert.equal(doc?.handoffs[1]?.next, "Older step");
});

// ---- close

const ORDER_LIST = "demo/2026-11-30-a  sealed  1 in-review, 1 dropped  owner coordinator@laptop\n";

test("a standalone ticket closes with ttt done -m, from the source when this workspace never claimed it", async () => {
	const fake = fakeTtt([
		CAPS,
		{ match: ["show"], stdout: showToon() },
		{ match: ["order", "list"], stdout: "No open orders ('--all' lists closed ones).\n" },
		{ match: ["done"], stdout: "✅ SKALD-42 done\n" },
	]);
	const { text, details } = await loadPi(fake.env).call({ action: "close", ticket: "42", message: "Fixed in #51", mergedSha: "9a8b7c6" });
	assert.deepEqual(fake.work().at(-1), ["done", "SKALD-42", "-m", "Fixed in #51", "--commit", "9a8b7c6", "--from-remote"]);
	assert.match(text, /Closed SKALD-42 \(standalone, ttt done\)/);
	assert.equal(details.via, "done");
});

test("a standalone ticket this workspace claimed closes from local data", async () => {
	const fake = fakeTtt([CAPS, { match: ["show"], stdout: showToon({ localStatus: "in-progress" }) }, { match: ["order", "list"], stdout: "" }, { match: ["done"], stdout: "done\n" }]);
	await loadPi(fake.env).call({ action: "close", ticket: "42", message: "Fixed" });
	assert.deepEqual(fake.work().at(-1), ["done", "SKALD-42", "-m", "Fixed"]);
});

test("a ticket in local data that this workspace never claimed closes from the source", async () => {
	const fake = fakeTtt([CAPS, { match: ["show"], stdout: showToon({ localStatus: "pending" }) }, { match: ["order", "list"], stdout: "" }, { match: ["done"], stdout: "done\n" }]);
	await loadPi(fake.env).call({ action: "close", ticket: "42", message: "Fixed" });
	assert.deepEqual(fake.work().at(-1), ["done", "SKALD-42", "-m", "Fixed", "--from-remote"]);
});

test("closing an already done standalone ticket reports nothing posted", async () => {
	const fake = fakeTtt([CAPS, { match: ["show"], stdout: showToon() }, { match: ["order", "list"], stdout: "" }, { match: ["done"], stdout: "SKALD-42 already Done (skipped)\n" }]);
	const { text, details } = await loadPi(fake.env).call({ action: "close", ticket: "42", message: "Fixed" });
	assert.match(text, /already done; nothing posted/i);
	assert.equal(details.skipped, true);
});

test("a standalone close needs a message", async () => {
	const fake = fakeTtt([CAPS, { match: ["show"], stdout: showToon() }, { match: ["order", "list"], stdout: "" }]);
	await assert.rejects(loadPi(fake.env).call({ action: "close", ticket: "42" }), /standalone: closing it needs a message/);
	assert.ok(!fake.work().some((argv) => argv[0] === "done"));
});

test("a ticket in an order this copy writes closes through ttt order close, never ttt done", async () => {
	const fake = fakeTtt([
		CAPS,
		{ match: ["show", "--remote"], stdout: showToon() },
		{ match: ["order", "list"], stdout: ORDER_LIST },
		{ match: ["order", "show"], stdout: fixture("order-open.toon") },
		{ match: ["order", "close"], stdout: "SKALD-42  done\nOrder demo/2026-11-30-a closed.\n" },
	]);
	const { text, details } = await loadPi(fake.env).call({ action: "close", ticket: "42", message: "Merged", mergedSha: "9a8b7c6" });
	assert.deepEqual(fake.work().slice(1), [
		["order", "list"],
		["order", "show", "demo/2026-11-30-a", "--toon"],
		["order", "close", "demo/2026-11-30-a", "--merged", "9a8b7c6"],
	]);
	assert.match(text, /Closed through work order demo\/2026-11-30-a/);
	assert.match(text, /the message was not posted/);
	assert.deepEqual([details.via, details.order], ["order", "demo/2026-11-30-a"]);
});

test("a ticket in an order handed off from this copy is refused, naming who writes the order", async () => {
	const fake = fakeTtt([
		CAPS,
		{ match: ["show", "--remote"], stdout: showToon() },
		{ match: ["order", "list"], stdout: "demo/2026-11-30-a  sealed (handed off)  1 in-review  owner coordinator@laptop\n" },
		{ match: ["order", "show"], stdout: fixture("order-handed-off.toon") },
	]);
	await assert.rejects(
		loadPi(fake.env).call({ action: "close", ticket: "42", message: "Merged", mergedSha: "9a8b7c6" }),
		/read-only: coordinator@laptop handed it off at 2026-11-30T04:08:30\.534Z\. The order's writer is the copy that imported that handoff/,
	);
	assert.ok(!fake.work().some((argv) => argv[0] === "done" || argv[1] === "close"));
});

test("a ticket in an order needs the merge commit", async () => {
	const fake = fakeTtt([
		CAPS,
		{ match: ["show", "--remote"], stdout: showToon() },
		{ match: ["order", "list"], stdout: ORDER_LIST },
		{ match: ["order", "show"], stdout: fixture("order-open.toon") },
	]);
	await assert.rejects(loadPi(fake.env).call({ action: "close", ticket: "42", message: "Merged" }), /holds SKALD-42: it closes with the train's merge commit/);
	assert.ok(!fake.work().some((argv) => argv[0] === "done" || argv[1] === "close"));
});

test("a ticket the order dropped is standalone again", async () => {
	const fake = fakeTtt([
		CAPS,
		{ match: ["show", "--remote"], stdout: showToon({ id: "SKALD-7" }) },
		{ match: ["order", "list"], stdout: ORDER_LIST },
		{ match: ["order", "show"], stdout: fixture("order-open.toon") },
		{ match: ["done"], stdout: "done\n" },
	]);
	const { details } = await loadPi(fake.env).call({ action: "close", ticket: "7", message: "Fixed" });
	assert.equal(details.via, "done");
	assert.deepEqual(fake.work().at(-1), ["done", "SKALD-7", "-m", "Fixed", "--from-remote"]);
});

test("ttt done's refusal is passed on", async () => {
	const fake = fakeTtt([
		CAPS,
		{ match: ["show"], stdout: showToon({ localStatus: "in-progress" }) },
		{ match: ["order", "list"], stdout: "" },
		{ match: ["done"], stderr: "SKALD-42 is closed as not planned; done will not reopen it.\n", code: 1 },
	]);
	await assert.rejects(loadPi(fake.env).call({ action: "close", ticket: "42", message: "x" }), /ttt done SKALD-42 refused \(exit 1\):\nSKALD-42 is closed as not planned/);
});
