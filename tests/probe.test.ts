import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { encode } from "@toon-format/toon";
import { createTeamWork } from "../src/index.ts";
import { STATUS_KEY } from "../src/prompt.ts";
import { fakeTtt, gitRepo, loadPi, type Rule, routingRunner } from "./helpers.ts";

// ttt before 3.21 takes a write lease, loads .env, and prepares Linear OAuth
// for `config paths` and `init --help`; only `--version` is offline on every
// release. So support is read from the version, and nothing else runs first.

const version = (v: string): Rule => ({ match: ["--version"], stdout: `team-toon-tack v${v}\n` });

function legacyWorkspace() {
	const dir = realpathSync(mkdtempSync(join(tmpdir(), "team-work-probe-")));
	mkdirSync(join(dir, ".ttt"));
	writeFileSync(join(dir, ".ttt", "config.toon"), encode({ source: { type: "local" }, teams: { mp: { id: "MP", name: "MP" } } }));
	writeFileSync(join(dir, ".ttt", "local.toon"), encode({ current_user: "weihung", team: "mp" }));
	return dir;
}

test("on ttt 3.20 the status line never runs `config paths`, only `--version`, and reads .ttt", async () => {
	const dir = legacyWorkspace();
	const fake = fakeTtt([version("3.20.0"), { match: ["config", "paths"], stdout: "{}" }]);
	const pi = loadPi(fake.env);
	for (let turn = 0; turn < 3; turn++) assert.equal((await pi.beforeAgentStart({ cwd: dir })).status[STATUS_KEY], "ttt: local board MP · you: weihung · in progress: none");
	assert.deepEqual(
		fake.calls().map((c) => c.argv),
		[["--version"]],
	);
});

test("on ttt 3.21 the status line asks `--version` then `config paths`, once for three turns", async () => {
	const dir = legacyWorkspace();
	const ttt = join(dir, ".ttt");
	const paths = { project: join(ttt, "project.toon"), config: join(ttt, "config.toon"), local: join(ttt, "local.toon"), env: join(ttt, ".env"), cache: join(ttt, "cache.toon"), cycle: join(ttt, "cycle.toon") };
	const fake = fakeTtt([version("3.21.0"), { match: ["config", "paths", "--json"], stdout: JSON.stringify(paths) }]);
	const pi = loadPi(fake.env);
	for (let turn = 0; turn < 3; turn++) await pi.beforeAgentStart({ cwd: dir });
	assert.deepEqual(
		fake.calls().map((c) => c.argv),
		[["--version"], ["config", "paths", "--json"]],
	);
});

test("setup runs nothing but `--version` before the confirmation on ttt 3.20: no `init --help`, no `config paths`", async () => {
	const fake = fakeTtt([version("3.20.0"), { match: ["init"], stdout: "ok" }, { match: ["config"], stdout: "{}" }]);
	const pi = loadPi(fake.env, createTeamWork({ env: fake.env, runner: routingRunner }));
	const repo = gitRepo();
	await pi.call({ action: "setup", source: "local" }, { cwd: repo.work, answer: false });
	assert.equal(pi.confirms.length, 1);
	assert.deepEqual(
		fake.calls().map((c) => c.argv),
		[["--version"]],
	);
});

test("setup on ttt 3.21 asks `--version` and `config paths` before the confirmation, nothing else", async () => {
	const repo = gitRepo();
	const ttt = join(realpathSync(repo.work), ".ttt");
	const paths = { project: join(ttt, "project.toon"), config: join(ttt, "config.toon"), local: join(ttt, "local.toon"), env: join(ttt, ".env"), cache: join(ttt, "cache.toon"), cycle: join(ttt, "cycle.toon") };
	const fake = fakeTtt([version("3.21.0"), { match: ["config", "paths", "--json"], stdout: JSON.stringify(paths) }, { match: ["init"], stdout: "ok" }]);
	const pi = loadPi(fake.env, createTeamWork({ env: fake.env, runner: routingRunner }));
	await pi.call({ action: "setup", source: "local" }, { cwd: repo.work, answer: false });
	assert.deepEqual(
		fake.calls().map((c) => c.argv),
		[["--version"], ["config", "paths", "--json"]],
	);
	assert.match(pi.confirms[0]?.message ?? "", /--no-share-project/);
});

test("features follow the version: shareProject needs 3.21.0, createLabels 3.20.0", async () => {
	const repo = gitRepo();
	const fake = fakeTtt([version("3.20.0")]);
	const pi = loadPi(fake.env, createTeamWork({ env: fake.env, runner: routingRunner }));
	await assert.rejects(pi.call({ action: "setup", source: "local", shareProject: true }, { cwd: repo.work, answer: true }), /needs ttt ≥3\.21\.0/);
	const old = fakeTtt([version("3.19.0"), { match: ["gh", "label", "list"], stdout: "[]" }]);
	const oldPi = loadPi(old.env, createTeamWork({ env: old.env, runner: routingRunner }));
	repo.git(repo.work, "remote", "set-url", "origin", "git@github.com:acme/app.git");
	await assert.rejects(
		oldPi.call({ action: "setup", source: "github", createLabels: true, labels: { inProgress: { name: "a" }, inReview: { name: "b" } } }, { cwd: repo.work, answer: true }),
		/needs ttt ≥3\.20\.0/,
	);
});
