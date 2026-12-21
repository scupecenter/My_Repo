// Fixture tests for check-duplicate-files.mjs (ARCH46-20261221-38).
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const script = join(here, "check-duplicate-files.mjs");
const body = `export const x = "${"a".repeat(300)}";\n`;
function fixture(files, groups) {
  const root = mkdtempSync(join(tmpdir(), "dup-files-"));
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(root, dirname(path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  const allow = join(root, "allowlist.json");
  writeFileSync(allow, JSON.stringify({ groups }));
  return { root, allow };
}
function run(root, allow) {
  try { return { code: 0, out: execFileSync("node", [script, root, allow], { encoding: "utf8" }) }; }
  catch (e) { return { code: e.status, out: `${e.stdout ?? ""}${e.stderr ?? ""}` }; }
}
test("no duplicates passes with an empty allowlist", () => {
  const { root, allow } = fixture({ "pmis/apps/api/src/a.ts": body }, []);
  assert.equal(run(root, allow).code, 0); rmSync(root, { recursive: true, force: true });
});
test("unlisted identical files fail", () => {
  const { root, allow } = fixture({ "pmis/apps/api/src/a.ts": body, "pmis/apps/web/src/a.ts": body }, []);
  const r = run(root, allow); assert.equal(r.code, 1); assert.match(r.out, /not in the allowlist/);
  rmSync(root, { recursive: true, force: true });
});
test("allowlisted mirror passes; stale allowlist group fails", () => {
  const files = { "pmis/apps/api/src/a.ts": body, "pmis/packages/contracts/src/shared/a.ts": body };
  const group = [{ files: ["pmis/apps/api/src/a.ts", "pmis/packages/contracts/src/shared/a.ts"], reason: "twin" }];
  const okF = fixture(files, group);
  assert.equal(run(okF.root, okF.allow).code, 0); rmSync(okF.root, { recursive: true, force: true });
  const stale = fixture({ "pmis/apps/api/src/a.ts": body }, group);
  const r = run(stale.root, stale.allow); assert.equal(r.code, 1); assert.match(r.out, /stale allowlist/);
  rmSync(stale.root, { recursive: true, force: true });
});
