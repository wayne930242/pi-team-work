import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { ago, type FakeTicket, git, givenBack, main, project, userClaim, world, type WorldOptions } from "./claims-world.ts";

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
	assert.deepEqual(ids, ["MP-2", "MP-3"]);
	assert.equal(text.match(/box-2 \(no answer\)/g)?.length, 1);
	assert.match(text, /other devices did not say for 2 tickets: box-2 \(no answer\)/);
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
	assert.match(text, /^No ticket stands still/);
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

test("on GitLab the request's own field names are read", async () => {
	const repo = project(), hosted = "git@gitlab.example.com:acme/group/web.git";
	repo.branch("feat/MP-1", 16);
	git(repo.work, ["config", `url.${repo.origin}.insteadOf`, hosted]);
	git(repo.work, ["remote", "set-url", "origin", hosted]);
	const w = await look({ git: repo, tickets: [review("MP-1")], requests: { "feat/MP-1": [{ iid: 7, updated_at: ago(12) }] } });
	assert.match(w.row("MP-1"), /request 7 open, last touched 12 d ago/);
	assert.ok(w.calls.some((c) => c[0] === "glab" && c.includes("https://gitlab.example.com/acme/group/web")));
});
