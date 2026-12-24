import assert from "node:assert/strict";
import { test } from "node:test";
import { createTeamWork } from "../src/index.ts";
import { dailySync } from "../src/daily-sync.ts";
import { DAY, FEATURES, NOW, world } from "./claims-world.ts";

void createTeamWork;
const syncs = (w: ReturnType<typeof world>) => w.calls.filter((c) => c[0] === "sync");
const settled = async () => { for (let i = 0; i < 50; i++) await new Promise((r) => setImmediate(r)); };
const MP1 = { id: "MP-1", status: "In Progress" };

test("claims syncs before it looks, once a day for a project on this device, and never pushes", async () => {
	const w = world({ tickets: [MP1] });
	await w.call({ action: "claims" });
	await w.call({ action: "claims" });
	assert.deepEqual(syncs(w), [["sync"]]);
	assert.ok(w.calls.findIndex((c) => c[0] === "sync") < w.calls.findIndex((c) => c[0] === "show"));
});

test("start and pickup do not wait for it", async () => {
	const w = world({ tickets: [MP1] });
	await w.call({ action: "pickup", ticket: "MP-1" });
	await settled();
	assert.equal(syncs(w).length, 1);
	await w.call({ action: "start", ticket: "MP-1" });
	await settled();
	assert.equal(syncs(w).length, 1);
});

test("no sync without a work store to refresh, nor on a local board", async () => {
	for (const options of [{ features: FEATURES.filter((f) => f !== "work-store") }, { source: "local" }]) {
		const w = world({ tickets: [MP1], ...options });
		await w.call({ action: "claims" });
		assert.deepEqual(syncs(w), []);
	}
});

test("a sync that failed is said, and tried again after an hour, not at every call", async () => {
	const w = world({ tickets: [MP1], fail: { sync: { code: 6, stdout: "", stderr: "no network" } } });
	const { text } = await w.call({ action: "claims" });
	assert.match(text, /ttt sync failed: no network/);
	const again = (now: number) => dailySync({ env: { PI_CODING_AGENT_DIR: w.agentDir }, key: w.repo.work, features: FEATURES, source: "linear", now: () => now, run: async () => ({ code: 0, stdout: "", stderr: "" }) });
	assert.equal(await again(NOW + 60_000), undefined);
	assert.equal(await again(NOW + 2 * 3600_000), "synced");
	assert.equal(await again(NOW + DAY), undefined);
	assert.equal(await again(NOW + DAY + 3 * 3600_000), "synced");
});

test("two calls at the same moment make one sync", async () => {
	const w = world({ tickets: [MP1] });
	let runs = 0;
	const one = () => dailySync({ env: { PI_CODING_AGENT_DIR: w.agentDir }, key: w.repo.work, features: FEATURES, source: "linear", now: () => NOW, run: async () => { runs++; return { code: 0, stdout: "", stderr: "" }; } });
	await Promise.all([one(), one(), one()]);
	assert.equal(runs, 1);
});
