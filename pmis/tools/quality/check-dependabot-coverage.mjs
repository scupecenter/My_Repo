// Dependabot coverage gate (ARCH46-20261221-39), no dependencies.
// Fragmented dependencies stay fragmented when a new package directory is added
// without an update entry: this gate fails when
//   1. a package.json in the repository is not covered by an npm entry in
//      .github/dependabot.yml, or its directory has no package-lock.json
//      (one lockfile per package, so updates are reproducible and reviewable);
//   2. a Dockerfile directory is not covered by a docker entry;
//   3. a Gradle build directory (build.gradle) is not covered by a gradle entry;
//   4. a dependabot entry points at a directory that does not exist.
// Run from the repository root: node pmis/tools/quality/check-dependabot-coverage.mjs [root]
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const root = process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
let failures = 0;
const fail = (msg) => { failures += 1; console.error(`FAIL ${msg}`); };

const yml = readFileSync(join(root, ".github/dependabot.yml"), "utf8");
const entries = [];
let current = null;
for (const line of yml.split("\n")) {
  const eco = line.match(/^\s*-\s*package-ecosystem:\s*(\S+)\s*$/);
  if (eco) { current = { ecosystem: eco[1], directory: null }; entries.push(current); continue; }
  const dir = line.match(/^\s*directory:\s*(\S+)\s*$/);
  if (dir && current) current.directory = dir[1].replace(/^\//, "");
}
const covered = (ecosystem, dir) =>
  entries.some((e) => e.ecosystem === ecosystem && (e.directory === dir || dir.startsWith(`${e.directory}/`)));
for (const e of entries) {
  if (!e.directory) fail(`dependabot ${e.ecosystem} entry has no directory`);
  else if (e.directory !== "" && !existsSync(join(root, e.directory))) {
    fail(`dependabot ${e.ecosystem} directory does not exist: /${e.directory}`);
  }
}

const skip = new Set(["node_modules", ".git", "dist", "coverage"]);
const found = { npm: [], docker: [], gradle: [] };
const walk = (dir) => {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) { if (!skip.has(e.name)) walk(join(dir, e.name)); continue; }
    const rel = relative(root, dir);
    if (e.name === "package.json") found.npm.push(rel);
    else if (e.name.startsWith("Dockerfile")) found.docker.push(rel);
    else if (e.name === "build.gradle" || e.name === "build.gradle.kts") found.gradle.push(rel);
  }
};
walk(root);
for (const kind of Object.keys(found)) found[kind] = [...new Set(found[kind])].sort();

for (const dir of found.npm) {
  if (!covered("npm", dir)) fail(`package.json not covered by dependabot npm: ${dir}`);
  if (!existsSync(join(root, dir, "package-lock.json"))) fail(`npm package without package-lock.json: ${dir}`);
}
for (const dir of found.docker) if (!covered("docker", dir)) fail(`Dockerfile not covered by dependabot docker: ${dir}`);
for (const dir of found.gradle) if (!covered("gradle", dir)) fail(`Gradle build not covered by dependabot gradle: ${dir}`);

console.log(`dependabot entries: ${entries.length}; npm packages: ${found.npm.length}; docker dirs: ${found.docker.length}; gradle dirs: ${found.gradle.length}`);
if (failures > 0) { console.error(`dependabot coverage gate: ${failures} failure(s)`); process.exit(1); }
console.log("dependabot coverage gate: ok");
