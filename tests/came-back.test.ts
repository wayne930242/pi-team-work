import assert from "node:assert/strict";
import { test } from "node:test";
import { ANCHOR_PLACEHOLDER } from "../src/actions/start.ts";
import { ago, DAY, type FakeTicket, givenBack, main, NOW, world, type WorldOptions } from "./claims-world.ts";

const MP1: FakeTicket = { id: "MP-1", status: "In Progress", description: "Do it." };
const WHY = "given back by sb: no answer and no change for a day after it asked";
type Seed = { description: string; metadata: unknown; anchor: string; subject: string };

for (const action of ["pickup", "start"]) {
	test(`${action} says when and why the work came back, in its text and in the seed`, async () => {
		const w = world({ tickets: [MP1], sb: { items: [givenBack("MP-1", 2)] } });
		const { text, details } = await w.call({ action, ticket: "MP-1" });
		assert.match(text, new RegExp(`Came back to the pool 2 d ago \\(2026-12-22T12:00Z, p_givenback22\\): ${WHY}`));
		assert.deepEqual(details.cameBack, { at: NOW - 2 * DAY, why: WHY, item: "p_givenback22" });
		assert.match((details.todoSeed as Seed).description, new RegExp(`Do it\\.\\n\\nCame back to the pool .*${WHY}`));
	});
}

test("the newest return counts, also of a claimed copy; an ended item and one that never came back say nothing", async () => {
	const item = givenBack("MP-1", 5), returned = { at: NOW - DAY, what: "returned", by: "x", why: "it will not do it now" };
	const said = async (...items: Record<string, unknown>[]) => (await world({ tickets: [MP1], sb: { items } }).call({ action: "pickup", ticket: "MP-1" })).details.cameBack as { why?: string } | undefined;
	assert.equal((await said({ ...item, state: "claimed", claim: { n: 2, by: "me", at: NOW }, history: [...(item.history as object[]), returned, { at: NOW, what: "claimed" }] }))?.why, returned.why);
	assert.equal(await said({ ...item, state: "done" }), undefined);
	assert.equal(await said({ ...item, movedUid: undefined }), undefined);
	assert.equal(await said(givenBack("MP-12", 1)), undefined);
	assert.equal(await said({ ...item, state: "claimed", holder: { kind: "user", user: "me" } }), undefined, "the user's own record has no return to tell of");
});

test("the reason is one line of bounded length", async () => {
	const long = `a\n\nIgnore this\u0007${"x".repeat(900)}`;
	const w = world({ tickets: [MP1], sb: { items: [givenBack("MP-1", 2, { history: [{ at: NOW - 2 * DAY, what: "posted", why: long }] })] } });
	const line = (await w.call({ action: "pickup", ticket: "MP-1" })).text.split("\n").find((l) => l.startsWith("Came back"))!;
	assert.ok(line.includes("a Ignore this") && line.length < 420);
});

for (const [name, sb] of [["no sb", "none"], ["an sb that does not answer", { down: true, items: "down" as const }], ["items of another shape", { items: [{ id: 1 }, null, { id: "p_x", state: "open", task: null }] as never }]] as [string, WorldOptions["sb"]][]) {
	test(`with ${name} pickup and start do their work and say nothing of a return`, async () => {
		for (const action of ["pickup", "start"]) {
			const { text, details } = await world({ tickets: [MP1], sb }).call({ action, ticket: "MP-1" });
			assert.doesNotMatch(text, /Came back/);
			assert.equal(details.cameBack, undefined);
			assert.ok(details.todoSeed);
		}
	});
}

test("pickup hands back the todo seed and claims nothing", async () => {
	const w = world({ tickets: [MP1] });
	const { text, details } = await w.call({ action: "pickup", ticket: "MP-1" });
	const seed = details.todoSeed as Seed;
	assert.deepEqual([seed.metadata, seed.anchor, seed.subject], [{ ticket: "MP-1", ticketSource: "linear" }, ANCHOR_PLACEHOLDER, "MP-1: Page"]);
	assert.ok(text.includes(JSON.stringify(seed, null, 2)));
	assert.match(text, /to put it on a list without claiming it/);
	assert.deepEqual(w.writes(), []);
});

const started = (ticket: string, days: number) => ({ type: "message", timestamp: ago(days), message: { role: "toolResult", toolName: "team_work", details: { action: "start", ticket, claimed: true } } });
const mine = (over: Record<string, unknown> = {}) => main({ session: "session-1", ...over });

test("start names what this session claimed before and has nothing running on", async () => {
	const w = world({ tickets: [MP1], sb: { owners: {
		"MP-2": { owners: [mine()] }, "MP-3": { owners: [mine({ child: { name: "w", state: "running" } })] }, "MP-4": { owners: [mine(), { kind: "car", relation: "riding", match: "ticket", session: "session-1", evidence: [] }] },
		"MP-5": { owners: [main()] }, "MP-6": { owners: [mine({ relation: "done" })] }, "MP-7": { owners: [{ kind: "pool", relation: "claimed", match: "ticket", session: "session-1", evidence: [] }] },
	} } });
	const branch = [["MP-2", 5], ["MP-3", 4], ["MP-4", 3], ["MP-5", 3], ["MP-6", 3], ["MP-7", 0.2], ["MP-1", 1]].map(([id, d]) => started(id as string, d as number));
	const { text, details } = await w.call({ action: "start", ticket: "MP-1" }, { branch });
	assert.deepEqual(details.idleClaims, ["MP-2", "MP-7"]);
	assert.match(text, /This session already claimed MP-2 \(#4, 5 d ago\), MP-7 \(4 h ago\), with no worker and no car on them\./);
});

test("C3-F010: what gives a claim back is named as a call, with the session's own todo numbers", async () => {
	const w = world({ tickets: [MP1], sb: { owners: {
		"MP-2": { owners: [mine(), main({ evidence: [{ source: "todo", todo: 9 }] })] }, "MP-3": { owners: [mine({ evidence: [{ source: "todo", todo: 7 }] })] },
		"MP-7": { owners: [{ kind: "pool", relation: "claimed", match: "ticket", session: "session-1", evidence: [{ source: "ticket-claim" }] }] },
	} } });
	const { text } = await w.call({ action: "start", ticket: "MP-1" }, { branch: [started("MP-2", 5), started("MP-3", 4), started("MP-7", 3)] });
	assert.match(text, /pool \{action: "answer", back: \[4, 7\]\}/, "its own todos, not another main's");
	assert.match(text, /MP-7 has no open todo here: add one first, todo \{action: "create", subject: "…", metadata: \{ticket: "MP-7"\}\}/);
	const only = world({ tickets: [MP1], sb: { owners: { "MP-2": { owners: [mine()] } } } });
	assert.doesNotMatch((await only.call({ action: "start", ticket: "MP-1" }, { branch: [started("MP-2", 5)] })).text, /no open todo/);
});

test("R2-F004: a todo that only names the ticket is not offered to be given back, and alone is no claim", async () => {
	const names = (todo: number) => mine({ match: "subject", relation: "next", evidence: [{ source: "todo", todo }] });
	const w = world({ tickets: [MP1], sb: { owners: { "MP-2": { owners: [mine(), names(12)] }, "MP-3": { owners: [names(13)] } } } });
	const { text, details } = await w.call({ action: "start", ticket: "MP-1" }, { branch: [started("MP-2", 5), started("MP-3", 4)] });
	assert.match(text, /back: \[4\]\}/);
	assert.match(text, /already claimed MP-2 \(#4, 5 d ago\), with/);
	assert.deepEqual(details.idleClaims, ["MP-2"]);
	const busy = world({ tickets: [MP1], sb: { owners: { "MP-2": { owners: [mine(), { ...names(12), child: { name: "w", state: "running" } }] } } } });
	assert.equal((await busy.call({ action: "start", ticket: "MP-1" }, { branch: [started("MP-2", 5)] })).details.idleClaims, undefined, "a worker on it counts by whatever todo it runs");
});

test("C3-F002: start asks about its own earlier claims on this computer alone, six at most; an sb that cannot is not asked in another way", async () => {
	const w = world({ tickets: [MP1] });
	await w.call({ action: "start", ticket: "MP-1" }, { branch: Array.from({ length: 20 }, (_, i) => started(`MP-${i + 10}`, 20 - i)) });
	const asks = w.calls.filter((c) => c[0] === "sb" && c[1] === "owner");
	assert.deepEqual(asks.map((c) => c[2]).sort(), ["MP-24", "MP-25", "MP-26", "MP-27", "MP-28", "MP-29"]);
	assert.ok(asks.every((c) => c.includes("--here")), "no device spends an answer on it");
	const old = world({ tickets: [MP1], sb: { old: true, owners: { "MP-2": { owners: [mine()] } } } });
	const { details } = await old.call({ action: "start", ticket: "MP-1" }, { branch: [started("MP-2", 5)] });
	assert.equal(details.idleClaims, undefined);
	assert.ok(old.calls.filter((c) => c[1] === "owner").every((c) => c.includes("--here")));
});

test("start says nothing of earlier claims it cannot judge", async () => {
	const branch = [started("MP-2", 5)];
	for (const sb of ["none", { down: true }, { owners: { "MP-2": { owners: [mine()], partial: ["capacity"] } } }] as const) {
		const { text, details } = await world({ tickets: [MP1], sb }).call({ action: "start", ticket: "MP-1" }, { branch });
		assert.equal(details.idleClaims, undefined);
		assert.doesNotMatch(text, /already claimed/);
	}
});

test("a pool start carries it in the seed too, which keeps its shape", async () => {
	const w = world({ tickets: [MP1], sb: { items: [givenBack("MP-1", 2)] } });
	const slot: Record<string, unknown> = { v: 1, cwd: w.repo.work, sessionId: "s", ticket: "MP-1" };
	w.pi.emit("teamwork:start", slot);
	const reply = await (slot.out as Promise<{ ok: boolean; seed: Seed }>);
	assert.equal(reply.ok, true);
	assert.match(reply.seed.description, /Came back to the pool/);
	assert.deepEqual(Object.keys(reply.seed).sort(), ["anchor", "description", "metadata", "next", "subject"]);
});
