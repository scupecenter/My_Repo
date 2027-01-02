#!/usr/bin/env node
// LH-6 step 1: the CI guard for the cross-register read-visibility rule. REPORT ONLY: it reads the API source, lists every method that reads
// register_records (or a register-record view) and how that method limits what the caller may read, then prints the differences. It changes nothing
// and exits 0 unless run with --strict (then it exits 1 when a method has no visible limit and is not on the known list in the baseline file).
import { readdirSync, readFileSync, statSync, existsSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';

const ROOT = new URL('../apps/api/src', import.meta.url).pathname;
const BASELINE = new URL('./register-visibility-baseline.json', import.meta.url).pathname;
const strict = process.argv.includes('--strict');
const update = process.argv.includes('--update-baseline');

const files = [];
(function walk(d) { for (const f of readdirSync(d)) { const p = join(d, f); statSync(p).isDirectory() ? walk(p) : p.endsWith('.ts') && !p.endsWith('.spec.ts') && files.push(p); } })(ROOT);

const READS = /\b(FROM|JOIN)\s+(?:public\.)?(register_records|register_record_[a-z_]+)\b/i;
// how a method limits the read, by what it contains
const LIMITS = [
  ['module_regions', /requireRegions\(/],
  // PMO39: a read tied to one project the caller is a member of (membership probe
  // in the same unit) is limited at least as tightly as a region limit.
  ['project_scope', /project_members\b[^\n]*app_actor\(|assertAskProjectScope\(/],
  ['region_filter', /\bis_global\b[^\n]*region_id|region_id\s*=\s*ANY\(|\bregionScope\(|\bregionVisibility\(|this\.visibility\(/],
  ['rls_helper', /app_region_read\(/],
  ['view_right', /\b(requireView|requireModule|hasRight|can\()\w*/],
];

const methodStart = /^ {2}(?:(?:public|private|protected)\s+)?(?:async\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*(?:<[^>]*>)?\(/;
const rows = [];
for (const file of files) {
  const lines = readFileSync(file, 'utf8').split('\n');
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
const unlimited = rows.filter((r) => !r.limits.some((l) => l === 'module_regions' || l === 'region_filter' || l === 'rls_helper' || l === 'project_scope'));
const kinds = new Map();
for (const r of rows) { const k = r.limits.slice().sort().join('+') || 'none'; kinds.set(k, [...(kinds.get(k) ?? []), r]); }

console.log(`register read-visibility guard: ${rows.length} reading methods in ${new Set(rows.map((r) => r.file)).size} files`);
for (const [k, list] of [...kinds].sort((a, b) => b[1].length - a[1].length)) {
  console.log(`\n  ${k}: ${list.length}`);
  if (k.includes('module_regions') && !strict) continue;
  for (const r of list) console.log(`    ${r.file}:${r.line} ${r.method} (${r.reads})`);
}
console.log(`\nwithout a visible region limit in the method (RLS on register_records still applies): ${unlimited.length}`);

if (update) { writeFileSync(BASELINE, JSON.stringify(unlimited.map(key).sort(), null, 2) + '\n'); console.log(`baseline written: ${unlimited.length}`); }
if (strict) {
  const known = new Set(existsSync(BASELINE) ? JSON.parse(readFileSync(BASELINE, 'utf8')) : []);
  const fresh = unlimited.filter((r) => !known.has(key(r)));
  if (fresh.length) { console.log(`\nNEW methods without a visible limit: ${fresh.length}`); for (const r of fresh) console.log(`    ${key(r)}`); process.exit(1); }
}
