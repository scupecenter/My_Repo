#!/usr/bin/env node
// Pre-merge check on migration numbers AND names (P-27). Report and exit code only: it changes no file and starts no check.
//   node pmis/tools/checks/check-migration-collisions.mjs [--base origin/main] [--dir pmis/apps/api/prisma/migrations]
// Run from the repository root. Every migration folder of this tree that is not identical to the base (same number, same name, same SQL bytes)
// is compared with the base:
//   number   same number, different name           -> two changes took one number
//   revision same number and name, different SQL    -> an applied migration was edited, or two revisions of one migration travel in two changes
//   name     same name, different number           -> the same migration renumbered or carried twice
// A number used twice inside this tree is also a failure. Known and accepted cases are listed in docs/ops/migration-collisions.md.
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const base = opt('--base', 'origin/main');
const dir = opt('--dir', 'pmis/apps/api/prisma/migrations');
const git = (...a) => execFileSync('git', a, { encoding: 'utf8', maxBuffer: 1 << 28 });
const split = (d) => { const m = /^(\d+)_(.+)$/.exec(d); return m ? { num: Number(m[1]), name: m[2], dir: d } : null; };

const local = readdirSync(dir).map(split).filter(Boolean).map((e) => {
  const f = join(dir, e.dir, 'migration.sql');
  return { ...e, sql: existsSync(f) ? readFileSync(f, 'utf8') : null };
});
const baseDirs = git('ls-tree', '--name-only', `${base}:${dir}`).split('\n').map(split).filter(Boolean);
const baseSql = (e) => { try { return git('show', `${base}:${dir}/${e.dir}/migration.sql`); } catch { return null; } };
const problems = [];

const seen = new Map();
for (const e of local) {
  if (seen.has(e.num)) problems.push(`number ${e.num} is used twice in this tree: ${seen.get(e.num)} and ${e.dir}`);
  else seen.set(e.num, e.dir);
}
const baseByNum = new Map(); const baseByName = new Map();
for (const b of baseDirs) { (baseByNum.get(b.num) ?? baseByNum.set(b.num, []).get(b.num)).push(b); baseByName.set(b.name, b); }
for (const e of local) {
  const sameNum = baseByNum.get(e.num) ?? [];
  if (sameNum.some((b) => b.name === e.name && baseSql(b) === e.sql)) continue; // identical to the base: not a change
  for (const b of sameNum) {
    if (b.name !== e.name) problems.push(`number: ${e.dir} here, ${b.dir} on ${base}`);
    else problems.push(`revision: ${e.dir} differs from ${base} (same number and name, other SQL)`);
  }
  const sameName = baseByName.get(e.name);
  if (sameName && sameName.num !== e.num) problems.push(`name: ${e.dir} here, ${sameName.dir} on ${base}`);
}
if (problems.length) { console.log(problems.join('\n')); console.log(`${problems.length} migration collision(s) against ${base}`); process.exit(1); }
console.log(`migration numbers and names ok against ${base}`);
