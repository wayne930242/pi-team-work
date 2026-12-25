import assert from "node:assert/strict";
import { test } from "node:test";
import { ago, clones, DAY, type FakeTicket, fork, git, givenBack, main, NOW, project, userClaim, userRecord, world, type WorldOptions } from "./claims-world.ts";
import { handoffBlock } from "./helpers.ts";

const MP1: FakeTicket = { id: "MP-1", status: "In Progress" };
const free: WorldOptions = { tickets: [MP1], sb: { owners: { "MP-1": { owners: [userClaim(), { kind: "pool", relation: "open", match: "ticket", item: "p_givenback22", evidence: [] }] } }, items: [givenBack("MP-1", 1.5), userRecord("MP-1")] } };
const WRITE = [["status", "MP-1", "--set", "todo", "--json"]];
const owners = (...list: Record<string, unknown>[]) => ({ ...free, sb: { ...(free.sb as object), owners: { "MP-1": { owners: list } } } });
const items = (...list: Record<string, unknown>[]) => ({ ...free, sb: { ...(free.sb as object), items: [...list, userRecord("MP-1")] } });
const answer = (over: Record<string, unknown>) => ({ ...free, sb: { ...(free.sb as object), owners: { "MP-1": { owners: [], ...over } } } });

test("a ticket given back that stood a day untaken goes to Todo by one status write and nothing else", async () => {
	const w = world(free);
	const { text, details } = await w.call({ action: "release", ticket: "MP-1" });
	assert.deepEqual(w.writes(), WRITE);
	assert.equal(details.released, true);
	assert.deepEqual(w.pi.confirms, [], "it needs no person, so an unattended main can do it");
	assert.match(text, /^Released MP-1: In Progress → Todo\. Only its status changed/);
	assert.match(text, /given back by sb/);
});

function stays(name: string, options: WorldOptions, why: RegExp, change?: (w: ReturnType<typeof world>) => void) {
	test(`not released: ${name}`, async () => {
		const w = world(options);
		change?.(w);
		const { text, details } = await w.call({ action: "release", ticket: "MP-1" });
		assert.deepEqual(w.writes(), []);
		assert.equal(details.released, false);
		assert.match(text, /^Not released: MP-1 stays as it is\. Nothing was changed\./);
		assert.match(text, why);
	});
}

stays("given back less than a day ago", items(givenBack("MP-1", 0.9)), /came back 21 h ago; it goes to Todo after a day/);
stays("never given back", items({ ...givenBack("MP-1", 3), movedUid: undefined, history: [{ at: NOW - 3 * DAY, what: "posted", by: "user:me" }] }), /nobody gave its work back/);
stays("its pool item is claimed", items({ ...givenBack("MP-1", 3), state: "claimed", claim: { n: 1, by: "other", at: NOW } }), /p_givenback22 is claimed/);
stays("another item that names it is claimed", items(givenBack("MP-1", 3), { ...givenBack("MP-9", 1), id: "p_another2222", state: "claimed", claim: { n: 1, by: "x", at: NOW }, task: { subject: "MP-1 and MP-9 rollout" } }), /p_another2222 is claimed/);
stays("its pool item went to another device", items({ ...givenBack("MP-1", 3), state: "sent" }), /p_givenback22 is sent/);
stays("a live main has it", owners(main()), /«other main» has it \(doing\)/);
stays("a live main has it on its list", owners(main({ relation: "next", match: "subject" })), /«other main» has it \(next\)/);
stays("a main that died has it still", owners(main({ state: "dead" })), /has it \(doing, dead\)/);
stays("a session holds the local claim", owners({ kind: "pool", relation: "claimed", match: "ticket", session: "abc", evidence: [{ source: "ticket-claim" }] }), /has it \(claimed\)/);
stays("a closed main's work can still be taken up", owners({ kind: "closeout", relation: "next", match: "ticket", state: "closed", session: "abc", evidence: [{ source: "closeout" }] }), /closeout/);
const HOUR = 3600_000, closedMain = (hours: number, over: Record<string, unknown> = {}) => ({ kind: "closeout", relation: "doing", match: "ticket", state: "closed", session: "abc", name: "old main", since: new Date(NOW - hours * HOUR).toISOString(), evidence: [{ source: "closeout" }], ...over });
stays("a main closed less than a day ago can still be taken up", owners(closedMain(23)), /the closeout of «old main» lists it \(doing\)/);
stays("a claim that no pool item here explains", owners(userClaim("p_elsewhere22")), /p_elsewhere22 is claimed, and this project's pool does not say by whom/);
stays("a car rides", owners({ kind: "car", relation: "riding", match: "ticket", train: "1224a", evidence: [] }), /a car is on its way \(riding, train 1224a\)/);
stays("a car nobody can place", owners({ kind: "car", relation: "unknown", match: "ticket", evidence: [] }), /unknown/);
stays("another device has it", answer({ peers: [{ device: "box-2", hit: true, relation: "waiting", name: "m" }] }), /held on box-2/);
stays("another device has it on a list", answer({ peers: [{ device: "box-2", hit: false, listed: "m" }] }), /on a list on box-2/);
stays("another device does not answer", answer({ unknown: [{ device: "box-2", why: "no answer" }] }), /box-2 did not say \(no answer\)/);
stays("R2-F008: a device that was not asked, with every reason there may be, in one line", answer({ peers: [{ device: "box-1", hit: false }], unknown: [{ device: "box-2", why: "not asked" }, { device: "box-3", why: "not asked" }] }), /^- box-2, box-3 were not asked about it\. A device is not asked when the project is not shared with it, one side lacks dispatch trust, its sb is too old for it, or sb here cannot tell the ticket's project\. A release needs every device's answer$/m);
stays("R2-F009: a device that has no answer left this minute", answer({ unknown: [{ device: "box-2", why: "rate limited" }] }), /^- box-2 did not say \(rate limited\): ask again in a minute$/m);
for (const [field, value] of [["partial", ["trainboard"]], ["cars", "unknown (sb server starting)"], ["net", "unknown (no look)"]] as const) stays(`sb cannot read ${field}`, answer({ [field]: value }), /sb could not read/);
stays("sb does not answer", { ...free, sb: { down: true } }, /sb did not answer/);
stays("sb does not read its pool", { ...free, sb: { items: "down" } }, /sb did not answer/);
stays("there is no sb", { ...free, sb: "none" }, /sb is not here/);
stays("an answer of another shape", answer({ owners: "none" }), /sb did not answer/);
stays("a handoff waits on it", { ...free, tickets: [{ ...MP1, handoffs: [handoffBlock({ ticket: "MP-1", released: true, at: ago(1) })] }] }, /handoff/);
const handedOff = (days: number, over: Record<string, unknown> = {}) => ({ ...MP1, handoffs: [handoffBlock({ ticket: "MP-1", at: ago(days), ...over })] });
stays("a handoff newer than the return of its work", { ...free, tickets: [handedOff(1)] }, /a handoff by wayne930242 waits on it/);
stays("a handoff whose time does not read", { ...free, tickets: [handedOff(1, { at: "soon" })] }, /a handoff by/);
stays("another user is assigned", { ...free, tickets: [{ ...MP1, assignees: ["me@example.com", "you@example.com"] }] }, /assigned to me@example\.com, you@example\.com/);
stays("nobody is assigned", { ...free, tickets: [{ ...MP1, assignees: [] }] }, /assigned to nobody/);
for (const status of ["Todo", "In Review", "Done"]) stays(`it is ${status}`, { ...free, tickets: [{ ...MP1, status }] }, new RegExp(`it is ${status}, not In Progress`));
stays("this workspace keeps status changes to itself", { ...free, config: { statusSource: "local" } }, /status_source/);
stays("an older ttt", { ...free, features: ["show-toon", "handoff"] }, /ttt 3\.22/);
stays("a local board", { ...free, source: "local" }, /local board/);
stays("the work orders cannot be read", { ...free, fail: { order: { code: 1, stdout: "", stderr: "broken" } } }, /work orders/);

test("C3-F005: a closed main's record that was taken over, or is over a day old, holds nothing: sb opens neither again", async () => {
	const taken = { how: "adopt", by: "new-main", at: ago(20) };
	for (const row of [closedMain(25), closedMain(30 * 24, { taken }), closedMain(2, { taken })]) {
		assert.equal((await world(owners(row)).call({ action: "release", ticket: "MP-1" })).details.released, true);
	}
	const undated = await world(owners(closedMain(0, { since: undefined }))).call({ action: "release", ticket: "MP-1" });
	assert.equal(undated.details.released, false, "one of no known age still counts");
});

test("C3-F007: a handoff older than the item's last claim or return was picked up since, and does not count", async () => {
	const old = await world({ ...free, tickets: [handedOff(40)] }).call({ action: "release", ticket: "MP-1" });
	assert.equal(old.details.released, true);
	const item = givenBack("MP-1", 6), claimed = { ...item, history: [...(item.history as object[]), { at: NOW - 3 * DAY, what: "claimed", by: "x" }, { at: NOW - 1.5 * DAY, what: "returned", by: "x" }] };
	assert.equal((await world({ ...items(claimed), tickets: [handedOff(2)] }).call({ action: "release", ticket: "MP-1" })).details.released, true);
	assert.equal((await world({ ...items(claimed), tickets: [handedOff(1)] }).call({ action: "release", ticket: "MP-1" })).details.released, false);
});

test("C3-F003: what was taken during the write is read again after it: the reply says who took it and what to do, and nothing more is written", async () => {
	const takes: [RegExp, (w: ReturnType<typeof world>) => void][] = [
		[/«other main» has it \(doing\)/, (w) => { w.state.owners["MP-1"] = { owners: [main()] }; }],
		[/pool item p_givenback22 is claimed/, (w) => { w.state.items = [{ ...givenBack("MP-1", 2), state: "claimed", claim: { n: 2, by: "x", at: NOW } }, userRecord("MP-1")]; }],
		[/it is held on box-2 \(doing\)/, (w) => { w.state.owners["MP-1"] = { owners: [], peers: [{ device: "box-2", hit: true, relation: "doing" }] }; }],
	];
	for (const [who, take] of takes) {
		const w = world(free);
		w.hooks.before = (argv) => { if (argv[0] === "status") take(w); };
		const { text, details } = await w.call({ action: "release", ticket: "MP-1" });
		assert.deepEqual(w.writes(), WRITE);
		assert.match(text, /^Released MP-1: In Progress → Todo, but it was taken during the write/);
		assert.match(text, who);
		assert.match(text, /team_work action=start ticket=MP-1/);
		assert.equal((details.takenMeanwhile as string[]).length, 1);
		assert.doesNotMatch(text, /its work is still in the pool/);
	}
	// Silence after the write is no taker.
	const w = world(free);
	w.hooks.before = (argv) => { if (argv[0] === "status") w.state.owners["MP-1"] = { owners: [], unknown: [{ device: "box-2", why: "no answer" }] }; };
	const { text, details } = await w.call({ action: "release", ticket: "MP-1" });
	assert.equal(details.takenMeanwhile, undefined);
	assert.match(text, /Not known after the write: box-2 did not say \(no answer\)/);
});

test("C3-F003: who took it and is In Progress again needs nothing", async () => {
	const w = world(free);
	let written = false;
	w.hooks.before = (argv) => {
		if (argv[0] === "status") written = true;
		else if (written && argv[0] === "show") { written = false; w.tickets.get("MP-1")!.status = "In Progress"; w.state.owners["MP-1"] = { owners: [main()] }; }
	};
	const { text } = await w.call({ action: "release", ticket: "MP-1" });
	assert.match(text, /taken during the write[^\n]*\n- «other main» has it \(doing\)\nThe ticket reads In Progress again: nothing is left to do\./);
});

const boxed = (over: Record<string, unknown> = {}) => ({ ...free, sb: { ...(free.sb as object), box: { limit: 6, ...over } } });

test("R2-F002: the read after the write puts a new question to the devices, past the fifteen seconds sb repeats their old answer", async () => {
	const w = world(boxed());
	w.hooks.before = (argv) => { if (argv[0] === "status") w.state.box!.holds = ["MP-1"]; };
	const { text, details } = await w.call({ action: "release", ticket: "MP-1" });
	assert.match(text, /taken during the write:\n- it is held on box-2 \(doing\)\n/);
	assert.deepEqual(details.takenMeanwhile, ["it is held on box-2 (doing)"]);
	assert.equal(w.sent.length, 2, "one question before the write and one after it");
	assert.ok(w.took() <= 30_000, `${w.took() / 1000} s`);
	const alone = world(free);
	await alone.call({ action: "release", ticket: "MP-1" });
	assert.deepEqual(alone.slept, [], "without other devices nothing is waited for");
});

test("R2-F002: a stop ends that wait at once, and the reply says what was not read again", async () => {
	// Stopped in the wait for a new answer, and later, while the device still answers.
	for (const [wait, unread, unconfirmed] of [[1, /Not read again after the write, because the call was stopped: the ticket's status, the pool, who has it\./, true], [2, /Not read again after the write, because the call was stopped: who has it\./, false]] as const) {
		const w = world(boxed()), stop = new AbortController();
		let waits = 0, written = false;
		w.hooks.before = (argv) => { written ||= argv[0] === "status"; };
		w.hooks.sleeping = () => { if (written && ++waits === wait) stop.abort(); };
		const { text, details } = await w.call({ action: "release", ticket: "MP-1" }, { signal: stop.signal });
		assert.deepEqual(w.writes(), WRITE);
		assert.equal(waits, wait);
		assert.match(text, unread);
		assert.equal(/^Released MP-1: In Progress → Todo, as ttt reported it\./.test(text), unconfirmed);
		assert.match(text, /Whoever began on it meanwhile puts it back with action=start\./);
		assert.equal(details.released, true);
	}
	const early = world(boxed()), stop = new AbortController();
	early.hooks.sleeping = () => stop.abort();
	await assert.rejects(early.call({ action: "release", ticket: "MP-1" }, { signal: stop.signal }), { name: "AbortError" });
	assert.deepEqual(early.writes(), []);
});

test("R2-F005: when only the pool does not answer after the write, the user's own record is no taker", async () => {
	const w = world(free);
	w.hooks.before = (argv) => { if (argv[0] === "status") w.state.items = "down"; };
	const { text, details } = await w.call({ action: "release", ticket: "MP-1" });
	assert.equal(details.takenMeanwhile, undefined);
	assert.match(text, /^Released MP-1: In Progress → Todo\. Only its status changed/);
	assert.match(text, /^Not known after the write: p_userclaim22 is claimed, and sb did not say by whom; sb did not answer what is in the pool\./m);
});

test("R2-F006: who took it is told to start again only while the ticket reads Todo", async () => {
	const after = async (status: string | undefined) => {
		const w = world(free);
		let written = false;
		w.hooks.before = (argv) => {
			if (argv[0] === "status") written = true;
			else if (written && argv[0] === "show") {
				w.state.owners["MP-1"] = { owners: [main()] };
				if (status) w.tickets.get("MP-1")!.status = status;
				else w.tickets.delete("MP-1");
			}
		};
		return (await w.call({ action: "release", ticket: "MP-1" })).text;
	};
	assert.match(await after("Todo"), /The ticket reads Todo\. Tell whoever has it: team_work action=start ticket=MP-1 there puts it back to In Progress\./);
	const done = await after("Done");
	assert.match(done, /«other main» has it \(doing\)\nThe ticket reads Done: somebody moved it there meanwhile\. Tell whoever has it; a start may be refused\. Nothing more was written\./);
	assert.doesNotMatch(done, /puts it back/);
	const unknown = await after(undefined);
	assert.match(unknown, /What the ticket reads now is not known\. Look at it: if it reads Todo, tell whoever has it: team_work action=start ticket=MP-1 there puts it back to In Progress\./);
});

test("C3-F006: the reply says that the pool gives the work by its item, not by its ticket", async () => {
	const { text } = await world(free).call({ action: "release", ticket: "MP-1" });
	assert.match(text, /its work is still in the pool: claim it there as p_givenback22, not by the ticket, which this computer keeps as claimed/);
});

test("C3-F004: a recent commit at any remote of this clone, or in another clone of a submodule, keeps the ticket", async () => {
	for (const fetched of [true, false]) {
		const git = project();
		fork(git, "fix/MP-1-x", 0.05, fetched);
		const { text, details } = await world({ ...free, git }).call({ action: "release", ticket: "MP-1" });
		assert.equal(details.released, false, `fetched ${fetched}`);
		assert.match(text, /fix\/MP-1-x has a commit of 1 h ago/);
	}
	const git = project();
	clones(git, "fix/MP-1-y", 0.05);
	const { text } = await world({ ...free, git }).call({ action: "release", ticket: "MP-1" });
	assert.match(text, /fix\/MP-1-y has a commit of 1 h ago/);
});

test("R2-F007: a dead remote nobody ever fetched a branch of the ticket from is named and left out; origin, and one that had such a branch, still keep the ticket", async () => {
	const dead = (repo: ReturnType<typeof project>, name = "fork") => git(repo.work, ["remote", "set-url", name, `${repo.root}/gone.git`]);
	const run = (repo: ReturnType<typeof project>, options = free) => world({ ...options, git: repo }).call({ action: "release", ticket: "MP-1" });
	const other = project();
	fork(other, "feat/MP-12", 0.05, true);
	dead(other);
	const { text, details } = await run(other);
	assert.equal(details.released, true, text);
	assert.match(text, /^Left out: fork did not answer; no branch of MP-1 from there is here\.$/m);
	const had = project();
	fork(had, "fix/MP-1-x", 9, true);
	dead(had);
	const kept = await run(had);
	assert.equal(kept.details.released, false);
	assert.match(kept.text, /^- fork did not answer: branches as last fetched$/m);
	// The same address under a second name: the one that had the branch, or is origin, decides.
	const twice = project();
	git(twice.work, ["remote", "add", "upstream", twice.origin]);
	for (const name of ["origin", "upstream"]) dead(twice, name);
	assert.match((await run(twice)).text, /^- origin did not answer/m);
	const renamed = project();
	git(renamed.work, ["remote", "rename", "origin", "team"]);
	dead(renamed, "team");
	assert.match((await run(renamed)).text, /^- team did not answer/m, "without an origin no remote is an extra one");
	// Two clones of a submodule with one dead fork: what only the second one fetched counts.
	const sub = project(), { app, linked } = clones(sub, "feat/other", 9), gone = `${sub.root}/gone.git`;
	app.branch("fix/MP-1-y", 9);
	for (const dir of [`${sub.work}/apps/app`, `${linked}/apps/app`]) git(dir, ["remote", "add", "fork", app.origin]);
	git(`${linked}/apps/app`, ["fetch", "-q", "fork"]);
	for (const dir of [`${sub.work}/apps/app`, `${linked}/apps/app`]) git(dir, ["remote", "set-url", "fork", gone]);
	assert.match((await run(sub)).text, /^- apps\/app: fork did not answer/m);
});

test("R2-F007: so it is for the branch a todo was bound to", async () => {
	const bound = async (branch: string, fetched: boolean) => {
		const repo = project();
		repo.branch("feat/unnamed", 9);
		if (branch) fork(repo, branch, 9, fetched);
		git(repo.work, ["remote", "set-url", "fork", `${repo.root}/gone.git`]);
		const task = { subject: "MP-1: work", metadata: { ticket: "MP-1", boundBranch: { repo: repo.work, ref: "feat/unnamed" } } };
		// The project itself is another clone, so only the bound one has the dead fork.
		return world({ ...items({ ...givenBack("MP-1", 1.5), task }), git: project() }).call({ action: "release", ticket: "MP-1" });
	};
	const free = await bound("feat/other", true);
	assert.equal(free.details.released, true, free.text);
	assert.match(free.text, /^Left out: feat\/unnamed: fork did not answer; no branch of MP-1 from there is here\.$/m);
	for (const branch of ["feat/unnamed", "fix/MP-1-x"]) {
		const kept = await bound(branch, true);
		assert.equal(kept.details.released, false);
		assert.match(kept.text, /^- feat\/unnamed, the branch of its work, cannot be read: fork did not answer$/m);
	}
});

test("not released: a branch that names it, or the one its todo was bound to, has a commit of the last three days", async () => {
	for (const [ref, keep] of [["fix/mp-1-x", "remote"], ["fix/mp-1-x", "local"], ["feat/unnamed", "remote"], ["feat/unnamed", "local"]] as const) {
		const repo = project();
		repo.branch(ref, 2, keep);
		const back = givenBack("MP-1", 1.5), task = { subject: "MP-1: work", metadata: { ticket: "MP-1", boundBranch: { repo: repo.work, ref: "feat/unnamed" } } };
		const w = world({ ...items({ ...back, task }), git: repo });
		const { text } = await w.call({ action: "release", ticket: "MP-1" });
		assert.match(text, new RegExp(`${ref} has a commit of 2 d ago`));
		assert.deepEqual(w.writes(), []);
	}
});

test("an old branch is no obstacle; one that cannot be read is", async () => {
	const repo = project();
	repo.branch("fix/MP-1", 9);
	const w = world({ ...free, git: repo });
	assert.equal((await w.call({ action: "release", ticket: "MP-1" })).details.released, true);
	const lost = givenBack("MP-1", 1.5, { task: { subject: "x", metadata: { ticket: "MP-1", boundBranch: { repo: "/nowhere/at/all", ref: "feat/lost" } } } });
	const other = world({ ...items(lost), git: repo });
	const { text, details } = await other.call({ action: "release", ticket: "MP-1" });
	assert.equal(details.released, false);
	assert.match(text, /feat\/lost.*cannot be read/);
	const { text: away } = await (() => {
		const gone = project();
		const x = world({ ...free, git: gone });
		git(gone.work, ["remote", "set-url", "origin", `${gone.root}/gone.git`]);
		return x.call({ action: "release", ticket: "MP-1" });
	})();
	assert.match(away, /^Not released.*[\s\S]*origin did not answer/);
});

test("who took it while the branches were read keeps it: owner, item and ticket are read again right before the write", async () => {
	const changes: ((w: ReturnType<typeof world>) => void)[] = [
		(w) => { w.state.owners["MP-1"] = { owners: [main()] }; },
		(w) => { w.state.items = [{ ...givenBack("MP-1", 2), state: "claimed", claim: { n: 2, by: "x", at: NOW } }]; },
		(w) => { w.tickets.get("MP-1")!.status = "Done"; },
		(w) => { w.tickets.get("MP-1")!.assignees = ["you@example.com"]; },
	];
	for (const change of changes) {
		const w = world(free);
		w.hooks.before = (argv) => { if (argv[0] === "order") change(w); };
		const { details } = await w.call({ action: "release", ticket: "MP-1" });
		assert.equal(details.released, false);
		assert.deepEqual(w.writes(), []);
	}
});

test("a device that is still answering gets its five seconds", async () => {
	const pending = { owners: [], unknown: [{ device: "box-2", why: "pending" }] };
	const sb = (later: Record<string, unknown>) => ({ ...free, sb: { ...(free.sb as object), owners: { "MP-1": pending }, later: { "MP-1": later } } });
	const yes = world(sb({ owners: [], peers: [{ device: "box-2", hit: false }] }));
	assert.equal((await yes.call({ action: "release", ticket: "MP-1" })).details.released, true);
	const no = world(sb(pending));
	assert.match((await no.call({ action: "release", ticket: "MP-1" })).text, /box-2 did not say \(pending\)/);
	assert.ok(no.slept.length >= 1 && no.slept.length <= 2);
});

test("a write ttt refuses is an error that names it, and one it does not confirm is never called released", async () => {
	const refused = world({ ...free, fail: { status: { code: 3, stdout: JSON.stringify({ v: 1, command: "status", ok: false, error: { code: "refused", message: "MP-1 not moved" } }), stderr: "" } } });
	await assert.rejects(refused.call({ action: "release", ticket: "MP-1" }), /MP-1 not moved/);
	const odd = world({ ...free, fail: { status: { code: 0, stdout: JSON.stringify({ v: 1, command: "status", ok: true, data: { changed: { status: null } } }), stderr: "" } } });
	await assert.rejects(odd.call({ action: "release", ticket: "MP-1" }), /did not confirm/);
	assert.equal(odd.writes().length, 1, "never retried");
});

test("the id is the source's own; ago() is only used by fixtures", async () => {
	const w = world({ ...free, tickets: [MP1] });
	await assert.rejects(w.call({ action: "release", ticket: "MP-404" }), /MP-404 not found/);
	await assert.rejects(w.call({ action: "release" }), /release needs ticket/);
	assert.ok(ago(0));
});
