import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { encode } from "@toon-format/toon";
import { createTeamWork } from "../src/index.ts";
import { legacyPaths } from "../src/paths.ts";
import { type Runner, spawnRunner } from "../src/ttt.ts";
import { ago, FEATURES, git as runGit, main, userClaim } from "./claims-world.ts";
import { capsToon, loadPi } from "./helpers.ts";

const ticket = (n: number, fields: Record<string, unknown> = {}) => ({ id: `MP-${n}`, status: "Todo", title: `Page ${n}`, priority: 2, createdAt: ago(n), children: [], blockers: [], ...fields });
const ok = (stdout: string) => ({ code: 0, stdout, stderr: "" });
const down = { code: 1, stdout: "", stderr: "unavailable" };
const json = (command: string, data: unknown) => ok(JSON.stringify({ v: 1, command, ok: true, data }));

function board(options: { noSb?: boolean; old?: boolean; badGit?: boolean; truncated?: boolean; badList?: boolean; modules?: boolean; source?: string; config?: Record<string, unknown>; override?: boolean } = {}) {
	const root = mkdtempSync(join(tmpdir(), "next-")), cwd = join(root, "repo"), other = join(root, "other");
	const cli = join(root, "pi-straw-boss", "dist", "server", "cli.mjs");
	mkdirSync(join(root, "pi-straw-boss", "dist", "server"), { recursive: true });
	writeFileSync(join(root, "pi-straw-boss", "package.json"), JSON.stringify({ name: "pi-straw-boss" }));
	writeFileSync(cli, "");
	for (const dir of [cwd, other]) {
		mkdirSync(join(dir, ".ttt"), { recursive: true });
		const paths = legacyPaths(join(dir, ".ttt"));
		writeFileSync(paths.local, encode({ current_user: "me" }));
		writeFileSync(paths.config, encode({ users: { me: { email: "me@example.org" } } }));
	}
	if (options.modules) writeFileSync(join(cwd, ".gitmodules"), "");
	const shows: string[][] = [], owners: string[][] = [], git: string[][] = [], unexpected: string[][] = [];
	const lists = new Map<string, ReturnType<typeof ticket>[]>(), held = new Map<string, unknown>();
	let active = 0, peak = 0, overlap = false, reading = false;
	const hooks: { intercept?: (...args: Parameters<Runner>) => ReturnType<Runner> | undefined } = {};
	const runner: Runner = async (bin, args, run) => {
		const intercepted = hooks.intercept?.(bin, args, run);
		if (intercepted) return intercepted;
		if (bin === "git") {
			git.push(args);
			if (args.includes("config")) return ok(args.includes("-f") ? "submodule.app.path\napp\0submodule.app.url\nhttps://git.example.org/o/app.git\0" : "remote.origin.url\nhttps://git.example.org/o/repo.git\0");
			if (args.includes("ls-remote") && args.includes("--heads")) {
				overlap ||= active > 0;
				reading = true;
				await new Promise<void>(resolve => setImmediate(resolve));
				reading = false;
				const branch = args.includes("https://git.example.org/o/app.git") ? "fix/mp-90" : "ci/mp-12-page";
				return options.badGit ? down : ok(`${"a".repeat(40)}\trefs/heads/${branch}\n`);
			}
		} else if (args[0] === cli && args[1] === "owner") {
			owners.push(args.slice(1));
			overlap ||= reading;
			peak = Math.max(peak, ++active);
			await new Promise<void>(resolve => setImmediate(resolve));
			overlap ||= reading;
			active--;
			const row = held.get(args[2]!);
			return row === "down" ? down : ok(JSON.stringify(row ?? { owners: [] }));
		} else if (args[0] === "capabilities") return ok(capsToon({ ttt: "4.2.3", workspace: { source: options.source ?? "linear" }, features: options.old ? FEATURES : [...FEATURES, "list-fields"] }));
		else if (args[0] === "--version") return ok("4.2.3");
		else if (args[0] === "config" && args[1] === "paths") return ok(JSON.stringify(legacyPaths(join(run.cwd, ".ttt"))));
		else if (args[0] === "config" && args[1] === "show") return json("config show", { team: "mp", currentUser: "me", statusTransitions: { todo: ["Todo", "Ready"] }, ...options.config });
		else if (args[0] === "show") {
			shows.push(args);
			const tickets = lists.get(`${run.cwd}:${args[args.indexOf("--priority") + 1]}`) ?? [];
			return options.badList ? down : json("show", { remote: true, tickets, count: tickets.length, truncated: !!options.truncated });
		}
		unexpected.push(args);
		return down;
	};
	const env = { TTT_BIN: "ttt", HOME: root, ...(options.override ? { TOON_DIR: ".ttt" } : {}) };
	const pi = loadPi(env, createTeamWork({ env, runner }), options.noSb ? [] : [{ name: "pool", path: cli }]);
	return { pi, hooks, cwd, other, held, shows, owners, git, unexpected, peak: () => peak, overlap: () => overlap,
		list: (tickets: ReturnType<typeof ticket>[], priorities = "urgent,high", dir = cwd) => lists.set(`${dir}:${priorities}`, tickets),
		call: (limit = 10, repos?: string[]) => pi.call({ action: "next", limit, repos }, { cwd }),
	};
}

const offered = (text: string) => [...text.matchAll(/^(MP-\d+) (?:urgent|high|medium|low|none) /gm)].map(m => m[1]);

test("next sorts the whole tier across a 100-row page border before limiting, overlapping git with up to six owner reads", async () => {
	const w = board();
	w.list([...Array.from({ length: 100 }, (_, i) => ticket(i + 1)), ticket(101, { dueDate: "2026-12-04" }), ticket(102, { priority: 1 }), ticket(103, { dueDate: "2027-01-19" })]);
	const { text } = await w.call(5);
	assert.deepEqual(offered(text), ["MP-102", "MP-101", "MP-103", "MP-100", "MP-99"]);
	assert.match(text, /MP-101 high due 2026-12-04/);
	assert.match(text, /5 free of 103/);
	assert.deepEqual(w.shows, [["show", "--remote", "--any-cycle", "--user", "any", "--status", "Todo", "--priority", "urgent,high", "--json"]]);
	assert.equal(w.peak(), 5);
	assert.equal(w.owners.length, 5);
	assert.ok(w.overlap());
	assert.ok(w.owners.every(([, , here, json]) => here === "--here" && json === "--json"));
	assert.deepEqual(w.unexpected, []);
	assert.match(text, /Boxes: not asked/);
});

test("next accepts a timestamp deadline (Trello), missing optional fields and a priority tie on age", async () => {
	const w = board();
	w.list([ticket(1, { dueDate: "2027-02-01T00:00:00.000Z", children: undefined, blockers: undefined }), ticket(2, { createdAt: undefined }), ticket(3, { dueDate: "2027-02-01T00:00:00.000Z" })]);
	const { text } = await w.call(3);
	assert.deepEqual(offered(text), ["MP-3", "MP-1", "MP-2"]);
});

test("next leaves out a main's list, a claim, branches, open children and blockers; only counts other people's work", async () => {
	const w = board({ modules: true });
	w.list([ticket(1, { assignee: "ME@example.org" }), ticket(2, { assignees: ["me@example.org", "someone"] }),
		ticket(3, { children: [{ id: "X-1", statusType: "started" }] }), ticket(4, { blockers: ["X-2"] }),
		ticket(5, { children: [{ statusType: "completed" }, { statusType: "canceled" }] }), ticket(6), ticket(7),
		ticket(8, { priority: 1, assignee: "other" }), ticket(9, { priority: 1, assignee: "other" }), ticket(10, { status: "Not Todo" }), ticket(12), ticket(90)]);
	w.held.set("MP-6", { owners: [main({ relation: "next" })] });
	w.held.set("MP-7", { owners: [main({ kind: "pool", relation: "claimed" })] });
	w.held.set("MP-1", { owners: [userClaim()] });
	const { text } = await w.call();
	assert.deepEqual(offered(text), ["MP-5", "MP-2", "MP-1"]);
	for (const line of [/MP-3 .*sub-ticket/, /MP-4 .*X-2/, /MP-6 .*next/, /MP-7 .*claimed/, /MP-12 branch ci\/mp-12-page/, /MP-90 branch fix\/mp-90/, /assigned to others: other 2 urgent/]) assert.match(text, line);
	assert.doesNotMatch(text, /MP-(8|9|10)\b/);
	assert.equal(w.git.filter(a => a.includes("ls-remote")).length, 2);
	assert.deepEqual(w.unexpected, []);
});

test("next widens by priority only as needed, once across repos; an absent sb is explicit", async () => {
	const w = board({ noSb: true });
	w.list([ticket(1)]);
	w.list([ticket(2, { priority: 1 })], "urgent,high", w.other);
	w.list([ticket(3, { priority: 3 })], "medium");
	w.list([ticket(4, { priority: 0 }), ticket(5, { priority: 4 })], "low,none");
	const { text } = await w.call(5, [".", w.other, w.cwd]);
	assert.deepEqual(offered(text), ["MP-2", "MP-1", "MP-3", "MP-5", "MP-4"]);
	assert.match(text, /MP-2 .*other/);
	assert.match(text, /Holders not known: no sb here/);
	assert.doesNotMatch(text, /\d free/);
	assert.equal(w.shows.length, 6);
	assert.equal(w.git.filter(a => a.includes("ls-remote")).length, 2);
	assert.deepEqual(w.owners, []);
});

for (const [name, options, reason] of [["git", { badGit: true }, /git.*origin/i], ["ttt", { badList: true }, /ttt.*show/i], ["cut page", { truncated: true }, /ttt.*truncated/i]] as const) {
	test(`next never offers an unchecked ticket: ${name}`, async () => {
		const w = board(options);
		w.list([ticket(1)]);
		const { text } = await w.call(1);
		assert.deepEqual(offered(text), []);
		assert.match(text, reason);
		assert.equal(w.shows.length, 1);
		assert.doesNotMatch(text, /0 free of 0 Todo/, "a failed source is not an empty list");
	});
}

test("next refuses malformed ownership and dependency lists rather than assuming no other assignees or blockers", async () => {
	for (const invalid of [{ assignees: null }, { blockers: null }, { children: null }]) {
		const w = board();
		w.list([ticket(11, invalid)]);
		const { text } = await w.call(1);
		assert.match(text, /ttt show.*invalid/);
		assert.deepEqual(offered(text), []);
	}
});

test("six failed owner checks stop the search and name the tickets not checked", async () => {
	const w = board();
	w.list(Array.from({ length: 12 }, (_, i) => ticket(i + 1)));
	for (let n = 1; n <= 12; n++) w.held.set(`MP-${n}`, "down");
	const { text } = await w.call();
	assert.deepEqual(offered(text), []);
	assert.match(text, /sb owner failed/);
	assert.equal(w.shows.length, 1);
	assert.equal(w.owners.length, 6);
	assert.match(text, /not asked.*MP-6/i);
});

test("next distinguishes a failed and partial sb from an absent sb", async () => {
	const w = board();
	w.list([ticket(1), ticket(2), ticket(3)]);
	w.held.set("MP-2", "down");
	w.held.set("MP-3", { owners: [], partial: ["todos"] });
	const { text } = await w.call(1);
	assert.deepEqual(offered(text), ["MP-1"]);
	assert.match(text, /MP-2 .*sb/);
	assert.match(text, /MP-3 .*sb.*todos/);
});

test("Trello asks only for unassigned cards, never inferring membership from missing email", async () => {
	const w = board({ source: "trello" });
	w.list([ticket(1)]);
	assert.match((await w.call()).text, /Trello.*unassigned/i);
	assert.ok(w.shows.every(a => a[a.indexOf("--user") + 1] === "unassigned"));
});

test("two repos on one team: one row, any branch or holder wins; failed sources make the joint ticket unknown", async () => {
	for (const mode of ["branch", "owner", "git", "ttt", "free"]) {
		const w = board();
		for (const dir of [w.cwd, w.other]) w.list([ticket(5), ticket(4)], "urgent,high", dir);
		w.hooks.intercept = (bin, a, run) => {
			if (run.cwd !== w.other) return;
			if (a[0] === "show" && mode === "ttt") return Promise.resolve(down);
			if (bin === "git" && a.includes("ls-remote")) return Promise.resolve(mode === "git" ? down : ok(mode === "branch" ? `${"b".repeat(40)}\trefs/heads/feat/mp-5-x\n` : ""));
			if (mode === "owner" && a[2] === "MP-5") return Promise.resolve(ok(JSON.stringify({ owners: [main()] })));
		};
		const { text } = await w.call(2, [".", w.other]);
		assert.deepEqual(offered(text), mode === "free" ? ["MP-5", "MP-4"] : mode === "git" || mode === "ttt" ? [] : ["MP-4"], `${mode}: ${text}`);
		if (mode === "git" || mode === "ttt") assert.match(text, /not known/i);
	}
});

test("an omitted team cannot hide a shared Linear ticket; known different teams stay separate", async () => {
	const w = board({ config: { team: undefined } });
	for (const dir of [w.cwd, w.other]) w.list([ticket(5), ticket(4)], "urgent,high", dir);
	assert.deepEqual(offered((await w.call(2, [".", w.other])).text), ["MP-5", "MP-4"]);
	w.hooks.intercept = (_, a, run) => a[1] === "show" ? Promise.resolve(json("config show", { team: run.cwd, currentUser: "me" })) : undefined;
	assert.deepEqual(offered((await w.call(2, [".", w.other])).text), ["MP-5", "MP-5"]);
});

test("a failed git source does not send its assigned tickets to the other-people count", async () => {
	const w = board({ badGit: true });
	w.list([ticket(7, { assignee: "you" }), ticket(6)]);
	const { text } = await w.call(1);
	assert.doesNotMatch(text, /assigned to others/);
	assert.match(text, /MP-7.*not known/);
});

test("multi-user identities and transient config paths: never call an unread assignee somebody else", async () => {
	const w = board({ config: { currentUser: ["me", "two"] } });
	writeFileSync(join(w.cwd, ".ttt/config.toon"), encode({ users: { me: { email: "me@example.org" }, two: { email: "two@example.org" } } }));
	w.list([ticket(1, { assignee: "two@example.org" }), ticket(2, { assignee: "me@example.org" })]);
	w.hooks.intercept = (_, a) => a[1] === "paths" ? Promise.resolve(down) : undefined;
	const first = await w.call();
	assert.match(first.text, /current user not known/i);
	assert.doesNotMatch(first.text, /assigned to others/);
	w.hooks.intercept = undefined;
	assert.deepEqual(offered((await w.call()).text), ["MP-2", "MP-1"]);
	const none = board({ config: { currentUser: [] } });
	none.list([ticket(1, { assignee: "unknown" })]);
	assert.match((await none.call()).text, /current user not known/i);
});

test("a local board outside git or with no configured remote is known, not a git failure", async () => {
	for (const inside of [false, true]) {
		const w = board({ source: "local" });
		if (inside) runGit(w.cwd, ["init", "-q"]);
		w.list([ticket(1)]);
		w.hooks.intercept = (bin, a, run) => bin === "git" ? spawnRunner(bin, a, { ...run, env: process.env }) : undefined;
		const { text } = await w.call(1);
		assert.deepEqual(offered(text), ["MP-1"]);
		assert.match(text, /Branches: no remote/);
	}
});

test("TN2-F001: check the session's origin even when the workspace above it has no remote", async () => {
	const w = board(), app = join(w.cwd, "app");
	mkdirSync(app);
	runGit(app, ["init", "-q"]);
	w.list([ticket(5)], "urgent,high", app);
	w.hooks.intercept = (bin, a) => {
		if (bin !== "git") return;
		if (a.includes("config") && !a[1]!.endsWith("/app")) return Promise.resolve({ ...down, stderr: "" });
		if (a.includes("ls-remote")) return Promise.resolve(ok(`${"b".repeat(40)}\trefs/heads/feat/mp-5-page\n`));
	};
	const { text } = await w.pi.call({ action: "next" }, { cwd: app });
	assert.deepEqual(offered(text), []);
	assert.match(text, /MP-5 branch feat\/mp-5-page/);
	assert.doesNotMatch(text, /Branches: no remote/);
});

test("TN2-F002: one source id across team names and a branch in another Linear team", async () => {
	for (const shared of [true, false]) {
		const w = board();
		const issue = ticket(5, { sourceId: "uuid-5" });
		w.list([issue]);
		w.list([shared ? issue : ticket(6)], "urgent,high", w.other);
		w.hooks.intercept = (bin, a, run) => {
			if (run.cwd !== w.other) return;
			if (a[1] === "show") return Promise.resolve(json("config show", { team: "renamed", currentUser: "me" }));
			if (bin === "git" && a.includes("ls-remote")) return Promise.resolve(ok(`${"b".repeat(40)}\trefs/heads/feat/mp-5-page\n`));
		};
		const { text } = await w.call(2, [".", w.other]);
		assert.deepEqual(offered(text), shared ? [] : ["MP-6"]);
		assert.equal(text.match(/^MP-5 .*branch feat\/mp-5-page/gm)?.length, 1);
		assert.match(text, shared ? /0 free of 1/ : /1 free of 2/);
	}
});

test("TN2-F003: the last holder check ends a tier exactly, leaving lower priorities unread", async () => {
	const w = board();
	const held = Array.from({ length: 60 }, (_, i) => ticket(i + 20));
	w.list(held);
	for (const t of held) w.held.set(t.id, { owners: [main()] });
	w.list([ticket(99, { priority: 3 })], "medium");
	const { text } = await w.call();
	assert.equal(w.owners.length, 60);
	assert.equal(w.shows.length, 1);
	assert.match(text, /0 free \(incomplete\)/);
	assert.match(text, /Not searched: medium, low, none \(holder checks used up\)/);
});

test("TN2-F004 s3: an unread configuration blocks the other repository of the same tracker", async () => {
	const w = board();
	w.list([ticket(1)]);
	w.hooks.intercept = (_, a, run) => a[1] === "show" && run.cwd === w.other ? Promise.resolve(down) : undefined;
	const { text } = await w.call(1, [".", w.other]);
	assert.deepEqual(offered(text), []);
	assert.deepEqual(w.shows, []);
	assert.match(text, /other: ttt config.*not known/);
});

test("TN2-F004 s4: an unknown second account does not make its ticket someone else's", async () => {
	const w = board({ config: { currentUser: ["me", "gone"] } });
	w.list([ticket(1, { assignee: "gone@example.org" })]);
	const { text } = await w.call(1);
	assert.deepEqual(offered(text), []);
	assert.match(text, /MP-1 current user not known/);
	assert.doesNotMatch(text, /assigned to others/);
});

test("TN2-F004 s5: upstream is the only remote and has the ticket's branch", async () => {
	const w = board();
	w.list([ticket(12)]);
	w.hooks.intercept = (bin, a) => bin === "git" && a.includes("config") ? Promise.resolve(ok("remote.upstream.url\nhttps://git.example.org/o/app.git\0")) : undefined;
	const { text } = await w.call(1);
	assert.deepEqual(offered(text), []);
	assert.match(text, /MP-12 branch ci\/mp-12-page/);
	assert.ok(w.git.some(a => a.includes("ls-remote") && a.includes("upstream")));
});

test("TN2-F004 s6: a failed git config is not the absence of remotes", async () => {
	const w = board();
	w.list([ticket(1)]);
	w.hooks.intercept = (bin, a) => bin === "git" && a.includes("config") ? Promise.resolve({ ...down, code: 128, stderr: "fatal: bad config" }) : undefined;
	const { text } = await w.call(1);
	assert.deepEqual(offered(text), []);
	assert.match(text, /git could not list remotes.*not known/);
	assert.doesNotMatch(text, /Branches: no remote/);
});

test("TN2-F005: name the healthy repository skipped because its tracker's other config failed", async () => {
	const w = board();
	w.hooks.intercept = (_, a, run) => a[1] === "show" && run.cwd === w.other ? Promise.resolve(down) : undefined;
	const { text } = await w.call(1, [".", w.other]);
	assert.match(text, /^repo: .*not searched.*linear.*config.*not known/m);
});

test("the ancestor workspace's branch still counts from a nested git checkout", async () => {
	const w = board();
	const app = join(w.cwd, "apps/app");
	mkdirSync(app, { recursive: true });
	for (const dir of [w.cwd, app]) runGit(dir, ["init", "-q"]);
	w.hooks.intercept = (bin, a) => {
		if (a[0] === "show") return Promise.resolve(json("show", { tickets: [ticket(12)], count: 1, remote: true, truncated: false }));
		if (bin === "git" && a.includes("ls-remote") && a[1] !== w.cwd) return Promise.resolve(ok(""));
	};
	const { text } = await w.pi.call({ action: "next" }, { cwd: app });
	assert.match(text, /MP-12 branch/);
	assert.deepEqual(offered(text), []);
});

test("a held parent is context, not a veto; forge-generated numeric branch parts hold the issue", async () => {
	const w = board();
	w.list([ticket(13, { parentIssueId: "MP-12" })]);
	w.held.set("MP-12", { owners: [main()] });
	assert.match((await w.call(1)).text, /MP-13 high .*part of MP-12.*other main.*ci\/mp-12-page/);
	for (const source of ["github", "gitlab", "linear"]) {
		const f = board({ source });
		f.hooks.intercept = (bin, a) => bin === "git" && a.includes("ls-remote") ? Promise.resolve(ok(`${"b".repeat(40)}\trefs/heads/dev/42-fix-dice\n`)) : undefined;
		f.list([ticket(42), ticket(2)]);
		assert.deepEqual(offered((await f.call()).text), source === "linear" ? ["MP-42", "MP-2"] : ["MP-2"]);
	}
});

test("repos expand home, report bad folders and clear a sibling's workspace override", async () => {
	const w = board({ override: true });
	w.list([ticket(1)], "urgent,high", w.other);
	const overrides: unknown[] = [];
	w.hooks.intercept = (_, a, run) => { if (a[0] === "show" && run.cwd === w.other) overrides.push(run.env.TOON_DIR); return undefined; };
	assert.deepEqual(offered((await w.call(1, ["~/other"])).text), ["MP-1"]);
	assert.deepEqual(overrides, [undefined]);
	await assert.rejects(w.call(1, ["~/missing"]), /folder.*missing/i);
});

test("primary status is case insensitive; name skipped teams and statuses", async () => {
	const w = board({ config: { teams: ["mp", "web"], statusTransitions: { todo: ["queued", "Ready"] } } });
	w.list([ticket(7, { status: "Queued" }), ticket(8, { status: "Not Queued" })]);
	const { text } = await w.call(1);
	assert.deepEqual(offered(text), ["MP-7"]);
	assert.match(text, /1 free of 1 queued/);
	assert.match(text, /not read: web/);
	assert.match(text, /not read: Ready/);
});

test("limited owner lookups: one failure can widen, six-at-a-time and sixty in total", async () => {
	const w = board();
	w.list([ticket(1)]); w.held.set("MP-1", "down");
	w.list([ticket(2, { priority: 3 })], "medium");
	assert.deepEqual(offered((await w.call(1)).text), ["MP-2"]);
	const many = board();
	many.list(Array.from({ length: 150 }, (_, i) => ticket(i + 1)));
	for (let n = 1; n <= 150; ++n) many.held.set(`MP-${n}`, { owners: [main()] });
	const { text } = await many.call(10);
	assert.equal(many.owners.length, 60);
	assert.equal(many.peak(), 6);
	assert.match(text, /not asked.*MP-90/i);
	assert.match(text, /50 more left out/);
	const smallest = board();
	smallest.list(Array.from({ length: 150 }, (_, i) => ticket(i + 1)));
	assert.deepEqual(offered((await smallest.call(1)).text), ["MP-150"]);
	assert.equal(smallest.owners.length, 1);
});

test("limit one: show the five branches ahead of it without spending holder slots on known branches", async () => {
	const w = board();
	w.list(Array.from({ length: 6 }, (_, i) => ticket(i + 1)));
	const refs = [2, 3, 4, 5, 6].map(n => `${"a".repeat(40)}\trefs/heads/feature/mp-${n}\n`).join("");
	w.hooks.intercept = (bin, a) => bin === "git" && a.includes("ls-remote") ? Promise.resolve(ok(refs)) : undefined;
	const { text } = await w.call(1);
	assert.deepEqual(offered(text), ["MP-1"]);
	assert.equal(text.match(/MP-[2-6] branch feature\/mp-/g)?.length, 5);
	assert.deepEqual(w.owners.map(a => a[1]), ["MP-6", "MP-1"]);
});

test("one 10 s deadline covers the whole next call, including a stalled owner; caller cancellation propagates", async t => {
	const w = board();
	w.list([ticket(1), ticket(2)]);
	const timeout = AbortSignal.timeout;
	t.mock.method(AbortSignal, "timeout", (ms: number) => timeout(ms === 10_000 ? 25 : ms));
	w.hooks.intercept = (_, a, run) => a[1] === "owner" ? new Promise((resolve, reject) => {
		const guard = setTimeout(() => resolve(ok('{"owners":[]}')), 150);
		run.signal?.addEventListener("abort", () => { clearTimeout(guard); reject(new DOMException("aborted", "AbortError")); }, { once: true });
	}) : undefined;
	const { text } = await w.call(1);
	assert.deepEqual(offered(text), []);
	assert.match(text, /10 s/);
	assert.match(text, /not asked.*MP-1/i);
	w.hooks.intercept = (_, a) => a[0] === "show" ? Promise.reject(new DOMException("cancel", "AbortError")) : undefined;
	await assert.rejects(w.call(1), { name: "AbortError" });
});

test("missing dependency lists are declared, and an unknown local wait cannot be free", async () => {
	for (const source of ["local", "github"]) {
		const w = board({ source });
		w.list([ticket(1, { blockers: undefined }), ticket(2, { children: undefined })]);
		const { text } = await w.call();
		assert.match(text, /Blockers not known: repo/);
		assert.match(text, /Children not known: repo/);
		if (source === "local") assert.deepEqual(offered(text), []);
	}
});

test("reject a wrong count, non-remote list, bad id or date; ignore other tiers", async () => {
	for (const patch of [{ count: 7 }, { remote: false }, { tickets: [ticket(1, { id: "--json" })] }, { tickets: [ticket(1, { dueDate: "later" })] }]) {
		const w = board();
		w.hooks.intercept = (_, a) => a[0] === "show" ? Promise.resolve(json("show", { remote: true, count: 1, tickets: [ticket(1)], truncated: false, ...patch })) : undefined;
		const { text } = await w.call(1);
		assert.deepEqual(offered(text), []); assert.match(text, /ttt show/);
	}
	const w = board();
	w.list([ticket(5, { priority: 3 }), ticket(7, { assignee: "other" })]);
	const { text } = await w.call(1);
	assert.deepEqual(offered(text), []); assert.match(text, /assigned to others: 1 high/);
});

test("unreadable submodule, protocol and malformed advertisements; an empty .gitmodules is allowed", async () => {
	for (const mode of ["empty", "broken", "module", "garbage", "protocol"]) {
		const w = board({ modules: true });
		w.list([ticket(1)]);
		let protocol: string | undefined;
		w.hooks.intercept = (bin, a, run) => {
			if (bin !== "git") return;
			if (a.includes("-f") && ["broken", "empty"].includes(mode)) return Promise.resolve({ ...down, code: mode === "empty" ? 1 : 128, stderr: "" });
			if (a.includes("https://git.example.org/o/app.git")) {
				protocol = run.env.GIT_PROTOCOL_FROM_USER;
				if (mode === "module") return Promise.resolve(down);
				if (mode === "garbage") return Promise.resolve(ok("invalid"));
			}
		};
		const { text } = await w.call(1);
		if (mode === "protocol") assert.equal(protocol, "0");
		assert.deepEqual(offered(text), ["empty", "protocol"].includes(mode) ? ["MP-1"] : []);
	}
});

test("malformed git config output is not an empty workspace or a missing remote", async () => {
	for (const modules of [false, true]) {
		const w = board({ modules });
		w.list([ticket(1)]);
		w.hooks.intercept = (bin, a) => bin === "git" && a.includes("config") && a.includes("-f") === modules ? Promise.resolve(ok("corrupt config\0")) : undefined;
		const { text } = await w.call(1);
		assert.deepEqual(offered(text), []);
		assert.match(text, /git.*not known/);
	}
});

test("checkout mismatch refuses before asking for branches", async () => {
	const w = board();
	runGit(w.cwd, ["init", "-q"]);
	runGit(w.cwd, ["config", "core.worktree", w.other]);
	await assert.rejects(w.call(), /different checkout/);
});

test("default ten, expired closeout, near exclusions and unknown totals do not depend on limit", async () => {
	const w = board();
	w.list(Array.from({ length: 15 }, (_, i) => ticket(i + 1)));
	w.held.set("MP-15", { owners: [main({ kind: "closeout", since: ago(5) })] });
	const defaults = await w.pi.call({ action: "next" }, { cwd: w.cwd });
	assert.equal(offered(defaults.text).length, 10);
	assert.equal(offered(defaults.text)[0], "MP-15");
	const few = board();
	few.list(Array.from({ length: 6 }, (_, i) => ticket(i + 1)));
	for (let i = 2; i <= 6; i++) few.held.set(`MP-${i}`, "down");
	const { text } = await few.call(1);
	for (let i = 2; i <= 6; i++) assert.match(text, new RegExp(`MP-${i} .*sb`));
	assert.deepEqual(offered(text), ["MP-1"]);
	const many = board();
	many.list(Array.from({ length: 13 }, (_, i) => ticket(i + 20)));
	for (let i = 21; i <= 32; i++) many.held.set(`MP-${i}`, { owners: [], partial: ["todos"] });
	assert.match((await many.call(1)).text, /2 more unknown/);
});

test("next also pins the upgrade when ttt lacks the capabilities command", async () => {
	const w = board();
	w.hooks.intercept = (_, a) => a[0] === "capabilities" ? Promise.resolve(down) : undefined;
	await assert.rejects(w.call(), /list-fields.*team-toon-tack@\^4\.3\.0/);
});

test("next refuses ttt without list-fields before listing or asking git or sb", async () => {
	const config = { old: true }, w = board(config);
	await assert.rejects(w.call(), /list-fields.*npm i -g team-toon-tack@\^4\.3\.0/);
	assert.deepEqual([...w.shows, ...w.owners, ...w.git], []);
	config.old = false;
	w.list([ticket(2)]);
	assert.deepEqual(offered((await w.call()).text), ["MP-2"]);
});

/** A board whose folders are It's a Plan workspaces; `plans` gives each folder's API root and project. */
function planBoard(plans: [string, string][], users: Record<string, unknown> = { me: { id: "u-1", email: "me@example.org" } }) {
	const b = board({ source: "itsaplan" });
	b.hooks.intercept = (_bin, args) => args[0] === "capabilities" ? Promise.resolve(ok(capsToon({ ttt: "4.4.0", sources: ["linear", "itsaplan"], workspace: { source: "itsaplan" }, features: [...FEATURES, "list-fields"] }))) : undefined;
	for (const [i, [base_url, project]] of plans.entries()) {
		writeFileSync(legacyPaths(join([b.cwd, b.other][i]!, ".ttt")).config, encode({ source: { type: "itsaplan", itsaplan: { base_url, project } }, users }));
	}
	const ids = async () => ((await b.call(10, [b.cwd, b.other])).details.tickets as { id: string; repo: string }[]).map((t) => [t.id, t.repo]);
	return { ...b, ids };
}
const PLAN = "https://plan.example.org/api";

test("next leaves another member's itsaplan ticket, though a name of the current user equals that member's email", async () => {
	const b = planBoard([[PLAN, "acme.MP"]], { me: { id: "u-1", email: "me@example.org", displayName: "bob@example.org" } });
	b.list([ticket(1, { assignees: ["bob@example.org"] }), ticket(2, { assignees: ["me@example.org"] })]);
	const { details } = await b.call();
	assert.deepEqual((details.tickets as { id: string }[]).map((t) => t.id), ["MP-2"]);
});

test("next keeps itsaplan tickets of two instances apart, and one ticket seen from two folders once", async () => {
	const two = planBoard([[PLAN, "acme.MP"], ["https://plan.other.org/api", "acme.MP"]]);
	for (const dir of [two.cwd, two.other]) two.list([ticket(1, { sourceId: "101" })], "urgent,high", dir);
	assert.deepEqual((await two.ids()).sort(), [["MP-1", two.cwd], ["MP-1", two.other]].sort());

	const same = planBoard([[PLAN, "acme.MP"], [PLAN, "acme.MP"]]);
	for (const dir of [same.cwd, same.other]) same.list([ticket(1, { sourceId: "101" })], "urgent,high", dir);
	assert.equal((await same.ids()).length, 1);
});

test("next keeps itsaplan folders of one checkout apart while their settings are not known", async () => {
	const b = planBoard([[PLAN, "acme.MP"], ["https://plan.other.org/api", "acme.MP"]]);
	runGit(join(b.cwd, ".."), ["init", "-q"]);
	const inner = b.hooks.intercept!;
	b.hooks.intercept = (bin, args, run) => {
		if (args[0] === "config" && args[1] === "paths") return Promise.resolve(down);
		return inner(bin, args, run);
	};
	for (const dir of [b.cwd, b.other]) b.list([ticket(1, { sourceId: "101" })], "urgent,high", dir);
	assert.deepEqual((await b.ids()).sort(), [["MP-1", b.cwd], ["MP-1", b.other]].sort());
});

test("a branch for one itsaplan ticket does not hide the same id of another project", async () => {
	for (const other of [["https://plan.other.org/api", "acme.MP"], [PLAN, "globex.MP"]] as [string, string][]) {
		const b = planBoard([[PLAN, "acme.MP"], other]);
		const inner = b.hooks.intercept!;
		b.hooks.intercept = (bin, args, run) => bin === "git" && args.includes("ls-remote") && args.includes(b.other) ? Promise.resolve(ok("")) : inner(bin, args, run);
		// Only the first folder's repository has a branch ci/mp-12-page.
		b.list([ticket(12, { sourceId: "101" })], "urgent,high", b.cwd);
		b.list([ticket(12, { sourceId: "202" })], "urgent,high", b.other);
		assert.deepEqual(await b.ids(), [["MP-12", b.other]]);
	}
});
