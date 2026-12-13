import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { encode } from "@toon-format/toon";
import { readDecision, writeDecision } from "../src/decisions.ts";
import { createTeamWork } from "../src/index.ts";
import { SECTION } from "../src/prompt.ts";
import { capsToon, fakeTtt, gitRepo, loadPi, type Rule, routingRunner, showToon } from "./helpers.ts";

// It's a Plan (ttt's `itsaplan` source): one project of an instance, reached with an API key that
// ttt reads from an environment variable and never stores. The project is `<team>.<KEY>`.

const VERSION: Rule = { match: ["--version"], stdout: "team-toon-tack v4.2.1\n" };
const SUPPORTED_SOURCES = ["linear", "trello", "local", "github", "gitlab", "itsaplan"];
const BASE_URL = "https://plan.example.com/api";
const REF = "acme.MKT";
const credUrl = new URL(BASE_URL);
credUrl.username = "user";
credUrl.password = "pw";
const CRED_URL = credUrl.href;
const KEY_ENV = { ITSAPLAN_API_KEY: "plan-key-value-1" };

const PLAN_SOURCE = { type: "itsaplan", itsaplan: { base_url: BASE_URL, project: REF, key: "MKT" } };
const SHARED_PROJECT = { version: 1, source: PLAN_SOURCE, team: "mkt", teams: { mkt: { id: REF, name: "Marketing" } } };

/** A clone with `.ttt/` ignored; `shared` writes the team's project.toon, as a first user would have committed it. */
function clone(shared?: Record<string, unknown>) {
	const repo = gitRepo();
	const work = realpathSync(repo.work);
	const personal = realpathSync(mkdtempSync(join(tmpdir(), "team-work-home-")));
	const ttt = join(work, ".ttt");
	mkdirSync(ttt);
	writeFileSync(join(work, ".gitignore"), ".ttt/\n");
	const paths = {
		project: join(ttt, "project.toon"),
		config: join(personal, "config.toon"),
		local: join(personal, "local.toon"),
		env: join(personal, ".env"),
		cache: join(ttt, "cache.toon"),
		cycle: join(ttt, "cycle.toon"),
	};
	if (shared) writeFileSync(paths.project, encode(shared));
	return { repo, work, personal, ttt, paths };
}

function setupPi(paths: Record<string, string>, env: NodeJS.ProcessEnv = KEY_ENV, sources = SUPPORTED_SOURCES) {
	const fake = fakeTtt([
		VERSION,
		{ match: ["capabilities", "--toon"], stdout: capsToon({ ttt: "4.2.1", sources, workspace: null }) },
		{ match: ["config", "paths", "--json"], stdout: JSON.stringify(paths) },
		{ match: ["init"], stdout: "ok\n" },
	], env);
	const pi = loadPi(fake.env, createTeamWork({ env: fake.env, runner: routingRunner }));
	return { fake, pi };
}

const inits = (fake: ReturnType<typeof fakeTtt>) => fake.work().filter((argv) => argv[0] === "init" && !argv.includes("--help"));

// ---- config: the tool offers itsaplan, and setup builds ttt's init for it

test("the tool's source list offers itsaplan, with the instance and project parameters", () => {
	const { pi } = setupPi(clone().paths);
	const { properties } = JSON.parse(JSON.stringify(pi.tool.parameters));
	assert.ok(properties.source.enum.includes("itsaplan"), "the source enum includes itsaplan");
	for (const name of ["baseUrl", "apiKeyEnv", "webUrl"]) assert.ok(Object.hasOwn(properties, name), `${name} is a parameter`);
	assert.match(properties.project.description, /<team>\.<KEY>/);
});

test("setup of itsaplan runs init with the API root and project, shows where the key goes, and records the project", async () => {
	const c = clone();
	const { fake, pi } = setupPi(c.paths);
	const { text, details } = await pi.call({ action: "setup", source: "itsaplan", baseUrl: `${BASE_URL}/`, project: REF, user: "alice@example.com", webUrl: "https://plan.example.com/" }, { cwd: c.work, answer: true });
	assert.deepEqual(inits(fake), [["init", "--source", "itsaplan", "-y", `--base-url=${BASE_URL}`, `--project=${REF}`, "--web-url=https://plan.example.com", "--user=alice@example.com", "--api-key-env=ITSAPLAN_API_KEY", "--no-share-project"]]);
	const message = pi.confirms[0]?.message ?? "";
	assert.match(message, /Source: itsaplan/);
	assert.match(message, /API root: https:\/\/plan\.example\.com\/api/);
	assert.match(message, /Project: acme\.MKT/);
	assert.match(message, /Auth: ITSAPLAN_API_KEY from the environment/);
	assert.match(message, /lets your ITSAPLAN_API_KEY go to plan\.example\.com/);
	assert.ok(!JSON.stringify(fake.work()).includes("plan-key-value-1") && !message.includes("plan-key-value-1"), "no key value in argv or the dialog");
	assert.match(text, /ttt is set up .*itsaplan acme\.MKT/);
	assert.equal(details.source, "itsaplan");
	const record = readDecision(fake.env, c.work);
	assert.deepEqual(record?.state === "configured" ? [record.source, record.target] : [], ["itsaplan", REF]);
});

test("setup of itsaplan refuses a ttt build that does not advertise the source", async () => {
	const c = clone();
	const { fake, pi } = setupPi(c.paths, KEY_ENV, SUPPORTED_SOURCES.filter((source) => source !== "itsaplan"));
	await assert.rejects(pi.call({ action: "setup", source: "itsaplan", baseUrl: BASE_URL, project: REF }, { cwd: c.work, answer: true }), /ttt.*lists itsaplan/);
	assert.deepEqual(inits(fake), []);
	assert.equal(pi.confirms.length, 0);
});

test("setup of itsaplan passes a named key variable by name, only when it is set and is not a value", async () => {
	const c = clone();
	const { fake, pi } = setupPi(c.paths, { WORK_PLAN_KEY: "plan-key-value-2" });
	await pi.call({ action: "setup", source: "itsaplan", baseUrl: BASE_URL, project: REF, apiKeyEnv: "WORK_PLAN_KEY", shareProject: true }, { cwd: c.work, answer: true });
	assert.ok(inits(fake)[0]?.includes("--api-key-env=WORK_PLAN_KEY"));
	assert.ok(inits(fake)[0]?.includes("--share-project"));
	assert.match(pi.confirms[0]?.message ?? "", /Auth: WORK_PLAN_KEY from the environment/);

	const keyShapedLikeName = "LOOKS_LIKE_A_VARIABLE";
	for (const apiKeyEnv of ["NOT_SET_KEY", keyShapedLikeName, "lower_case"]) {
		const again = setupPi(c.paths, { WORK_PLAN_KEY: keyShapedLikeName, [keyShapedLikeName]: "fake-other-value" });
		await assert.rejects(again.pi.call({ action: "setup", source: "itsaplan", baseUrl: BASE_URL, project: REF, apiKeyEnv }, { cwd: c.work, answer: true }), (error: Error) => {
			assert.match(error.message, /apiKeyEnv/);
			assert.ok(!error.message.includes(keyShapedLikeName));
			return true;
		});
		assert.deepEqual(inits(again.fake), []);
	}
});

test("setup of itsaplan refuses what ttt would, before anything runs", async () => {
	const c = clone();
	const cases: [Record<string, unknown>, RegExp][] = [
		[{ project: REF }, /needs baseUrl/],
		[{ baseUrl: BASE_URL }, /needs project/],
		[{ baseUrl: "http://plan.example.com/api", project: REF }, /https/],
		[{ baseUrl: CRED_URL, project: REF }, /credentials, query, or fragment/],
		[{ baseUrl: `${BASE_URL}?preview=yes`, project: REF }, /credentials, query, or fragment/],
		[{ baseUrl: "not a url", project: REF }, /not a URL/],
		[{ baseUrl: BASE_URL, project: "MKT" }, /<team>\.<KEY>/],
		[{ baseUrl: BASE_URL, project: REF, webUrl: "javascript:alert(1)" }, /webUrl/],
		[{ baseUrl: BASE_URL, project: REF, labels: { inProgress: { name: "x" } } }, /labels and createLabels are for GitHub and GitLab, not itsaplan/],
		[{ baseUrl: BASE_URL, project: REF, auth: "token" }, /auth and tokenEnv are for GitHub and GitLab, not itsaplan/],
		[{ baseUrl: BASE_URL, project: REF, repo: "acme/app" }, /repo and host are for GitHub and GitLab/],
	];
	for (const [params, pattern] of cases) {
		const { fake, pi } = setupPi(c.paths);
		await assert.rejects(pi.call({ action: "setup", source: "itsaplan", ...params }, { cwd: c.work, answer: true }), pattern);
		assert.deepEqual(inits(fake), []);
		assert.equal(pi.confirms.length, 0);
	}
	const { pi } = setupPi(c.paths, {});
	await assert.rejects(pi.call({ action: "setup", source: "itsaplan", baseUrl: BASE_URL, project: REF }, { cwd: c.work, answer: true }), /ITSAPLAN_API_KEY/);
});

test("a baseUrl or apiKeyEnv for another source is refused", async () => {
	const c = clone();
	const { fake, pi } = setupPi(c.paths);
	await assert.rejects(pi.call({ action: "setup", source: "local", baseUrl: BASE_URL }, { cwd: c.work, answer: true }), /baseUrl, apiKeyEnv, and webUrl are for itsaplan/);
	assert.deepEqual(inits(fake), []);
});

// ---- config: a team's shared project.toon naming an itsaplan project is accepted, not rejected as an unknown source

test("a shared itsaplan project gets personal-only init, pinned to the shared API root and project", async () => {
	const c = clone(SHARED_PROJECT);
	const { fake, pi } = setupPi(c.paths);
	const { text, details } = await pi.call({ action: "setup", user: "alice@example.com" }, { cwd: c.work, answer: true });
	assert.deepEqual(inits(fake), [["init", "--source", "itsaplan", "-y", `--base-url=${BASE_URL}`, `--project=${REF}`, "--user=alice@example.com", "--api-key-env=ITSAPLAN_API_KEY"]]);
	const message = pi.confirms[0]?.message ?? "";
	assert.match(message, /Shared target: itsaplan project acme\.MKT at https:\/\/plan\.example\.com\/api/);
	assert.match(message, /lets your ITSAPLAN_API_KEY go to plan\.example\.com/);
	assert.match(text, /ttt is set up/);
	assert.equal(details.personalOnly, true);
	const record = readDecision(fake.env, c.work);
	assert.deepEqual(record?.state === "configured" ? [record.source, record.target] : [], ["itsaplan", REF]);
});

test("personal setup of a shared itsaplan project needs the key variable, and a named one is passed by name", async () => {
	const c = clone(SHARED_PROJECT);
	await assert.rejects(setupPi(c.paths, {}).pi.call({ action: "setup" }, { cwd: c.work, answer: true }), /ITSAPLAN_API_KEY/);
	const { fake, pi } = setupPi(c.paths, { WORK_PLAN_KEY: "plan-key-value-3" });
	await pi.call({ action: "setup", apiKeyEnv: "WORK_PLAN_KEY" }, { cwd: c.work, answer: true });
	assert.deepEqual(inits(fake), [["init", "--source", "itsaplan", "-y", `--base-url=${BASE_URL}`, `--project=${REF}`, "--api-key-env=WORK_PLAN_KEY"]]);
});

for (const [name, params, pattern] of [
	["another API root", { baseUrl: "https://other.example.com/api" }, /project\.toon sets itsaplan project acme\.MKT/],
	["another project", { project: "acme.OTHER" }, /project\.toon sets itsaplan project acme\.MKT/],
	["another web URL", { webUrl: "https://other.example.com" }, /project\.toon sets itsaplan project acme\.MKT/],
	["another source", { source: "github" }, /project\.toon sets itsaplan/],
	["labels", { labels: { inProgress: { name: "x" } } }, /labels.*shared project/s],
	["a forge host", { host: "git.acme.dev" }, /repo, host, auth, and tokenEnv are for GitHub and GitLab, not itsaplan/],
] as const) {
	test(`personal setup of a shared itsaplan project refuses ${name}, and nothing runs`, async () => {
		const c = clone(SHARED_PROJECT);
		const { fake, pi } = setupPi(c.paths);
		await assert.rejects(pi.call({ action: "setup", ...params }, { cwd: c.work, answer: true }), pattern);
		assert.deepEqual(inits(fake), []);
		assert.equal(pi.confirms.length, 0);
	});
}

for (const [name, source] of [
	["a plain-http API root", { type: "itsaplan", itsaplan: { base_url: "http://plan.example.com/api", project: REF } }],
	["an API root with credentials", { type: "itsaplan", itsaplan: { base_url: CRED_URL, project: REF } }],
	["a project that is not <team>.<KEY>", { type: "itsaplan", itsaplan: { base_url: BASE_URL, project: "../x" } }],
	["no itsaplan settings", { type: "itsaplan" }],
] as const) {
	test(`a shared project.toon with ${name} is refused`, async () => {
		const c = clone({ ...SHARED_PROJECT, source });
		const { fake, pi } = setupPi(c.paths);
		await assert.rejects(pi.call({ action: "setup" }, { cwd: c.work, answer: true }), /project\.toon is not valid/);
		assert.deepEqual(inits(fake), []);
	});
}

test("a change to the shared It's a Plan target while confirming stops init", async () => {
	const c = clone(SHARED_PROJECT);
	const { fake, pi } = setupPi(c.paths);
	await assert.rejects(pi.call({ action: "setup" }, {
		cwd: c.work,
		answer: true,
		duringConfirm: () => writeFileSync(c.paths.project, encode({ ...SHARED_PROJECT, source: { type: "itsaplan", itsaplan: { ...PLAN_SOURCE.itsaplan, base_url: "https://other.example.com/api" } } })),
	}), /shared project settings changed while you were confirming/);
	assert.deepEqual(inits(fake), []);
});

// ---- status: the prompt line names the source and project

function workspace(source: Record<string, unknown>, tasks: Record<string, unknown>[] = []) {
	const dir = mkdtempSync(join(tmpdir(), "team-work-ws-"));
	mkdirSync(join(dir, ".ttt"));
	writeFileSync(join(dir, ".ttt", "config.toon"), encode({ source, teams: { mkt: { id: "not-the-project", name: "Marketing" } }, users: { alice: { id: "u-1", email: "alice@example.com", displayName: "Alice" } } }));
	writeFileSync(join(dir, ".ttt", "local.toon"), encode({ current_user: "alice", team: "mkt" }));
	writeFileSync(join(dir, ".ttt", "cycle.toon"), encode({ cycleId: "c", cycleName: "c", updatedAt: "2026-12-13", tasks }));
	return dir;
}

test("the status line names an itsaplan workspace and its project", async () => {
	const dir = workspace(PLAN_SOURCE, [{ id: "MKT-7", title: "t", status: "x", localStatus: "in-progress", priority: 0, labels: [] }]);
	const fired = await loadPi(fakeTtt([]).env).beforeAgentStart({ cwd: dir });
	assert.equal(fired.sections[SECTION], "ttt: itsaplan project acme.MKT · you: u-1 · in progress: 1 (MKT-7)");
});

test("the status line of a shared itsaplan project names the project from project.toon", async () => {
	const c = clone(SHARED_PROJECT);
	const fired = await loadPi(fakeTtt([]).env).beforeAgentStart({ cwd: c.work });
	assert.equal(fired.sections[SECTION], "ttt: itsaplan project acme.MKT · you: not set up (run ttt init) · in progress: none");
});

test("a recorded itsaplan decision reads as itsaplan, not an unknown source", async () => {
	const fake = fakeTtt([]);
	const repo = gitRepo();
	writeDecision(fake.env, repo.work, { state: "configured", source: "itsaplan", target: REF, at: "2026-12-13" });
	const fired = await loadPi(fake.env).beforeAgentStart({ cwd: repo.work });
	assert.equal(fired.sections[SECTION], "ttt: set up (itsaplan project acme.MKT, 2026-12-13) · no .ttt workspace in this folder");
});

// ---- claim: the todo seed keeps itsaplan as the ticket's source

const plansCaps = (workspaceSource = "itsaplan"): Rule => ({
	match: ["capabilities", "--toon"],
	stdout: capsToon({ ttt: "4.2.1", sources: SUPPORTED_SOURCES, workspace: { source: workspaceSource, capabilities: { claims: true, reviews: true, cancels: true } } }),
});

test("start keeps itsaplan as the ticket source when ttt names it on the ticket", async () => {
	const show = encode({
		ticket: { id: "MKT-7", title: "Write the launch post", status: "Todo", state: "open", labels: [], assignees: [], url: "https://plan.example.com/issue/7", ref: { provider: "itsaplan", project: REF, number: 7 }, description: "Draft it." },
		comments: [],
		handoffs: [],
	});
	const fake = fakeTtt([plansCaps("local"), { match: ["show"], stdout: show }, { match: ["claim"], stdout: "Claimed MKT-7\n" }]);
	const { details } = await loadPi(fake.env).call({ action: "start", ticket: "7" });
	assert.deepEqual(fake.work(), [["show", "7", "--remote", "--toon"], ["claim", "MKT-7"]]);
	assert.deepEqual((details.todoSeed as { metadata: unknown }).metadata, { ticket: "MKT-7", ticketSource: "itsaplan" });
});

test("start falls back to the workspace's itsaplan source when the ticket carries no ref", async () => {
	const fake = fakeTtt([plansCaps(), { match: ["show"], stdout: showToon({ id: "MKT-7" }) }, { match: ["claim"], stdout: "Claimed MKT-7\n" }]);
	const { details } = await loadPi(fake.env).call({ action: "start", ticket: "7" });
	assert.deepEqual((details.todoSeed as { metadata: unknown }).metadata, { ticket: "MKT-7", ticketSource: "itsaplan" });
});
