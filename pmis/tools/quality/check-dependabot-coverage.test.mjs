// Fixture tests for check-dependabot-coverage.mjs (ARCH46-20261221-39).
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";

const script = join(dirname(fileURLToPath(import.meta.url)), "check-dependabot-coverage.mjs");
function fixture(dependabot, files) {
  const root = mkdtempSync(join(tmpdir(), "dep-cov-"));
  mkdirSync(join(root, ".github"), { recursive: true });
  writeFileSync(join(root, ".github/dependabot.yml"), dependabot);
  for (const [path, body] of Object.entries(files)) {
    mkdirSync(join(root, dirname(path)), { recursive: true });
    writeFileSync(join(root, path), body);
  }
  return root;
}
function run(root) {
  try { return { code: 0, out: execFileSync("node", [script, root], { encoding: "utf8" }) }; }
  catch (e) { return { code: e.status, out: `${e.stdout ?? ""}${e.stderr ?? ""}` }; }
}
const yml = (extra = "") => `version: 2\nupdates:\n  - package-ecosystem: npm\n    directory: /app\n${extra}`;
test("covered npm package with lockfile passes", () => {
  const root = fixture(yml(), { "app/package.json": "{}", "app/package-lock.json": "{}" });
  assert.equal(run(root).code, 0); rmSync(root, { recursive: true, force: true });
});
test("uncovered package.json fails", () => {
  const root = fixture(yml(), { "app/package.json": "{}", "app/package-lock.json": "{}", "other/package.json": "{}", "other/package-lock.json": "{}" });
  const r = run(root); assert.equal(r.code, 1); assert.match(r.out, /not covered by dependabot npm: other/);
  rmSync(root, { recursive: true, force: true });
});
test("npm package without lockfile fails", () => {
  const root = fixture(yml(), { "app/package.json": "{}" });
  const r = run(root); assert.equal(r.code, 1); assert.match(r.out, /without package-lock\.json: app/);
  rmSync(root, { recursive: true, force: true });
});
test("uncovered gradle and docker fail; covered pass", () => {
  const files = { "app/package.json": "{}", "app/package-lock.json": "{}", "android/build.gradle": "", "infra/Dockerfile.api": "" };
  const bad = fixture(yml(), files);
  const r = run(bad); assert.equal(r.code, 1); assert.match(r.out, /gradle: android/); assert.match(r.out, /docker: infra/);
  rmSync(bad, { recursive: true, force: true });
  const good = fixture(yml("  - package-ecosystem: gradle\n    directory: /android\n  - package-ecosystem: docker\n    directory: /infra\n"), files);
  assert.equal(run(good).code, 0); rmSync(good, { recursive: true, force: true });
});
test("dependabot entry for a missing directory fails", () => {
  const root = fixture(yml("  - package-ecosystem: npm\n    directory: /gone\n"), { "app/package.json": "{}", "app/package-lock.json": "{}" });
  const r = run(root); assert.equal(r.code, 1); assert.match(r.out, /does not exist: \/gone/);
  rmSync(root, { recursive: true, force: true });
});
