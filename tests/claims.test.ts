import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { realClock } from "../src/around.ts";
import { ago, clones, type FakeTicket, fork, git, givenBack, main, project, userClaim, world, type WorldOptions } from "./claims-world.ts";

const progress = (id: string, over: Partial<FakeTicket> = {}): FakeTicket => ({ id, status: "In Progress", title: `Page ${id}`, ...over });
const review = (id: string, over: Partial<FakeTicket> = {}): FakeTicket => ({ id, status: "In Review", title: `Page ${id}`, ...over });
type Listed = { ticket: string; group: string };
async function look(options: WorldOptions) {
	const w = world(options);
	const { text, details } = await w.call({ action: "claims" });
	assert.deepEqual(w.writes(), [], "claims changes no ticket");
	return { ...w, text, details, ids: (details.listed as Listed[]).map((x) => x.ticket), row: (id: string) => text.split("\n").find((l) => l.startsWith(`- ${id} `)) ?? "" };
}

test("In Progress: no owner is listed; an owner with a commit of the last three days is not", async () => {
	const repo = project();
	repo.branch("feat/MP-1-page", 23);
	repo.branch("feat/mp-2-page", 1);
	const { ids, row, text } = await look({ git: repo, tickets: [progress("MP-1"), progress("MP-2")], sb: { owners: { "MP-1": { owners: [userClaim()] }, "MP-2": { owners: [main(), userClaim()] } } } });
	assert.deepEqual(ids, ["MP-1"], "the user's own claim at the source is no owner");
	assert.match(row("MP-1"), /«Page MP-1» no owner · last commit 23 d ago on feat\/MP-1-page/);
	assert.match(text, /In Progress, 1 of 2/);
});

test("In Progress: an owner whose newest commit is over three days old is listed with its owner", async () => {
	const repo = project();
	repo.branch("feat/MP-1-page", 6);
	const { ids, row } = await look({ git: repo, tickets: [progress("MP-1")], sb: { owners: { "MP-1": { owners: [main({ since: ago(7) })] } } } });
	assert.deepEqual(ids, ["MP-1"]);
	assert.match(row("MP-1"), /«other main» has it \(doing\) · last commit 6 d ago/);
});

test("a commit that is not pushed counts, and MP-1 is not MP-12", async () => {
	const repo = project();
	repo.branch("feat/MP-1-page", 9);
	repo.branch("fix/mp-1-again", 1, "local");
	repo.branch("feat/MP-12-other", 0);
	repo.branch("feat/MP-3-old", 9);
	repo.branch("feat/MP-33-new", 0);
	const owned = { owners: [main({ since: ago(20) })] };
	const { ids } = await look({ git: repo, tickets: [progress("MP-1"), progress("MP-3")], sb: { owners: { "MP-1": owned, "MP-3": owned } } });
	assert.deepEqual(ids, ["MP-3"]);
});

test("without a branch the last comment tells the age, and one taken up today has its three days", async () => {
	const { ids, row, text } = await look({
		tickets: [progress("MP-1", { notes: [30, 13] }), progress("MP-2", { notes: [1] }), progress("MP-3", { notes: [40] }), progress("MP-4")],
		sb: { owners: { "MP-1": { owners: [main({ since: ago(20) })] }, "MP-2": { owners: [main({ since: ago(20) })] }, "MP-3": { owners: [main({ since: ago(0.1) })] }, "MP-4": { owners: [main()] } } },
	});
	assert.deepEqual(ids, ["MP-1"]);
	assert.match(row("MP-1"), /no branch, last comment 13 d ago/);
	assert.match(text, /MP-4: neither a branch nor a comment tells when it was last worked on/);
});

test("a dead main, a closed one, a reply that is owed and an open pool item are no owners", async () => {
	const none = [main({ state: "dead" }), { kind: "closeout", relation: "doing", match: "ticket", state: "closed", evidence: [{ source: "closeout" }] }, main({ relation: "owes" }), main({ relation: "done" }), { kind: "pool", relation: "open", match: "ticket", item: "p_givenback22", evidence: [] }];
	const { ids, row } = await look({ tickets: [progress("MP-1")], sb: { owners: { "MP-1": { owners: none } }, items: [givenBack("MP-1", 2)] } });
	assert.deepEqual(ids, ["MP-1"]);
	assert.match(row("MP-1"), /no owner · in the pool, back 2 d ago: given back by sb: no answer and no change for a day after it asked/);
});

test("In Review: listed after a week without a car, an owner or a touch of its merge request", async () => {
	const repo = project();
	for (const [id, days] of [["MP-1", 16], ["MP-2", 16], ["MP-3", 16], ["MP-4", 16], ["MP-5", 2]] as const) repo.branch(`feat/${id}`, days);
	git(repo.work, ["config", "remote.origin.pushurl", repo.origin]);
	const url = (days: number) => [{ number: 7, updatedAt: ago(days) }];
	const w = await look({
		git: repo, tickets: ["MP-1", "MP-2", "MP-3", "MP-4", "MP-5"].map((id) => review(id)),
		sb: { owners: { "MP-2": { owners: [{ kind: "car", relation: "riding", match: "ticket", train: "1224a", evidence: [] }] }, "MP-3": { owners: [main({ relation: "next" })] } } },
		requests: { "feat/MP-1": url(15), "feat/MP-4": url(1) },
	});
	// The bare origin is a folder, so no host tells whose requests to ask for: MP-4 is listed with that said.
	assert.deepEqual(w.ids, ["MP-1", "MP-4"]);
	assert.match(w.row("MP-1"), /no owner, no car · last commit 16 d ago on feat\/MP-1 · merge request not read/);
});

test("In Review on GitHub: the open request's last touch counts", async () => {
	const repo = project();
	repo.branch("feat/MP-1", 16);
	repo.branch("feat/MP-4", 16);
	repo.branch("feat/MP-6", 16);
	const hosted = "https://github.com/acme/web.git";
	git(repo.work, ["config", `url.${repo.origin}.insteadOf`, hosted]);
	git(repo.work, ["remote", "set-url", "origin", hosted]);
	const w = await look({ git: repo, tickets: [review("MP-1"), review("MP-4"), review("MP-6")], requests: { "feat/MP-1": [{ number: 7, updatedAt: ago(15) }], "feat/MP-4": [{ number: 8, updatedAt: ago(1) }], "feat/MP-6": [] } });
	assert.deepEqual(w.ids, ["MP-1", "MP-6"]);
	assert.match(w.row("MP-1"), /request 7 open, last touched 15 d ago/);
	assert.match(w.row("MP-6"), /no open request/);
	assert.ok(w.calls.filter(([a]) => a === "gh").every((argv) => argv[1] === "pr" && argv[2] === "list"), "requests are only listed");
});

test("closed: only a ticket whose own checklist has open boxes, parents read first; code is no checklist", async () => {
	const { ids, row } = await look({ tickets: [
		{ id: "MP-1", status: "Done", description: "- [x] a\n- [ ] b\n* [ ] c" }, { id: "MP-2", status: "Done", description: "- [x] a", parent: "MP-1" },
		{ id: "MP-3", status: "Done", description: "```\n- [ ] sample\n```" }, { id: "MP-4", status: "Canceled", description: "- [ ] a" },
	] });
	assert.deepEqual(ids, ["MP-1"]);
	assert.match(row("MP-1"), /2 of 3 boxes open/);
});

test("the tickets are this user's own, across cycles; closed ones of the current cycle", async () => {
	const { calls } = await look({ tickets: [progress("MP-1")] });
	const lists = calls.filter((c) => c[0] === "show" && c.includes("--json"));
	assert.ok(lists.length === 3 && lists.every((c) => c[c.indexOf("--user") + 1] === "me" && c.includes("--remote")));
	assert.deepEqual(lists.map((c) => c.includes("--any-cycle")), [true, true, false]);
});

test("without a current user nobody's tickets are listed as his", async () => {
	for (const currentUser of [undefined, "", []]) {
		const w = world({ tickets: [progress("MP-1")], config: { currentUser } });
		await assert.rejects(w.call({ action: "claims" }), /current_user/);
		assert.ok(!w.calls.some((c) => c[0] === "show"));
	}
});

test("a ticket another device holds is not counted as his: named apart while it is fresh, listed as theirs once it is old", async () => {
	const repo = project();
	repo.branch("feat/MP-1", 1);
	repo.branch("feat/MP-2", 9);
	const peers = { owners: [], peers: [{ device: "box-2", hit: true, name: "Main two", relation: "doing" }] };
	const { ids, row, text, details } = await look({ git: repo, tickets: [progress("MP-1"), progress("MP-2")], sb: { owners: { "MP-1": peers, "MP-2": peers } } });
	assert.deepEqual(ids, ["MP-2"]);
	assert.match(row("MP-2"), /held on box-2/);
	assert.match(text, /Held on another device, which nobody here confirmed as yours: MP-1 \(box-2\)/);
	assert.deepEqual(details.elsewhere, [{ ticket: "MP-1", device: "box-2" }]);
	assert.doesNotMatch(text, /Main two/);
});

test("a device that has not answered yet is asked once more; one that never does is named once for all tickets", async () => {
	const pending = { owners: [], unknown: [{ device: "box-2", why: "pending" }] }, silent = { owners: [], unknown: [{ device: "box-2", why: "no answer" }] };
	const { text, ids, slept } = await look({
		tickets: [progress("MP-1"), progress("MP-2"), progress("MP-3")],
		sb: { owners: { "MP-1": pending, "MP-2": pending, "MP-3": silent }, later: { "MP-1": { owners: [], peers: [{ device: "box-2", hit: true, relation: "doing" }] }, "MP-2": silent } },
	});
	assert.equal(slept.length, 1);
	assert.deepEqual(ids, [], "silence is not nobody, and nothing tells how old they are");
	assert.match(text, /no owner here, box-2 did not say \(no answer\): MP-2, MP-3$/m);
});

const FREE = /start it when you begin/, ASK = /Ask there before you start it/;

test("C3-F001: silence is never nobody: a silent device is named in the row, age decides, and nothing invites to start it", async () => {
	const repo = project();
	repo.branch("feat/MP-1", 0.05);
	repo.branch("feat/MP-2", 9);
	repo.branch("feat/MP-3", 9);
	const silent = (why: string) => ({ owners: [], unknown: [{ device: "box-2", why }] });
	const { ids, row, text } = await look({ git: repo, tickets: [progress("MP-1"), progress("MP-2"), review("MP-3")], sb: { owners: { "MP-1": silent("rate limited"), "MP-2": silent("no answer"), "MP-3": silent("not asked") } } });
	assert.deepEqual(ids, ["MP-2", "MP-3"], "MP-1 had a commit an hour ago: the box may well be at it");
	assert.match(row("MP-2"), /no owner here, box-2 did not say \(no answer\) · last commit 9 d ago/);
	assert.match(row("MP-3"), /no owner, no car here, box-2 was not asked · last commit 9 d ago/);
	assert.match(text, /no owner here, box-2 did not say \(rate limited\): MP-1$/m);
	assert.doesNotMatch(text, FREE);
	assert.match(text, ASK);
	const both = await look({ git: repo, tickets: [progress("MP-1"), progress("MP-2")], sb: { owners: { "MP-2": silent("no answer") } } });
	assert.match(both.text, FREE, "MP-1 is known to have nobody");
	assert.match(both.text, ASK);
	const without = await look({ git: repo, tickets: [progress("MP-2")], sb: "none" });
	assert.doesNotMatch(without.text, FREE);
	assert.match(without.text, ASK);
});

/** The most asks the box got within any minute. */
const busiest = (sent: { at: number }[]) => Math.max(0, ...sent.map((s) => sent.filter((x) => x.at >= s.at && x.at - s.at < 60_000).length));
const many = (n: number) => Array.from({ length: n }, (_, i) => progress(`MP-${i + 1}`, { notes: [1] }));

test("C3-F001: a list is asked in batches whose answers are read while sb still has them, half of a device's minute at most", async () => {
	for (const limit of [6, 12]) {
		const { ids, text, details, sent } = await look({ tickets: many(20), sb: { box: { limit, holds: ["MP-20"], callMs: 560 } } });
		assert.equal(ids.length, 19);
		assert.deepEqual(details.elsewhere, [{ ticket: "MP-20", device: "box-2" }]);
		assert.doesNotMatch(text, /did not say|not asked/);
		assert.equal(sent.length, 20, "each ticket cost the box one answer");
		assert.ok(busiest(sent) <= 6, `${busiest(sent)} in a minute`);
	}
});

test("C3-F001: claims stops asking after a fair time, the oldest claims first, and says how many it did not ask", async () => {
	const claimed = (days: number, id: string) => ({ v: 1, id: `p_claim${id.slice(3)}`, state: "claimed", holder: { kind: "user", user: "me" }, task: { subject: id, metadata: { ticket: id } }, history: [{ at: Date.parse(ago(days)), what: "claimed" }] });
	const tickets = many(40), { ids, text, took, sent, details } = await look({ tickets, sb: { box: { limit: 6 }, items: tickets.map((t, i) => claimed(i + 1, t.id)) } });
	const asked = sent.map((s) => s.id);
	assert.ok(took() <= 5 * 60_000, `${took() / 1000} s`);
	assert.ok(asked.length >= 18 && asked.length < 40);
	assert.deepEqual([...asked].sort(), tickets.slice(-asked.length).map((t) => t.id).sort(), "claimed longest ago");
	assert.deepEqual([...ids].sort(), [...asked].sort(), "what was not asked has only its age, and that is a day");
	assert.match(text, new RegExp(`${40 - asked.length} tickets were not put to the other devices`));
	assert.equal((details.notAsked as string[]).length, 40 - asked.length);
});

test("C3-F001: one that is worked on here costs the devices nothing, and a device that is off does not hold the list up", async () => {
	const here = await look({ tickets: many(9), sb: { box: { limit: 6 }, owners: Object.fromEntries(many(8).map((t) => [t.id, { owners: [main({ since: ago(1) })] }])) } });
	assert.deepEqual(here.sent.map((s) => s.id), ["MP-9"]);
	const off = await look({ tickets: many(30), sb: { box: { limit: 6, silent: true } } });
	assert.ok(off.took() < 60_000);
	assert.deepEqual(off.ids, []);
	assert.match(off.text, /24 tickets were not put to the other devices/);
});

test("R2-F008: the reasons are true: a device that is off is not called slow, one that was not asked not shut out for ever, and an sb without --here is named as that", async () => {
	const off = await look({ tickets: many(30), sb: { box: { limit: 6, silent: true } } });
	assert.match(off.text, /24 tickets were not put to the other devices, because none answered about the ones before them: MP-7, /);
	assert.doesNotMatch(off.text, /a few/);
	const slow = await look({ tickets: many(40), sb: { box: { limit: 6 } } });
	assert.match(slow.text, /tickets were not put to the other devices, because those answer a few tickets a minute and the oldest claims went first: MP-/);
	const none = { owners: [], unknown: [{ device: "box-2", why: "not asked" }] };
	const { text, row } = await look({ tickets: [progress("MP-1", { notes: [9] }), progress("MP-2", { notes: [1] })], sb: { owners: { "MP-1": none, "MP-2": none } } });
	assert.match(row("MP-1"), /no owner here, box-2 was not asked · /);
	assert.match(text, /^- no owner here, box-2 was not asked: MP-1, MP-2$/m);
	assert.match(text, /^- a device is not asked when the project is not shared with it, one side lacks dispatch trust, its sb is too old for it, or sb here cannot tell the ticket's project$/m);
	const old = await look({ tickets: many(40), sb: { old: true, box: { limit: 12 } } });
	assert.match(old.text, /owners not known for MP-[^:]*: sb gave no answer for this computer alone \(`owner --here`\), and the other devices were not asked, because those answer a few tickets a minute and the oldest claims went first; only age decided/);
	assert.doesNotMatch(old.text, /did not answer in full/);
	assert.match((await look({ tickets: [progress("MP-1")], sb: { down: true } })).text, /owners not known for MP-1: sb did not answer in full/);
});

test("R2-F001: a ticket whose owner call failed is known to nobody as free: the row and the notes say that sb did not answer", async () => {
	// The first call for MP-2 fails, or the second one, after its device was still answering.
	for (const failing of [1, 2]) {
		let calls = 0;
		const w = world({ tickets: [progress("MP-1", { notes: [9] }), progress("MP-2", { notes: [9] }), progress("MP-3", { notes: [1] })], sb: { box: { limit: 6, holds: ["MP-2", "MP-3"] } } });
		w.hooks.before = ([a, b, id, option]) => {
			const about = a === "sb" && b === "owner" && option !== "--here" ? id : undefined;
			w.state.down = (about === "MP-2" && ++calls === failing) || about === "MP-3";
		};
		const { text, details } = await w.call({ action: "claims" });
		assert.deepEqual(details.listed, [{ ticket: "MP-1", group: "progress" }, { ticket: "MP-2", group: "progress" }]);
		assert.match(text, /^- MP-1 «Page MP-1» no owner · /m);
		assert.match(text, /^- MP-2 «Page MP-2» no owner here, sb did not answer about the other devices · /m);
		assert.match(text, /^- sb did not answer about the other devices for MP-2, MP-3: somebody there may have them$/m);
		assert.match(text, ASK);
		assert.doesNotMatch(text, /were not put to/, "they were, and sb failed");
	}
});

test("R2-F003: an aborted claims ends at once, also while it waits for the next batch", async () => {
	const w = world({ tickets: many(20), sb: { box: { limit: 6 } } }), stop = new AbortController();
	w.hooks.sleeping = (ms) => { if (ms >= 60_000) stop.abort(); };
	await assert.rejects(w.call({ action: "claims" }, { signal: stop.signal }), { name: "AbortError" });
	assert.ok(w.took() < 60_000, `${w.took() / 1000} s`);
	for (const early of [true, false]) {
		const real = new AbortController(), began = Date.now();
		if (early) real.abort();
		else setTimeout(() => real.abort(), 20);
		await assert.rejects(realClock.sleep(3000, real.signal), { name: "AbortError" });
		assert.ok(Date.now() - began < 2000);
	}
});

test("C3-F001: with an sb that cannot leave the devices out, a ticket that was not asked has no known owner", async () => {
	const { ids, text, sent } = await look({ tickets: many(40), sb: { old: true, box: { limit: 12 } } });
	assert.ok(busiest(sent) <= 6);
	assert.equal(ids.length, sent.length);
	assert.match(text, /owners not known for MP-/);
});

test("without sb, or with one that does not answer, age alone decides and the text says so", async () => {
	for (const sb of ["none", { down: true }, { items: "down" as const, down: true }] as const) {
		const repo = project();
		repo.branch("feat/MP-1", 9);
		repo.branch("feat/MP-2", 1);
		const { ids, text } = await look({ git: repo, tickets: [progress("MP-1"), progress("MP-2"), progress("MP-3")], sb });
		assert.deepEqual(ids, ["MP-1"]);
		assert.match(text, /owners not known/i);
		assert.match(text, /MP-3/);
	}
});

test("a part of sb's answer that is missing does not make a ticket ownerless", async () => {
	const { ids, text } = await look({ tickets: [progress("MP-1", { notes: [1] })], sb: { owners: { "MP-1": { owners: [], partial: ["capacity"] } } } });
	assert.deepEqual(ids, []);
	assert.match(text, /owners not known for MP-1/i);
});

test("an older ttt gives less, not an error", async () => {
	const w = world({ tickets: [progress("MP-1")], features: ["show-toon", "handoff"] });
	const { text, details } = await w.call({ action: "claims" });
	assert.match(text, /needs ttt 3\.22/);
	assert.deepEqual(details.listed, []);
	assert.ok(w.calls.every((c) => ["capabilities", "--version", "config"].includes(c[0]!)));
});

test("a branch in a submodule counts; one that is not checked out here is read by name", async () => {
	const repo = project(), app = repo.make("app"), far = repo.make("far");
	app.branch("feat/MP-1", 1);
	far.branch("feat/MP-2", 1);
	git(repo.work, ["submodule", "add", "-q", app.origin, "apps/app"]);
	git(repo.work, ["submodule", "add", "-q", far.origin, "apps/far"]);
	git(repo.work, ["submodule", "deinit", "-q", "-f", "apps/far"]);
	const old = { owners: [main({ since: ago(20) })] };
	const { ids, text } = await look({ git: repo, tickets: [progress("MP-1"), progress("MP-2", { notes: [40] })], sb: { owners: { "MP-1": old, "MP-2": old } } });
	assert.deepEqual(ids, []);
	assert.match(text, /MP-2: feat\/MP-2 \(apps\/far\) has no checkout here/);
});

test("C3-F004: the age of a ticket's work counts every remote and every clone of a submodule; a remote is asked once", async () => {
	const repo = project();
	repo.branch("feat/MP-1", 9);
	fork(repo, "feat/MP-1", 1, false);
	clones(repo, "feat/MP-2", 1);
	const old = { owners: [main({ since: ago(20) })] };
	const { ids, text, gits } = await look({ git: repo, tickets: [progress("MP-1"), progress("MP-2", { notes: [40] })], sb: { owners: { "MP-1": old, "MP-2": old } } });
	assert.deepEqual(ids, []);
	assert.doesNotMatch(text, /Not known/);
	assert.equal(gits.filter((a) => a.includes("ls-remote")).length, 3, "origin, the fork and the submodule's origin");
	git(repo.work, ["remote", "set-url", "fork", join(repo.root, "gone.git")]);
	assert.match((await look({ git: repo, tickets: [progress("MP-1")] })).text, /- fork did not answer: branches as last fetched$/m);
	git(repo.work, ["update-ref", "-d", "refs/remotes/fork/feat/MP-1"]);
	assert.match((await look({ git: repo, tickets: [progress("MP-1")] })).text, /- fork did not answer: no branch of these tickets was fetched from it before$/m);
});

test("an origin that does not answer: branches as last fetched, and the text says so", async () => {
	const repo = project();
	repo.branch("feat/MP-1", 9);
	git(repo.work, ["fetch", "-q", "origin"]);
	git(repo.work, ["remote", "set-url", "origin", join(repo.root, "gone.git")]);
	const { ids, text } = await look({ git: repo, tickets: [progress("MP-1")] });
	assert.deepEqual(ids, ["MP-1"]);
	assert.match(text, /origin did not answer: branches as last fetched/);
});

test("the look leaves the checkout as it was", async () => {
	const repo = project();
	repo.branch("feat/MP-1", 9);
	writeFileSync(join(repo.work, "draft.txt"), "draft");
	const state = () => [git(repo.work, ["status", "--porcelain", "-uall", "--", "draft.txt"]), git(repo.work, ["rev-parse", "HEAD"]), git(repo.work, ["for-each-ref", "refs/heads"])];
	const before = state();
	await look({ git: repo, tickets: [progress("MP-1")] });
	assert.deepEqual(state(), before);
	assert.equal(readFileSync(join(repo.work, "draft.txt"), "utf8"), "draft");
});

test("the same tickets give the same list code whatever their age; an empty list is one line and says what it covers", async () => {
	const code = async (days: number, id = "MP-1") => (await look({ tickets: [progress(id, { notes: [days] })] })).details.list;
	assert.equal(await code(9), await code(12));
	assert.notEqual(await code(9), await code(9, "MP-2"));
	const { text, ids } = await look({ tickets: [progress("MP-1", { notes: [1] })], sb: { owners: { "MP-1": { owners: [main()] } } } });
	assert.deepEqual(ids, []);
	assert.match(text, /^No ticket of yours in mp stands still/);
	assert.doesNotMatch(text, /release|List /);
});

test("a title cannot write lines of its own", async () => {
	const { text } = await look({ tickets: [progress("MP-1", { title: "Page\n- MP-99 «x» no owner" + "y".repeat(200) })] });
	assert.equal(text.split("\n").filter((l) => l.startsWith("- MP-")).length, 1);
	assert.ok(text.split("\n").every((l) => l.length < 400));
});

test("a long list keeps every ticket: the first sixty in full, the rest by id", async () => {
	const { text, ids } = await look({ tickets: Array.from({ length: 63 }, (_, i) => progress(`MP-${i + 1}`)) });
	assert.equal(ids.length, 63);
	assert.equal(text.split("\n").filter((l) => l.startsWith("- MP-")).length, 60);
	assert.match(text, /- and 3 more: MP-61, MP-62, MP-63/);
});

test("only the host of the project's own origin is asked for requests: a submodule elsewhere never gets this user's login", async () => {
	const repo = project(), far = repo.make("far");
	far.branch("feat/MP-1", 16);
	git(repo.work, ["submodule", "add", "-q", far.origin, "apps/far"]);
	const hosted = { home: "https://github.com/acme/web.git", far: "https://gitlab.elsewhere.example/x/far.git" }, sub = join(repo.work, "apps/far");
	git(repo.work, ["config", `url.${repo.origin}.insteadOf`, hosted.home]);
	git(repo.work, ["remote", "set-url", "origin", hosted.home]);
	git(sub, ["config", `url.${far.origin}.insteadOf`, hosted.far]);
	git(sub, ["remote", "set-url", "origin", hosted.far]);
	const w = await look({ git: repo, tickets: [review("MP-1")], requests: { "feat/MP-1": [{ iid: 7, updated_at: ago(1) }] } });
	assert.ok(!w.calls.some(([a]) => a === "gh" || a === "glab"));
	assert.match(w.row("MP-1"), /merge request not read/);
});

test("C3-F008: the host is always given, so no GH_HOST sends the question elsewhere, and the repository asked is named", async () => {
	const repo = project(), hosted = "https://github.com/me/web.git";
	repo.branch("feat/MP-1", 16);
	git(repo.work, ["config", `url.${repo.origin}.insteadOf`, hosted]);
	git(repo.work, ["remote", "set-url", "origin", hosted]);
	const w = await look({ git: repo, tickets: [review("MP-1")], requests: { "feat/MP-1": [] } });
	assert.match(w.row("MP-1"), /no open request at github\.com\/me\/web$/);
	assert.ok(w.calls.some((c) => c[0] === "gh" && c[c.indexOf("--repo") + 1] === "github.com/me/web"));
});

test("C3-F009: the text says which team's tickets were read, and when the list was cut", async () => {
	const listed = await look({ tickets: [progress("MP-1")] });
	assert.match(listed.text, /^1 of your tickets in mp stands still\./);
	assert.match((await look({ tickets: [progress("MP-1"), progress("MP-2")] })).text, /^2 of your tickets in mp stand still\./);
	assert.match((await look({})).text, /^No ticket of yours in mp stands still, of 0 In Progress/);
	const two = await look({ config: { teams: ["mp", "web", "ops"] } });
	assert.match(two.text, /^No ticket of yours in mp \(not read: web, ops\) stands still/);
	const cut = await look({ tickets: Array.from({ length: 500 }, (_, i) => ({ id: `MP-${i + 1}`, status: "Done" })) });
	assert.match(cut.text, /- ttt lists 500 tickets at most, and it listed as many that are Done: there may be more/);
});

test("on GitLab the request's own field names are read", async () => {
	const repo = project(), hosted = "git@gitlab.example.com:acme/group/web.git";
	repo.branch("feat/MP-1", 16);
	git(repo.work, ["config", `url.${repo.origin}.insteadOf`, hosted]);
	git(repo.work, ["remote", "set-url", "origin", hosted]);
	const w = await look({ git: repo, tickets: [review("MP-1")], requests: { "feat/MP-1": [{ iid: 7, updated_at: ago(12) }] } });
	assert.match(w.row("MP-1"), /request 7 open, last touched 12 d ago/);
	assert.ok(w.calls.some((c) => c[0] === "glab" && c.includes("https://gitlab.example.com/acme/group/web")));
});
