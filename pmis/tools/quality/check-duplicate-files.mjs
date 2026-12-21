// Exact-duplicate gate (ARCH46-20261221-38), no dependencies.
// Dead and duplicated code grows back one copy at a time. The architecture-docs
// gate already forbids identical .ts/.tsx inside api/src and web/src; this gate
// covers every source tree (api, web, connectmobile, the contracts package and
// the tools) and .css/.mjs too. The only allowed identical groups are the
// declared mirrors in duplicate-files-allowlist.json (the contracts shared
// twins, whose API source is canonical and whose drift the architecture gate
// already fails, and the design tokens copy). An allowlist group that is no
// longer identical, or whose files are gone, also fails: the list only shrinks.
// Run from the repository root: node pmis/tools/quality/check-duplicate-files.mjs [root]
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const root = process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const allowlistPath = process.argv[3] ?? join(dirname(fileURLToPath(import.meta.url)), "duplicate-files-allowlist.json");
let failures = 0;
const fail = (msg) => { failures += 1; console.error(`FAIL ${msg}`); };

const trees = [
  "pmis/apps/api/src", "pmis/apps/web/src", "pmis/apps/connectmobile/src",
  "pmis/packages/contracts/src", "pmis/tools/quality", "pmis/tools/depgraph",
  "pmis/design",
];
const byHash = new Map();
const walk = (dir) => {
  if (!existsSync(dir)) return;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) { if (e.name !== "node_modules") walk(p); continue; }
    if (!/\.(ts|tsx|css|mjs)$/.test(e.name)) continue;
    const body = readFileSync(p);
    if (body.length < 200) continue;
    const hash = createHash("sha256").update(body).digest("hex");
    byHash.set(hash, [...(byHash.get(hash) ?? []), relative(root, p)].sort());
  }
};
for (const t of trees) walk(join(root, t));
const duplicateGroups = [...byHash.values()].filter((g) => g.length > 1);

const allowlist = JSON.parse(readFileSync(allowlistPath, "utf8")).groups;
const key = (g) => [...g].sort().join("\n");
const allowed = new Map(allowlist.map((g) => [key(g.files), g]));
for (const group of duplicateGroups) {
  if (!allowed.has(key(group))) fail(`identical files not in the allowlist: ${group.join(" = ")}`);
}
const actual = new Set(duplicateGroups.map(key));
for (const g of allowlist) {
  if (!actual.has(key(g.files))) fail(`stale allowlist group (no longer identical or gone; remove it): ${g.files.join(" = ")}`);
}
console.log(`identical groups: ${duplicateGroups.length}; allowlisted mirrors: ${allowlist.length}`);
if (failures > 0) { console.error(`duplicate-files gate: ${failures} failure(s)`); process.exit(1); }
console.log("duplicate-files gate: ok");
