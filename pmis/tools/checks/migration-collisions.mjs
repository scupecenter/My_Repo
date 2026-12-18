#!/usr/bin/env node
// Report-only: migration numbers that more than one change carries with different SQL, db/sql mirrors that drifted, and a serialize plan.
// Usage (from the repository root, refs already fetched):
//   node pmis/tools/checks/migration-collisions.mjs --base origin/main --refs refs/pr/1491,refs/pr/1815      (or --refs-file list.txt, one ref per line)
//   add --plan to print the renumber plan: the first ref of a contested number keeps it, the others move to free numbers above the highest used one, in ref order.
// It compares git blob ids, so it reads no file contents. It never writes, renames or pushes anything, and it is not part of CI.
// See docs/ops/migration-serialization.md.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const base = opt('--base', 'origin/main');
let refs = (opt('--refs', '') || '').split(',').filter(Boolean);
if (opt('--refs-file')) refs = refs.concat(readFileSync(opt('--refs-file'), 'utf8').split('\n').map((s) => s.trim()).filter(Boolean));
const plan = args.includes('--plan');
const MIG = 'pmis/apps/api/prisma/migrations/';
const MIRROR = 'pmis/db/sql/';
const git = (...a) => execFileSync('git', a, { encoding: 'utf8', maxBuffer: 1 << 29, stdio: ['ignore', 'pipe', 'ignore'] });
const numOf = (name) => Number(name.split('_')[0]);

// { dir -> blob id of migration.sql } of a ref
const migrations = (ref) => {
  const out = new Map();
  for (const line of git('ls-tree', '-r', `${ref}:${MIG}`).split('\n')) {
    const m = /^\d+ blob ([0-9a-f]+)\t(\d+_[^/]+)\/migration\.sql$/.exec(line);
    if (m) out.set(m[2], m[1]);
  }
  return out;
};
const baseMig = migrations(base);
const used = new Set([...baseMig.keys()].map(numOf));
const baseByNum = new Map([...baseMig].map(([d, h]) => [numOf(d), h]));

const carried = new Map(); // number -> [{ref, dir, hash}]
for (const ref of refs) {
  let mig;
  try { mig = migrations(ref); } catch { console.error(`skip ${ref}: not found`); continue; }
  for (const [dir, hash] of mig) {
    if (baseMig.has(dir)) continue; // already on the base
    const n = numOf(dir);
    if (!carried.has(n)) carried.set(n, []);
    carried.get(n).push({ ref, dir, hash });
    used.add(n);
  }
}

const collisions = [];
for (const [n, list] of [...carried].sort((a, b) => a[0] - b[0])) {
  const hashes = new Set(list.map((x) => x.hash));
  const onBase = baseByNum.has(n);
  if (hashes.size > 1 || onBase) collisions.push({ n, list, onBase });
}
console.log(`refs read: ${refs.length}; numbers carried: ${carried.size}; collisions (same number, different SQL or number already on ${base}): ${collisions.length}`);
for (const c of collisions) console.log(`  ${c.n}${c.onBase ? ' (also on base)' : ''}: ` + c.list.map((x) => `${x.ref}:${x.dir}:${x.hash.slice(0, 8)}`).join('  '));

// mirror drift on the base: a migration numbered 1291 or higher whose db/sql mirror is missing or differs (the rule of check-mirrors.sh)
const mirrors = new Map();
for (const line of git('ls-tree', '-r', `${base}:${MIRROR}`).split('\n')) {
  const m = /^\d+ blob ([0-9a-f]+)\t([^/]+\.sql)$/.exec(line);
  if (m) mirrors.set(m[2], m[1]);
}
let drift = 0;
for (const [d, h] of baseMig) {
  if (numOf(d) < 1291) continue;
  const m = `${numOf(d)}_${d.slice(d.indexOf('_') + 1)}.sql`;
  if (!mirrors.has(m)) { drift++; console.log(`  mirror missing: ${m}`); } else if (mirrors.get(m) !== h) { drift++; console.log(`  mirror differs: ${m}`); }
}
console.log(`mirror drift on ${base}: ${drift}`);

if (plan) {
  let next = Math.max(...used) + 1;
  console.log('\nRenumber plan (mirror renamed with it, header line and mirror text updated, cmp after):');
  for (const c of collisions) {
    const move = c.onBase ? c.list : c.list.slice(1);
    for (const x of move) {
      while (used.has(next)) next++;
      console.log(`  ${x.ref}: ${x.dir} -> ${String(next).padStart(4, '0')}_${x.dir.slice(x.dir.indexOf('_') + 1)}`);
      used.add(next); next++;
    }
  }
}
