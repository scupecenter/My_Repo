// Fixture tests for check-file-size.mjs (ARCH46-20261221-37).
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";

const script = join(dirname(fileURLToPath(import.meta.url)), "check-file-size.mjs");
function fixture(files, baselineFiles) {
  const root = mkdtempSync(join(tmpdir(), "file-size-"));
  for (const [path, size] of Object.entries(files)) {
    mkdirSync(join(root, dirname(path)), { recursive: true });
    writeFileSync(join(root, path), "x".repeat(size));
  }
  const baseline = join(root, "baseline.json");
  writeFileSync(baseline, JSON.stringify({ thresholdBytes: 1000, files: baselineFiles }));
  return { root, baseline };
}
function run(root, baseline) {
  try { return { code: 0, out: execFileSync("node", [script, root, baseline], { encoding: "utf8" }) }; }
  catch (e) { return { code: e.status, out: `${e.stdout ?? ""}${e.stderr ?? ""}` }; }
}
test("small files pass; a baselined giant at its size passes", () => {
  const { root, baseline } = fixture(
    { "pmis/apps/api/src/a.ts": 500, "pmis/apps/web/src/big.tsx": 2000 },
    { "pmis/apps/web/src/big.tsx": 2000 });
  assert.equal(run(root, baseline).code, 0); rmSync(root, { recursive: true, force: true });
});
test("a new giant and a grown giant fail", () => {
  const a = fixture({ "pmis/apps/api/src/big.ts": 2000 }, {});
  const ra = run(a.root, a.baseline); assert.equal(ra.code, 1); assert.match(ra.out, /new giant file/);
  rmSync(a.root, { recursive: true, force: true });
  const b = fixture({ "pmis/apps/api/src/big.ts": 2100 }, { "pmis/apps/api/src/big.ts": 2000 });
  const rb = run(b.root, b.baseline); assert.equal(rb.code, 1); assert.match(rb.out, /giant file grew/);
  rmSync(b.root, { recursive: true, force: true });
});
test("a stale baseline entry fails", () => {
  const { root, baseline } = fixture({ "pmis/apps/api/src/a.ts": 500 }, { "pmis/apps/api/src/a.ts": 2000 });
  const r = run(root, baseline); assert.equal(r.code, 1); assert.match(r.out, /stale baseline/);
  rmSync(root, { recursive: true, force: true });
});
