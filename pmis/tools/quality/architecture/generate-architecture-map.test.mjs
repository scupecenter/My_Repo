// ARCH46-46: the ARCHITECTURE.md module map is generated from the code and
// drift-checked. Fixture tree in a temp dir; the generator is run as a child
// process, asserting generation, idempotence, drift failure and repair.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, cpSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));

function fixture() {
  const root = mkdtempSync(join(tmpdir(), "archmap-"));
  const put = (p, c = "x") => { mkdirSync(join(root, dirname(p)), { recursive: true }); writeFileSync(join(root, p), c); };
  put("pmis/apps/api/src/integrations/erp.controller.ts");
  put("pmis/apps/api/src/integrations/erp.service.ts");
  put("pmis/apps/api/src/integrations/resilience.ts");
  put("pmis/apps/api/src/sites/sites.controller.ts");
  put("pmis/apps/api/test/integration-resilience.test.ts");
  put("pmis/apps/web/src/pages/Home.tsx");
  put("pmis/apps/api/prisma/migrations/0001_init/migration.sql");
  put("pmis/db/sql/0001_init.sql");
  put("ARCHITECTURE.md", "# Architecture\n\n## 4. Modules of the API\n\nHand text stays.\n\n## 5. The data model\n");
  cpSync(join(here, "generate-architecture-map.mjs"), join(root, "generate-architecture-map.mjs"));
  return root;
}
function run(root, args = []) {
  try {
    return { code: 0, out: execFileSync("node", [join(root, "generate-architecture-map.mjs"), "--root", root, ...args], { encoding: "utf8" }) };
  } catch (e) {
    return { code: e.status, out: `${e.stdout ?? ""}${e.stderr ?? ""}` };
  }
}

test("generates the module map from code, keeps hand text, is idempotent, check passes", () => {
  const root = fixture();
  assert.equal(run(root).code, 0);
  const md = readFileSync(join(root, "ARCHITECTURE.md"), "utf8");
  assert.ok(md.includes("Hand text stays."));
  assert.ok(md.includes("<!-- architecture-map:start -->"));
  assert.ok(md.includes("| `integrations` | 3 | 1 | 1 |"));
  assert.ok(md.includes("| `sites` | 1 | 1 | 0 |"));
  assert.ok(md.includes("2 API module folders"));
  assert.equal(run(root, ["--check"]).code, 0);
  assert.equal(run(root).code, 0);
  assert.equal(readFileSync(join(root, "ARCHITECTURE.md"), "utf8"), md);
});

test("drift fails the check and regeneration repairs it (new module, stale hand edit)", () => {
  const root = fixture();
  assert.equal(run(root).code, 0);
  mkdirSync(join(root, "pmis/apps/api/src/reports"), { recursive: true });
  writeFileSync(join(root, "pmis/apps/api/src/reports/reports.service.ts"), "x");
  const drift = run(root, ["--check"]);
  assert.equal(drift.code, 1);
  assert.ok(drift.out.includes("drift"));
  assert.equal(run(root).code, 0);
  assert.ok(readFileSync(join(root, "ARCHITECTURE.md"), "utf8").includes("| `reports` | 1 | 0 | 1 |"));
  assert.equal(run(root, ["--check"]).code, 0);
  // a hand edit inside the generated block is drift too, never silently kept
  const p = join(root, "ARCHITECTURE.md");
  writeFileSync(p, readFileSync(p, "utf8").replace("| `reports` | 1 |", "| `reports` | 99 |"));
  assert.equal(run(root, ["--check"]).code, 1);
});

test("missing markers are inserted once under section 4, never duplicated", () => {
  const root = fixture();
  run(root); run(root);
  const md = readFileSync(join(root, "ARCHITECTURE.md"), "utf8");
  assert.equal(md.split("architecture-map:start").length - 1, 1);
  assert.ok(md.indexOf("architecture-map:start") > md.indexOf("## 4."));
  assert.ok(md.indexOf("architecture-map:start") < md.indexOf("## 5."));
});
