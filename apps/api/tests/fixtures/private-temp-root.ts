import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const privateTempRoot = mkdtempSync(join(tmpdir(), "operatoros-api-tests-"));
process.env.TMPDIR = privateTempRoot;
process.env.TMP = privateTempRoot;
process.env.TEMP = privateTempRoot;
process.once("exit", () => rmSync(privateTempRoot, { recursive: true, force: true }));
