import assert from "node:assert/strict";
import { mkdtempSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { encode } from "@toon-format/toon";
import { ANCHOR_PLACEHOLDER } from "../src/actions/start.ts";
import { createTeamWork } from "../src/index.ts";
import type { Runner, RunResult } from "../src/ttt.ts";
import { capsToon, handoffBlock, loadPi, type Pi, showToon } from "./helpers.ts";

const cwd = realpathSync(tmpdir());
const start = { v: 1, cwd, sessionId: "pool-session", ticket: "42" };
const create = { v: 1, cwd, item: "p_abcdefgh23", priority: 2 };
const pool = ["work-store", "create-item"];
const ok = (stdout = ""): RunResult => ({ code: 0, stdout, stderr: "" });
const answer = (command: string, data: unknown) => ok(JSON.stringify({ v: 1, command, ok: true, data }));

function setup(options: {
	features?: string[];
	priorities?: boolean;
	currentUser?: string | string[];
	claim?: RunResult;
	create?: RunResult;
	env?: NodeJS.ProcessEnv;
} = {}) {
	const calls: Parameters<Runner>[] = [];
	const features = options.features ?? pool;
	const runner: Runner = async (bin, argv, run) => {
		calls.push([bin, argv, run]);
		switch (argv[0]) {
			case "capabilities": return ok(capsToon({
				ttt: options.features ? "4.1.0" : "4.2.0",
				features: ["show-toon", "handoff", "comment-read", ...features],
				workspace: { source: options.priorities === false ? "github" : "linear", capabilities: { priorities: options.priorities } },
			}));
			case "show": return ok(showToon({}, [handoffBlock({ next: "Check the roller" })]));
			case "comments": return ok(encode({ ticket: "SKALD-42", comments: [] }));
			case "sync": return ok("synced");
			case "claim": return options.claim ?? ok("claimed");
			case "config": return answer("config show", { currentUser: options.currentUser });
			case "create": return options.create ?? answer("create", { ticket: { id: "SKALD-43", sourceId: "opaque" }, cached: true });
			default: throw Error(`unexpected ${argv[0]}`);
		}
	};
	// Never the real agent folder: the daily sync keeps its note there.
	const env = { PI_CODING_AGENT_DIR: mkdtempSync(join(tmpdir(), "team-work-agent-")), ...options.env };
	const pi = loadPi(env, createTeamWork({ runner, env }));
	return { pi, calls, /** Without the day's background sync, which daily-sync.test.ts covers. */ argv: () => calls.map(([, args]) => args).filter((a) => a[0] !== "sync") };
}

function request(pi: Pi, channel: string, fields: Record<string, unknown>) {
	const slot: Record<string, unknown> = { ...fields };
	pi.emit(`teamwork:${channel}`, slot);
	assert.ok(slot.out instanceof Promise, `missing synchronous ${channel} reply slot`);
	return slot.out;
}

test("direct start offers the canonical id to the pool after reads; a synchronous refusal stops the claim", async () => {
	const { pi, argv } = setup();
	const seen: unknown[] = [];
	pi.on("teamwork:claiming", (event) => {
		const { out, ...fields } = event;
		seen.push(fields);
		Object.assign(out as object, { refuse: "held by another session" });
	});
	await assert.rejects(pi.call({ action: "start", ticket: "42" }, { cwd }), /held by another session/);
	assert.deepEqual(seen, [{ ...start, sessionId: "session-1", ticket: "SKALD-42" }]);
	assert.deepEqual(argv().map(a => a[0]), ["capabilities", "show", "comments"]);
});

test("a pool start uses the same claim check and honors a replaced out", async () => {
	const { pi, argv } = setup();
	pi.on("teamwork:claiming", (event) => { event.out = { refuse: "already held" }; });
	assert.deepEqual(await request(pi, "start", start), { ok: false, refusal: "already held" });
	assert.ok(!argv().some(a => a[0] === "claim"));
});

test("pool start runs start with the request session, cwd and override, returning just its todo seed", async () => {
	const { pi, calls, argv } = setup({ env: { TTT_BIN: "custom-ttt", LINEAR_TOON_DIR: "board" } });
	assert.equal(calls.length, 0);
	const seen: unknown[] = [];
	pi.on("teamwork:claiming", ({ out, ...fields }) => { seen.push([fields, argv().at(-1)?.[0]]); });
	const reply = request(pi, "start", start);
	assert.equal(calls.length, 0, "the listener reserves the slot before starting any I/O");
	assert.deepEqual(await reply, { ok: true, seed: {
		metadata: { ticket: "SKALD-42", ticketSource: "linear" },
		subject: "SKALD-42: Fix the dice roller",
		description: "https://github.com/wayne930242/skald/issues/42\n\nThe roller drops modifiers.",
		anchor: ANCHOR_PLACEHOLDER,
		next: "Check the roller",
	} });
	assert.deepEqual(seen, [[{ ...start, ticket: "SKALD-42" }, "comments"]]);
	assert.deepEqual(argv(), [["capabilities", "--toon"], ["show", "42", "--remote", "--toon"], ["comments", "SKALD-42", "-n", "10", "--toon"], ["claim", "SKALD-42"]]);
	for (const [bin, , opts] of calls) {
		assert.equal(bin, "custom-ttt");
		assert.equal(opts.cwd, cwd);
		assert.equal(opts.env.TOON_DIR, join(cwd, "board"));
		assert.equal(opts.env.LINEAR_TOON_DIR, undefined);
	}
});

test("pool start resolves a source conflict as a refusal, with no retry", async () => {
	const { pi, argv } = setup({ claim: { code: 8, stderr: "someone else claimed it", stdout: "" } });
	const reply = await request(pi, "start", start);
	assert.equal(reply.ok, false);
	assert.match(reply.refusal, /exit 8.*\nsomeone else claimed it/);
	assert.equal(argv().filter(a => a[0] === "claim").length, 1);
});

for (const currentUser of [undefined, [], ["alice", "bob"], "alice", ["alice"]]) {
	test(`create binds the uid with the pool priority and only a single current user key: ${JSON.stringify(currentUser)}`, async () => {
		const { pi, calls, argv } = setup({ currentUser, env: { TOON_DIR: "personal", LINEAR_TOON_DIR: "ignored" } });
		assert.deepEqual(await request(pi, "create", create), { ticket: "SKALD-43" });
		const assigned = currentUser === "alice" || currentUser?.length === 1;
		assert.deepEqual(argv(), [["capabilities", "--toon"], ["config", "show", "--json"],
			["create", "--item", create.item, "--no-interactive", "-p", "2", ...(assigned ? ["-a", "alice"] : []), "--json"]]);
		assert.ok(calls.every(([, , opts]) => opts.cwd === cwd && opts.env.TOON_DIR === join(cwd, "personal") && opts.env.LINEAR_TOON_DIR === undefined));
	});
}

test("a forge that explicitly lacks priorities gets one create without -p, still assigned to the user", async () => {
	const { pi, argv } = setup({ priorities: false, currentUser: "tester" });
	assert.deepEqual(await request(pi, "create", create), { ticket: "SKALD-43" });
	assert.deepEqual(argv().filter(a => a[0] === "create"), [["create", "--item", create.item, "--no-interactive", "-a", "tester", "--json"]]);
});

test("create returns the exit 3 envelope reason, not progress from stderr", async () => {
	const { pi, argv } = setup({ priorities: true, create: { code: 3, stderr: "Creating issue...", stdout: JSON.stringify({ v: 1, command: "create", ok: false, error: { code: "refused", message: "Already bound" } }) } });
	const reply = await request(pi, "create", { ...create, priority: 1 });
	assert.match(reply.refusal, /Already bound/);
	assert.deepEqual(argv().filter(a => a[0] === "create"), [["create", "--item", create.item, "--no-interactive", "-p", "1", "--json"]]);
});

test("an ambiguous create result is never a success or retried", async () => {
	for (const bad of [ok("not JSON"), answer("create", { ticket: { sourceId: "opaque" } }), answer("show", { ticket: { id: "wrong" } })]) {
		const { pi, argv } = setup({ create: bad });
		const reply = await request(pi, "create", create);
		assert.match(reply.refusal, /check|verify/i);
		assert.equal(argv().filter(a => a[0] === "create").length, 1);
	}
});

for (const features of [[], ["work-store"], ["create-item"]]) {
	test(`without both features: direct claim unchanged, both pool requests name ttt version (${features})`, async () => {
		const { pi, argv } = setup({ features });
		const seen: unknown[] = [];
		pi.on("teamwork:claiming", e => seen.push(e));
		const result = await pi.call({ action: "start", ticket: "42", order: "auto", project: "skald" }, { cwd });
		assert.equal(result.details.claimed, true);
		assert.deepEqual(argv().at(-1), ["claim", "SKALD-42", "--order", "auto", "--project", "skald"]);
		const reply = await request(pi, "start", start);
		assert.equal(reply.ok, false);
		assert.match(reply.refusal, /4\.1\.0/);
		assert.match((await request(pi, "create", create)).refusal, /4\.1\.0/);
		assert.deepEqual(seen, []);
		assert.deepEqual(argv().filter(a => a[0] !== "capabilities").map(a => a[0]), ["show", "comments", "claim"]);
	});
}

test("ignore another protocol version and an answered slot; refuse invalid v1 fields before running ttt", async () => {
	const { pi, calls } = setup();
	for (const [name, fields] of [["start", start], ["create", create]] as const) {
		const other = { ...fields, v: 2 };
		pi.emit(`teamwork:${name}`, other);
		assert.ok(!("out" in other));
		const out = Promise.resolve({ refusal: "taken" });
		const taken = { ...fields, out };
		pi.emit(`teamwork:${name}`, taken);
		assert.equal(taken.out, out);
	}
	for (const patch of [{ sessionId: " " }, { ticket: "" }, { cwd: "relative" }]) assert.equal((await request(pi, "start", { ...start, ...patch })).ok, false);
	for (const patch of [{ priority: 0 }, { priority: 1.5 }, { priority: 5 }, { item: "L-12" }]) assert.ok((await request(pi, "create", { ...create, ...patch })).refusal);
	assert.deepEqual(calls, []);
});
