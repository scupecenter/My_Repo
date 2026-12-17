#!/usr/bin/env node
// LH-6: the CI guard for the cross-register read-visibility rule. It reads the API source, lists every method that reads
// register_records (or a register-record view) and how that method limits what the caller may read. It changes nothing.
// Default: report only, exit 0. --strict: exit 1 when a method has no visible limit and is not on the baseline, or when a
// baseline entry is stale (the method gained a limit or disappeared) so the baseline cannot silently rot.
// --update-baseline rewrites the baseline from the current unlimited list, keeping the recorded reason of entries that
// stay; a new entry is written with an empty reason and --strict then fails until a person writes why it is safe.
// The baseline entries are {key, reason}: every method without a visible in-method limit carries its proof (admin-only
// caller, by-id read of an already-checked row, SQL fragment whose callers add the region condition, ...). RLS on
// register_records (policy rls_select, app_region_read) applies underneath every read either way.
// Test hooks: --root=<dir> and --baseline=<file> point the guard at a synthetic tree (test-check-register-visibility.mjs).
import { readdirSync, readFileSync, statSync, existsSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';

const arg = (name, fallback) => {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : fallback;
};
const ROOT = arg('root', new URL('../apps/api/src', import.meta.url).pathname);
const BASELINE = arg('baseline', new URL('./register-visibility-baseline.json', import.meta.url).pathname);
const strict = process.argv.includes('--strict');
const update = process.argv.includes('--update-baseline');

const files = [];
(function walk(d) { for (const f of readdirSync(d)) { const p = join(d, f); statSync(p).isDirectory() ? walk(p) : p.endsWith('.ts') && !p.endsWith('.spec.ts') && files.push(p); } })(ROOT);

const READS = /\b(FROM|JOIN)\s+(?:public\.)?(register_records|register_record_[a-z_]+)\b/i;
// How a method limits the read, by what it contains. The first group is a visible region limit in the method itself;
// helper_filter is a region condition built by a named helper and interpolated into the query (finance vis(),
// dashboard regionOf(), registers visibility(), entity-related regionAllows(), access.regions() grant checks);
// admin_only and caller_guard are rights checks in the method (requireAdmin, rowFor's requireRegions) whose region
// scope is decided there. view_right alone does not limit regions and does not clear a method.
const LIMITS = [
  ['module_regions', /requireRegions\(/],
  ['region_filter', /\bis_global\b[^\n]*region_id|region_id\s*=\s*ANY\(|\bregionScope\(|\bregionVisibility\(/],
  ['rls_helper', /app_region_read\(/],
  ['helper_filter', /\bthis\.vis\(|\bregionOf\(|\bthis\.visibility\(|\bregionAllows\(|\.regions\(/],
  ['admin_only', /requireAdmin\(/],
  ['caller_guard', /\browFor\(/],
  ['view_right', /\b(requireView|requireModule|hasRight|can\()\w*/],
];
const CLEARING = new Set(['module_regions', 'region_filter', 'rls_helper', 'helper_filter', 'admin_only', 'caller_guard']);

// Comments are not reads: a doc comment that says "read inline from register_records" used to count as a reading
// method (dashboard-extras kpiValuesForJob). Strip block comments and whole-line // comments before scanning;
// SQL inside template strings is untouched.
const stripComments = (text) => text
  .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
  .split('\n')
  .map((ln) => (/^\s*\/\//.test(ln) ? '' : ln))
  .join('\n');

const methodStart = /^ {2}(?:(?:public|private|protected)\s+)?(?:async\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*(?:<[^>]*>)?\(/;
const rows = [];
for (const file of files) {
  const lines = stripComments(readFileSync(file, 'utf8')).split('\n');
  let name = '(top level)', start = 0, buf = [];
  const flush = () => {
    const text = buf.join('\n');
    const m = READS.exec(text);
    if (m) {
      const limits = LIMITS.filter(([, re]) => re.test(text)).map(([k]) => k);
      rows.push({ file: relative(ROOT, file), method: name, line: start + 1, reads: m[2], limits });
    }
  };
  lines.forEach((ln, i) => {
    const m = methodStart.exec(ln);
    if (m && !/^ {2}(if|for|while|switch|return|catch)\b/.test(ln)) { flush(); name = m[1]; start = i; buf = []; }
    buf.push(ln);
  });
  flush();
}

const key = (r) => `${r.file}#${r.method}`;
const unlimited = rows.filter((r) => !r.limits.some((l) => CLEARING.has(l)));
const kinds = new Map();
for (const r of rows) { const k = r.limits.slice().sort().join('+') || 'none'; kinds.set(k, [...(kinds.get(k) ?? []), r]); }

const readBaseline = () => {
  if (!existsSync(BASELINE)) return [];
  const raw = JSON.parse(readFileSync(BASELINE, 'utf8'));
  // Older baselines were a plain list of keys; read them as entries without a recorded reason.
  return raw.map((e) => (typeof e === 'string' ? { key: e, reason: '' } : e));
};
const baseline = readBaseline();
const known = new Map(baseline.map((e) => [e.key, e.reason ?? '']));

console.log(`register read-visibility guard: ${rows.length} reading methods in ${new Set(rows.map((r) => r.file)).size} files`);
for (const [k, list] of [...kinds].sort((a, b) => b[1].length - a[1].length)) {
  console.log(`\n  ${k}: ${list.length}`);
  if (k.includes('module_regions') && !strict) continue;
  for (const r of list) console.log(`    ${r.file}:${r.line} ${r.method} (${r.reads})`);
}
console.log(`\nwithout a visible region limit in the method (RLS on register_records still applies): ${unlimited.length}`);
for (const r of unlimited) {
  const reason = known.get(key(r));
  console.log(`    ${key(r)}${reason ? ` -- ${reason}` : ' -- NOT ON BASELINE'}`);
}

if (update) {
  const next = unlimited.map((r) => ({ key: key(r), reason: known.get(key(r)) ?? '' })).sort((a, b) => a.key.localeCompare(b.key));
  writeFileSync(BASELINE, JSON.stringify(next, null, 2) + '\n');
  console.log(`baseline written: ${next.length}`);
}
if (strict) {
  let failed = false;
  const fresh = unlimited.filter((r) => !known.has(key(r)));
  if (fresh.length) { failed = true; console.log(`\nNEW methods without a visible limit: ${fresh.length}`); for (const r of fresh) console.log(`    ${key(r)}`); }
  const noReason = baseline.filter((e) => !String(e.reason ?? '').trim());
  if (noReason.length) { failed = true; console.log(`\nBaseline entries without a recorded reason: ${noReason.length}`); for (const e of noReason) console.log(`    ${e.key}`); }
  const current = new Set(unlimited.map(key));
  const stale = baseline.filter((e) => !current.has(e.key));
  if (stale.length) { failed = true; console.log(`\nStale baseline entries (method gained a limit or disappeared; run --update-baseline): ${stale.length}`); for (const e of stale) console.log(`    ${e.key}`); }
  if (failed) process.exit(1);
  console.log('\nstrict: every method without a visible limit is on the baseline with a recorded reason, and no entry is stale');
}
