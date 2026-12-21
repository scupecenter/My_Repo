// Architecture map generator + drift check (ARCH46-46), no dependencies.
//
// ARCHITECTURE.md section 4 listed API modules by hand and went stale (it
// named roughly half the folders). The module inventory is now generated
// from the code between the architecture-map markers and checked for drift:
//   node generate-architecture-map.mjs           regenerate the marked block
//   node generate-architecture-map.mjs --check   exit 1 if the block drifts
//   node generate-architecture-map.mjs --root <dir> [--check]
// Hand-written text outside the markers is never touched. The generated
// block covers the merged code in this tree only; the merged-only diagram
// (merged-system.md) and the whole-system diagram with every component
// tagged merged/open carrier (full-system.md) are generated separately by
// generate-diagrams.mjs and checked by the architecture-diagrams workflow.
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const args = process.argv.slice(2);
const check = args.includes("--check");
const rootArg = args.indexOf("--root");
const root = rootArg >= 0 ? args[rootArg + 1] : join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..");

const START = "<!-- architecture-map:start -->";
const END = "<!-- architecture-map:end -->";

function walkFiles(dir) {
  if (!existsSync(dir)) return [];
  const out = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...walkFiles(p));
    else out.push(p);
  }
  return out;
}
const count = (dir, pred) => walkFiles(dir).filter(pred).length;
const dirs = (dir) => (existsSync(dir)
  ? readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort()
  : []);

function renderMap() {
  const apiSrc = join(root, "pmis/apps/api/src");
  const modules = dirs(apiSrc).map((name) => {
    const files = walkFiles(join(apiSrc, name)).filter((f) => /\.tsx?$/.test(f));
    return {
      name,
      files: files.length,
      controllers: files.filter((f) => f.endsWith(".controller.ts")).length,
      services: files.filter((f) => f.endsWith(".service.ts")).length,
    };
  });
  const migrations = dirs(join(root, "pmis/apps/api/prisma/migrations")).filter((d) => /^[0-9]/.test(d)).length;
  const mirrors = existsSync(join(root, "pmis/db/sql"))
    ? readdirSync(join(root, "pmis/db/sql")).filter((f) => /^[0-9].*\.sql$/.test(f)).length
    : 0;
  const apiTests = count(join(root, "pmis/apps/api/test"), (f) => /test\.ts$/.test(f));
  const webPages = existsSync(join(root, "pmis/apps/web/src/pages"))
    ? readdirSync(join(root, "pmis/apps/web/src/pages")).length
    : 0;
  const lines = [
    START,
    "",
    `Generated from the code by \`pmis/tools/quality/architecture/generate-architecture-map.mjs\` — do not edit by hand; run it and commit the result. Drift fails \`--check\` in CI. ${modules.length} API module folders, ${migrations} migrations, ${mirrors} SQL mirrors, ${webPages} web page entries, ${apiTests} API test files.`,
    "",
    "| API module folder | TypeScript files | Controllers | Services |",
    "|---|---:|---:|---:|",
    ...modules.map((m) => `| \`${m.name}\` | ${m.files} | ${m.controllers} | ${m.services} |`),
    "",
    END,
  ];
  return lines.join("\n");
}

const archPath = join(root, "ARCHITECTURE.md");
const current = readFileSync(archPath, "utf8");
const block = renderMap();
let next;
if (current.includes(START) && current.includes(END)) {
  next = current.replace(new RegExp(`${START}[\\s\\S]*?${END}`), block);
} else {
  const anchor = current.indexOf("\n## 5.");
  if (anchor < 0) {
    console.error("ARCHITECTURE.md has no section 5 anchor for the generated map");
    process.exit(1);
  }
  next = `${current.slice(0, anchor)}\n${block}\n${current.slice(anchor)}`;
}

if (check) {
  if (next !== current) {
    console.error("architecture map drift: ARCHITECTURE.md generated block does not match the code; run node pmis/tools/quality/architecture/generate-architecture-map.mjs");
    process.exit(1);
  }
  console.log("architecture map: ok (no drift)");
} else {
  if (next !== current) writeFileSync(archPath, next);
  console.log(`architecture map: ${next === current ? "already current" : "regenerated"}`);
}
