#!/usr/bin/env node
// Migration collision check (P-27): finds open PRs whose migrations collide with main or with each other,
// by number AND by table/feature name. A number collision fails the replay; a name/table collision (same
// migration name or same CREATE TABLE under different numbers, e.g. 1839_report_deliveries vs
// 8401_report_deliveries) means duplicate or stacked work that also breaks the replay on merge.
// Needs: git remote "origin", gh CLI authenticated for the open-PR list. Reads only; never writes.
// Usage:
//   node scripts/check-migration-collisions.mjs             report for every open PR vs main and each other
//   node scripts/check-migration-collisions.mjs --pr 3346   report for one PR only (run this on every PR)
//   node scripts/check-migration-collisions.mjs --free      lowest free 4-digit numbers (main + all open PRs)
//   node scripts/check-migration-collisions.mjs --json      machine-readable report
// Exit code 1 when a hard collision (number or CREATE TABLE) is found, so CI can gate on it later; 0 otherwise.
import { readdirSync, readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const MIG_DIR = 'apps/api/prisma/migrations';
const PATHSPECS = [MIG_DIR, 'db/sql'];
const MIG_RE = /(?:^|\/)(?:migrations\/)?(\d{4})_([a-z0-9_]+?)(?:\/migration)?\.sql$/i;

const strip = (sql) => sql.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/--[^\n]*/g, ' ');
const tablesOf = (sql) => {
  const s = strip(sql);
  const created = new Set(), altered = new Set();
  for (const m of s.matchAll(/\bCREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(?:public\.)?([a-z_0-9]+)/gi)) created.add(m[1].toLowerCase());
  for (const m of s.matchAll(/\bALTER\s+TABLE\s+(?:ONLY\s+)?(?:IF\s+EXISTS\s+)?(?:public\.)?([a-z_0-9]+)/gi)) altered.add(m[1].toLowerCase());
  return { created: [...created].sort(), altered: [...altered].sort() };
};
const git = (args) => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).trim();

export function scanMain() {
  const dir = join(root, MIG_DIR);
  return readdirSync(dir).filter((d) => /^\d{4}_/.test(d)).sort().map((d) => {
    let sql = '';
    try { sql = readFileSync(join(dir, d, 'migration.sql'), 'utf8'); } catch { /* mirrorless or dirless */ }
    const [, num, name] = d.match(/^(\d{4})_(.+)$/) ?? [];
    return { num, name, md5: createHash('md5').update(sql).digest('hex'), ...tablesOf(sql) };
  });
}

function openPrs() {
  const prs = [];
  for (let page = 1; page <= 20; page++) {
    const out = execFileSync('gh', ['api', `repos/{owner}/{repo}/pulls?state=open&per_page=100&page=${page}`], { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
    const batch = JSON.parse(out);
    if (!batch.length) break;
    for (const p of batch) prs.push({ number: p.number, title: p.title, head: p.head.sha, branch: p.head.ref });
  }
  return prs;
}

function scanPr(pr) {
  const ref = `refs/remotes/prscan/${pr.number}`;
  let diff;
  try { diff = git(['diff', 'origin/main...' + ref, '--name-only', '--', ...PATHSPECS]); }
  catch { return { ...pr, migrations: [], error: 'head not fetched' }; }
  const migrations = [];
  for (const line of diff.split('\n').filter(Boolean)) {
    const m = line.match(MIG_RE);
    if (!m || !line.includes('migrations/')) continue; // mirrors fold into the same entry via their prisma twin
    let sql = '';
    try { sql = git(['show', `${ref}:${line}`]); } catch { continue; }
    migrations.push({ num: m[1], name: m[2].toLowerCase(), md5: createHash('md5').update(sql).digest('hex'), ...tablesOf(sql) });
  }
  return { ...pr, migrations: migrations.sort((a, b) => a.num.localeCompare(b.num)) };
}

export function report(main, prs) {
  const hard = [], warn = [];
  // A PR migration that is byte-identical to one already on main is merged history, not a collision
  // (git merges it cleanly and the replay never applies it twice).
  const onMain = new Set(main.map((m) => `${m.num}|${m.name}|${m.md5}`));
  for (const pr of prs) pr.migrations = pr.migrations.filter((m) => !onMain.has(`${m.num}|${m.name}|${m.md5}`));
  const byNum = new Map(), byName = new Map(), byCreate = new Map(), byAlter = new Map();
  const add = (map, key, val) => { if (!map.has(key)) map.set(key, []); map.get(key).push(val); };
  for (const m of main) {
    add(byNum, m.num, { where: 'main', ...m });
    add(byName, m.name, { where: 'main', ...m });
    for (const t of m.created) add(byCreate, t, { where: 'main', ...m });
    for (const t of m.altered) add(byAlter, t, { where: 'main', ...m });
  }
  for (const pr of prs) for (const m of pr.migrations) {
    const at = `#${pr.number} ${m.num}_${m.name}`;
    add(byNum, m.num, { where: at, md5: m.md5, ...m });
    add(byName, m.name, { where: at, ...m });
    for (const t of m.created) add(byCreate, t, { where: at, ...m });
    for (const t of m.altered) add(byAlter, t, { where: at, ...m });
  }
  for (const [num, hits] of byNum) {
    if (hits.length < 2) continue;
    const identical = new Set(hits.map((h) => h.md5).filter(Boolean)).size === 1 && hits.every((h) => h.md5);
    (identical ? warn : hard).push({ kind: identical ? 'number-stacked-identical' : 'number', key: num, hits: hits.map((h) => h.where) });
  }
  for (const [name, hits] of byName) {
    const nums = new Set(hits.map((h) => h.num));
    if (hits.length > 1 && nums.size > 1) warn.push({ kind: 'name-different-number', key: name, hits: hits.map((h) => h.where) });
  }
  for (const [t, hits] of byCreate) if (hits.length > 1) hard.push({ kind: 'create-table', key: t, hits: hits.map((h) => h.where) });
  for (const [t, hits] of byAlter) {
    const prHits = hits.filter((h) => h.where !== 'main');
    const prNums = new Set(prHits.map((h) => h.where.split(' ')[0]));
    if (prNums.size > 1) warn.push({ kind: 'alter-table-overlap', key: t, hits: hits.map((h) => h.where) });
  }
  return { hard: hard.sort((a, b) => a.key.localeCompare(b.key)), warn: warn.sort((a, b) => a.key.localeCompare(b.key)) };
}

export function freeNumbers(main, prs, from = 8000, to = 9999, count = 10) {
  const used = new Set(main.map((m) => Number(m.num)));
  for (const pr of prs) for (const m of pr.migrations) used.add(Number(m.num));
  const free = [];
  for (let n = from; n <= to && free.length < count; n++) if (!used.has(n)) free.push(n);
  return free;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const json = args.includes('--json');
  const only = (() => { const i = args.indexOf('--pr'); return i >= 0 ? Number(args[i + 1]) : null; })();
  console.error('reading open PRs from GitHub and fetching heads (one fetch, may take a moment)...');
  let prs = openPrs();
  if (only != null) prs = prs.filter((p) => p.number === only);
  if (!prs.length) { console.error('no matching open PR'); process.exit(2); }
  git(['fetch', 'origin', ...prs.map((p) => `+refs/pull/${p.number}/head:refs/remotes/prscan/${p.number}`)]);
  const main = scanMain();
  const scanned = prs.map(scanPr).filter((p) => only != null || p.migrations.length > 0 || p.error);
  if (args.includes('--free')) {
    const free = freeNumbers(main, prs.map((p) => (p.migrations ? p : scanPr(p))));
    console.log(`lowest free numbers (main + ${prs.length} open PRs): ${free.join(', ')}`);
    process.exit(0);
  }
  const { hard, warn } = report(main, scanned);
  if (json) console.log(JSON.stringify({ prs: scanned.map(({ number, title, migrations, error }) => ({ number, title, migrations: migrations.map(({ num, name, created }) => ({ num, name, created })), error })), hard, warn }, null, 2));
  else {
    console.log(`scanned ${scanned.length} open PR(s) with migrations vs main (${main.length} migrations)\n`);
    for (const p of scanned) console.log(`  #${p.number}: ${p.error ?? (p.migrations.map((m) => `${m.num}_${m.name}`).join(', ') || 'no migration changes')}`);
    console.log(`\nHARD collisions (break the replay on merge): ${hard.length}`);
    for (const h of hard) console.log(`  ${h.kind}: ${h.key}\n    ${h.hits.join('\n    ')}`);
    console.log(`\nWarnings (duplicate names / stacked identical numbers / shared ALTER targets): ${warn.length}`);
    for (const w of warn) console.log(`  ${w.kind}: ${w.key}\n    ${w.hits.join('\n    ')}`);
    if (!hard.length && !warn.length) console.log('  none');
  }
  process.exit(hard.length ? 1 : 0);
}
