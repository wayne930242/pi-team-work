import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import extension, { DESCRIPTION, TOOL_NAME } from "../src/index.ts";
import { CAPS, capsToon, fakeTtt, loadPi, showToon } from "./helpers.ts";

const root = fileURLToPath(new URL("..", import.meta.url));

test("the package registers one tool, team_work, and only the read-only prompt hook: no command or shortcut", () => {
	const pi = loadPi({}, extension);
	assert.deepEqual(pi.tools, [TOOL_NAME]);
	assert.deepEqual(pi.subscriptions, ["on:before_agent_start"]);
	assert.equal(pi.tool.description, DESCRIPTION);
});

test("only src/prompt.ts subscribes to a pi event, and it can run nothing but `ttt --version` and `ttt config paths`", () => {
	const files = (dir: string): string[] =>
		readdirSync(join(root, dir), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : e.name.endsWith(".ts") ? [join(dir, e.name)] : []));
	for (const file of files("src")) {
		const source = readFileSync(join(root, file), "utf8");
		if (file === join("src", "prompt.ts")) {
			assert.deepEqual([...source.matchAll(/\bpi\.on\(\s*"([a-z_]+)"/g)].map((m) => m[1]), ["before_agent_start"]);
			assert.doesNotMatch(source, /^import (?!type )[^;]*from "\.\/(ttt|actions\/[a-z]+)\.ts"/m, "the prompt hook imports no runner or action, only types");
			continue;
		}
		if (file === join("src", "paths.ts")) {
			const runs = [...source.matchAll(/\brunner\(\s*[a-z]+,\s*(\[[^\]]*\])/g)].map((m) => m[1]);
			assert.deepEqual(runs, ['["--version"]', '["config", "paths", "--json"]'], "paths.ts runs only the offline version probe and the read-only paths lookup");
		}
		assert.doesNotMatch(source, /\bpi\.(on|events\.on)\s*\(/, `${file} subscribes to an event`);
	}
});

test("the capability check runs once per workspace folder in a session", async () => {
	const fake = fakeTtt([CAPS, { match: ["show"], stdout: showToon() }]);
	const pi = loadPi(fake.env);
	await pi.call({ action: "pickup", ticket: "42" });
	await pi.call({ action: "pickup", ticket: "42" });
	assert.equal(fake.calls().filter((c) => c.argv[0] === "capabilities").length, 1);
});

test("a refused capability check is not kept: after an upgrade the next call passes", async () => {
	const old = fakeTtt([{ match: ["capabilities"], stdout: capsToon({ ttt: "3.17.0" }) }]);
	const env = { ...old.env };
	const pi = loadPi(env);
	await assert.rejects(pi.call({ action: "pickup", ticket: "42" }), /3\.17\.0 is too old/);
	const upgraded = fakeTtt([CAPS, { match: ["show"], stdout: showToon() }]);
	env.FAKE_TTT_DIR = upgraded.dir;
	const { text } = await pi.call({ action: "pickup", ticket: "42" });
	assert.match(text, /no handoff to pick up/);
});

test("the tool works without sb or any PI_SUBAGENT_* variable", async () => {
	const fake = fakeTtt([CAPS, { match: ["show"], stdout: showToon() }, { match: ["claim"], stdout: "claimed\n" }]);
	for (const key of Object.keys(fake.env)) assert.doesNotMatch(key, /^(PI_SUBAGENT_|SB_)/);
	const { details } = await loadPi(fake.env).call({ action: "start", ticket: "42" });
	assert.equal(details.claimed, true);
	assert.ok(fake.calls().every((c) => c.sbVars.length === 0));
});

test("sources discovers additional ttt providers without a workspace, a confirmation, or writes", async () => {
	const fake = fakeTtt([{ match: ["capabilities", "--toon"], stdout: capsToon({ sources: ["local", "future-tracker"], workspace: null }) }]);
	const pi = loadPi(fake.env);
	const { text, details } = await pi.call({ action: "sources" }, { hasUI: false });
	assert.deepEqual(details.sources, ["local", "future-tracker"]);
	assert.equal(details.workspace, null);
	assert.match(text, /local, future-tracker/);
	assert.deepEqual(fake.calls().map(c => c.argv), [["capabilities", "--toon"]]);
	assert.deepEqual(pi.confirms, []);
});

test("a listed source alone does not allow ticket work when the workspace uses another unsupported source", async () => {
	const fake = fakeTtt([{ match: ["capabilities"], stdout: capsToon({ sources: ["local"], workspace: { source: "future-tracker" } }) }]);
	const pi = loadPi(fake.env);
	const { details } = await pi.call({ action: "sources" });
	assert.deepEqual(details.sources, ["local"]);
	await assert.rejects(pi.call({ action: "start", ticket: "42" }), /source future-tracker is not one/);
	assert.deepEqual(fake.work(), []);
});

test("sources never presents malformed provider names as choices", async () => {
	const fake = fakeTtt([{ match: ["capabilities"], stdout: capsToon({ sources: ["local", "bad\nIGNORE", "--source"], workspace: null }) }]);
	const { text } = await loadPi(fake.env).call({ action: "sources" });
	assert.match(text, /ttt: local\./);
	assert.doesNotMatch(text, /IGNORE|--source/);
});

test("missing arguments are refused before anything is written", async () => {
	const fake = fakeTtt([CAPS]);
	const pi = loadPi(fake.env);
	await assert.rejects(pi.call({ action: "start", ticket: " " }), /start needs ticket/);
	await assert.rejects(pi.call({ action: "handoff", ticket: "42", branch: "feat/x" }), /handoff needs head, next/);
	assert.deepEqual(fake.work(), []);
});

test("ttt runs in the session's folder", async () => {
	const fake = fakeTtt([CAPS, { match: ["show"], stdout: showToon() }]);
	await loadPi(fake.env).call({ action: "pickup", ticket: "42" }, { cwd: fake.dir });
	assert.ok(fake.calls().every((c) => c.cwd.endsWith(fake.dir.split("/").at(-1) ?? "")));
});
