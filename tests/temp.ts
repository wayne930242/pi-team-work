/**
 * Every test process gets one temp folder of its own, and takes that folder
 * away as it ends. It never looks at what another run left behind. Imported
 * for its effect, before anything asks for `tmpdir()`.
 */
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const own = realpathSync(mkdtempSync(join(tmpdir(), "team-work-run-")));
for (const name of ["TMPDIR", "TMP", "TEMP"]) process.env[name] = own;
process.on("exit", () => rmSync(own, { recursive: true, force: true, maxRetries: 3 }));
