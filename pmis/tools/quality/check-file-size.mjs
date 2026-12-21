// Giant-file ratchet gate (ARCH46-20261221-37), no dependencies.
// A source file over the threshold is a module that stopped being reviewable.
// Existing giants are listed in file-size-baseline.json with their measured
// size: a listed file may only shrink, a new file over the threshold fails,
// and a baseline entry whose file dropped under the threshold (or is gone)
// fails until the entry is removed in the same change. Split by module
// boundary with behaviour-preserving tests, as settingsWhereUsed was split
// into settingsWhereUsedParts/; never raise a baseline size to make a run pass.
// Generated and data trees are excluded (schema.d.ts, mocks, i18n catalogues).
// Run from the repository root: node pmis/tools/quality/check-file-size.mjs [root] [baseline]
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const root = process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const baselinePath = process.argv[3] ?? join(dirname(fileURLToPath(import.meta.url)), "file-size-baseline.json");
const baseline = JSON.parse(readFileSync(baselinePath, "utf8"));
const threshold = baseline.thresholdBytes;
let failures = 0;
const fail = (msg) => { failures += 1; console.error(`FAIL ${msg}`); };

const trees = ["pmis/apps/api/src", "pmis/apps/web/src", "pmis/apps/connectmobile/src"];
const excluded = /(^|\/)(mocks|i18n|generated)\/|schema\.d\.ts$/;
const sizes = new Map();
const walk = (dir) => {
  if (!existsSync(dir)) return;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) { if (e.name !== "node_modules") walk(p); continue; }
    if (!/\.(ts|tsx)$/.test(e.name)) continue;
    const rel = relative(root, p);
    if (excluded.test(rel)) continue;
    sizes.set(rel, statSync(p).size);
  }
};
for (const t of trees) walk(join(root, t));

let giants = 0;
for (const [path, size] of [...sizes].sort()) {
  if (size <= threshold) continue;
  giants += 1;
  const allowed = baseline.files[path];
  if (allowed === undefined) fail(`new giant file over ${threshold} bytes: ${path} (${size}) — split it by module boundary`);
  else if (size > allowed) fail(`giant file grew: ${path} ${allowed} -> ${size} bytes — shrink or split it, never raise the baseline`);
}
for (const [path, allowed] of Object.entries(baseline.files)) {
  const size = sizes.get(path);
  if (size === undefined) fail(`stale baseline entry (file gone; remove it): ${path}`);
  else if (size <= threshold) fail(`stale baseline entry (file now ${size} bytes, under the threshold; remove it): ${path}`);
  else if (size < allowed) console.log(`shrunk: ${path} ${allowed} -> ${size} bytes (lower the baseline in this change)`);
}
console.log(`source files over ${threshold} bytes: ${giants}; baseline entries: ${Object.keys(baseline.files).length}`);
if (failures > 0) { console.error(`file-size gate: ${failures} failure(s)`); process.exit(1); }
console.log("file-size gate: ok");
