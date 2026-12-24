import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import "./temp.ts";

test("C3-F012: a test process takes its own temp folders away as it ends, and only those", () => {
	const tmp = mkdtempSync(join(tmpdir(), "outer-")), left = join(tmp, "team-work-claims-of-another-run");
	mkdirSync(left);
	const made = execFileSync(process.execPath, ["--input-type=module", "-e", `
		const { project } = await import(${JSON.stringify(new URL("./claims-world.ts", import.meta.url).href)});
		const { fakeTtt } = await import(${JSON.stringify(new URL("./helpers.ts", import.meta.url).href)});
		console.log(project().root, fakeTtt([]).dir);
		process.exit(0);
	`], { env: { ...process.env, TMPDIR: tmp, NODE_TEST_CONTEXT: undefined }, encoding: "utf8" });
	assert.equal(made.trim().split(" ").length, 2);
	assert.ok(made.includes(tmp), "they were made in that folder");
	assert.deepEqual(readdirSync(tmp), ["team-work-claims-of-another-run"]);
});

test("every test file takes the folder before it makes one", () => {
	for (const file of readdirSync(import.meta.dirname).filter((f) => f.endsWith(".test.ts"))) {
		const text = readFileSync(join(import.meta.dirname, file), "utf8");
		if (/tmpdir\(/.test(text)) assert.match(text, /from "\.\/(helpers|claims-world)\.ts"|import "\.\/temp\.ts"/, file);
	}
});
