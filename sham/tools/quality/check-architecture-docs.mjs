// Architecture-docs gate (C4-20261215-21 and C4-20261215-22), no dependencies.
// Fails (exit 1) when any of these drifts:
//   1. An ADR file in sham/docs/adr is missing from the adr/README.md index,
//      or the index links a file that does not exist.
//   2. A top-level folder under sham/apps/api/src is not described in
//      api-folders.json (the C4 component inventory), or the inventory lists
//      a folder that no longer exists. A new folder is described in the same
//      pull request that adds it.
//   3. The ARCHITECTURE.md section 4 module table drifts from the
//      api-folders.json inventory (a module missing, listed twice, or not
//      in the inventory; the stated tracked-folder count must match too).
//   4. Two .ts/.tsx files under sham/apps/api/src or sham/apps/web/src are
//      byte-for-byte identical (200 bytes or more; small re-export shims are
//      exempt by size). Measured 2026-12-15: 0 identical groups on main and
//      on this carrier; the union-only copies (common/exif.ts in its rename
//      carrier, the stale-base pages/dashboardTabs.ts) never land as
//      duplicates because this gate is zero-baseline. Never raise it.
// Run from the repository root: node sham/tools/quality/check-architecture-docs.mjs
import { createHash } from "node:crypto";
import { closeSync, existsSync, fstatSync, openSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const root = process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
let failures = 0;
const fail = (msg) => { failures += 1; console.error(`FAIL ${msg}`); };

// 1. ADR index completeness.
const adrDir = join(root, "sham/docs/adr");
const adrFiles = readdirSync(adrDir).filter((f) => f.endsWith(".md") && f !== "README.md").sort();
const adrIndex = readFileSync(join(adrDir, "README.md"), "utf8");
for (const f of adrFiles) {
  if (!adrIndex.includes(`(${f})`)) fail(`ADR not indexed in sham/docs/adr/README.md: ${f}`);
}
for (const m of adrIndex.matchAll(/\]\(([^)]+\.md)\)/g)) {
  if (!existsSync(join(adrDir, m[1]))) fail(`ADR index links a missing file: ${m[1]}`);
}
console.log(`adr: ${adrFiles.length} records indexed`);

// 2. API folder inventory (described folders for the C4 model).
const apiSrc = join(root, "sham/apps/api/src");
const folders = readdirSync(apiSrc, { withFileTypes: true })
  .filter((e) => e.isDirectory()).map((e) => e.name).sort();
const inventory = JSON.parse(
  readFileSync(join(root, "sham/tools/quality/api-folders.json"), "utf8"),
).folders;
for (const f of folders) {
  if (!inventory.includes(f)) fail(`api folder not described in api-folders.json: ${f}`);
}
for (const f of inventory) {
  if (!folders.includes(f)) fail(`api-folders.json lists a missing folder: ${f}`);
}
console.log(`api folders: ${folders.length} described`);

// 3. ARCHITECTURE.md section 4 lists exactly the inventoried modules.
const arch = readFileSync(join(root, "ARCHITECTURE.md"), "utf8");
const section4 = arch.split("## 4. Modules of the API")[1]?.split("\n## 5.")[0] ?? "";
const listed = [...section4.matchAll(/^\| [^|]+ \| (.+) \|$/gm)]
  .flatMap((m) => [...m[1].matchAll(/`([^`]+)`/g)].map((x) => x[1]));
const listedSet = new Set(listed);
if (listed.length !== listedSet.size) fail(`ARCHITECTURE.md section 4 lists a module twice (${listed.length} entries, ${listedSet.size} unique)`);
for (const f of inventory) {
  if (!listedSet.has(f)) fail(`ARCHITECTURE.md section 4 does not list module: ${f}`);
}
for (const f of listedSet) {
  if (!inventory.includes(f)) fail(`ARCHITECTURE.md section 4 lists a non-module: ${f}`);
}
const stated = section4.match(/every one of the (\d+) tracked module folders/);
if (!stated || Number(stated[1]) !== inventory.length) {
  fail(`ARCHITECTURE.md section 4 tracked-folder count ${stated?.[1] ?? "missing"} != inventory ${inventory.length}`);
}
console.log(`architecture modules listed: ${listed.length}`);

// 4. Zero byte-identical TypeScript duplicates.
const byHash = new Map();
const walk = (dir) => {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) walk(p);
    else if (/\.(ts|tsx)$/.test(e.name) && e.isFile()) {
      // One descriptor: fstat and read the same open file, never stat-then-read by path.
      const fd = openSync(p, "r");
      try {
        if (fstatSync(fd).size < 200) continue;
        const hash = createHash("sha256").update(readFileSync(fd)).digest("hex");
        byHash.set(hash, [...(byHash.get(hash) ?? []), relative(root, p)]);
      } finally {
        closeSync(fd);
      }
    }
  }
};
walk(apiSrc);
walk(join(root, "sham/apps/web/src"));
let duplicateGroups = 0;
for (const files of byHash.values()) {
  if (files.length > 1) {
    duplicateGroups += 1;
    fail(`identical files: ${files.join(" = ")}`);
  }
}
console.log(`identical ts/tsx groups: ${duplicateGroups}`);

if (failures > 0) {
  console.error(`architecture-docs gate: ${failures} failure(s)`);
  process.exit(1);
}
console.log("architecture-docs gate: ok");
