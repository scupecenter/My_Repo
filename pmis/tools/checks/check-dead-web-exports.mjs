// C-02 item 5: dead web exports guard. An exported name of apps/web/src with no reference in
// any other file is a dead export (the pattern the C-02 phase-3 cleanup removes). The cleanup
// PRs shrink the baseline; this guard fails CI on a NEW dead export, so the count only goes
// down. Baseline: tools/checks/dead-web-exports-baseline.txt (rows "file:name").
// Word-exact matching, as the phase-3 removals were proven: an identifier used only inside its
// own module still counts as a dead export (the export is what nothing consumes).
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const src = join(root, 'apps', 'web', 'src');
const baselinePath = join(root, 'tools', 'checks', 'dead-web-exports-baseline.txt');
const record = process.argv.includes('--record');

const files = [];
const walk = (d) => {
  for (const e of readdirSync(d, { withFileTypes: true })) {
    const p = join(d, e.name);
    if (e.isDirectory()) walk(p);
    else if (/\.(ts|tsx)$/.test(e.name)) files.push(p);
  }
};
walk(src);

const words = new Map(); // file -> Set of identifiers
const exportsOf = new Map(); // file -> [names]
const decl = /export\s+(?:async\s+)?(?:const|function|class|let|var|type|interface|enum)\s+([A-Za-z_$][\w$]*)/g;
const braces = /export\s*\{([^}]*)\}/g;
for (const f of files) {
  const text = readFileSync(f, 'utf8');
  words.set(f, new Set(text.match(/[A-Za-z_$][\w$]*/g) ?? []));
  const names = [];
  for (const m of text.matchAll(decl)) names.push(m[1]);
  for (const m of text.matchAll(braces))
    for (const part of m[1].split(',')) {
      const name = part.trim().split(/\s+as\s+/).pop()?.trim();
      if (name && /^[\w$]+$/.test(name)) names.push(name);
    }
  exportsOf.set(f, names);
}

const dead = [];
for (const [f, names] of exportsOf) {
  for (const n of names) {
    let used = false;
    for (const [g, set] of words) {
      if (g !== f && set.has(n)) { used = true; break; }
    }
    if (!used) dead.push(`${relative(root, f)}:${n}`);
  }
}
dead.sort();

if (record) {
  writeFileSync(baselinePath, dead.join('\n') + '\n');
  console.log(`baseline recorded: ${dead.length} dead exports`);
  process.exit(0);
}
const baseline = new Set(readFileSync(baselinePath, 'utf8').split('\n').filter(Boolean));
const fresh = dead.filter((d) => !baseline.has(d));
const cleaned = [...baseline].filter((b) => !dead.includes(b));
if (cleaned.length) {
  console.log('dead web exports: cleaned since the baseline (delete these rows):');
  cleaned.forEach((c) => console.log(`  ${c}`));
}
if (fresh.length) {
  console.log('NEW dead web exports (use them or do not export them):');
  fresh.forEach((d) => console.log(`  ${d}`));
  process.exit(1);
}
console.log(`dead web exports: ok (${dead.length} on the baseline, no new ones)`);
