#!/usr/bin/env node
// No-limit guard (owner rule): the system is not capped by a number of users,
// sites, companies, records, rows or list items in any layer. This check
// fails when a count cap returns outside the written allow-list below.
//
// Allowed to stay limited (not scanned here, each with its reason):
// - security: sign-in/2FA/reset/step-up attempts, lockout, tokens, password
//   policy, permissions and RLS (all adjustable in Settings);
// - rate and external cost: rate limits, AI cost/circuit breakers, paid maps
//   (adjustable in Settings, never a cap on stored data);
// - bytes: file/body/zip-bomb/OCR sizes with streaming and chunked upload;
// - internal pagination/batching that runs to completion (cursor/async);
// - text lengths and fixed shapes (currency, weekday, enum kinds);
// - top-N display previews that keep a full list reachable and a total
//   (data-hub MAX_ITEMS, entity-related MAX_ITEMS preview groups);
// - the physical .xlsx sheet limits (1048576 rows, 16384 columns) with
//   multi-sheet/async handling beyond one sheet.
//
// Scanned and forbidden:
// - contract maxItems anywhere in contracts/;
// - zod array .max(N)/.length(N) in api/web sources;
// - a validation .max(N) on a settings number field named *max*/*cap*/*limit*
//   (an admin must be able to raise or clear every such setting; 0 = no limit
//   for count settings, whose shipped default is 0);
// - a non-zero shipped default for the ops.limits volume keys;
// - the named row/list cap constants returning as numbers.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

const VOLUME_KEYS = [
  'assignments.max_rows', 'import.max_rows', 'master_import.max_rows',
  'register_import.max_rows', 'prefill.max_rows', 'prefill.max_sites',
  'export.max_rows', 'registers.custom_max', 'idempotency.max_entries',
];
const CAP_CONSTANTS = [
  'MAX_ROWS', 'ROW_CAP', 'DIGEST_CAP', 'ALL_CAP', 'LIST_LIMIT',
  'MAX_PASTED_CODES', 'MAX_TOTALS_COLUMNS', 'MAX_ATTACHMENTS',
];

function walk(dir, exts, out = []) {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules') continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, exts, out);
    else if (exts.some((e) => name.endsWith(e))) out.push(p);
  }
  return out;
}

/** z.array(...) chains carrying .max(N) or .length(N), nested arrays included. */
export function arrayCaps(text) {
  const hits = [];
  let i = 0;
  while (i < text.length) {
    const m = /z\.array\(/.exec(text.slice(i));
    if (!m) break;
    const start = i + m.index;
    let depth = 0; let j = start + m[0].length - 1; let quote = null;
    for (; j < text.length; j++) {
      const c = text[j];
      if (quote) { if (c === quote && text[j - 1] !== '\\') quote = null; continue; }
      if (c === "'" || c === '"' || c === '`') quote = c;
      else if (c === '(') depth++;
      else if (c === ')') { depth--; if (depth === 0) break; }
    }
    // nested arrays inside the argument are scanned by continuing from start+1
    let k = j + 1;
    for (;;) {
      const cm = /^\.(min|max|length|nonempty|readonly)\(([^()]*)\)/.exec(text.slice(k));
      if (!cm) break;
      if ((cm[1] === 'max' || cm[1] === 'length') && /^[0-9_]+$/.test(cm[2].trim())) {
        hits.push(text.slice(start, k + cm[0].length));
      }
      k += cm[0].length;
    }
    i = start + 1;
  }
  return hits;
}

export function problemsIn(rel, text) {
  const problems = [];
  if (rel.startsWith('contracts/') && /maxItems\s*:/.test(text)) {
    problems.push(`${rel}: contract maxItems is a list cap; remove it (0/unbounded by default)`);
  }
  if (/\.(ts|tsx)$/.test(rel)) {
    for (const hit of arrayCaps(text)) {
      problems.push(`${rel}: zod array cap ${hit.slice(0, 120)}`);
    }
    const settingsCap = /\b[a-z0-9_]*(?:max|cap|limit)[a-z0-9_]*\s*:\s*z\.number\(\)(?:\.(?:int\(\)|min\([0-9_]+\)|positive\(\)|nonnegative\(\)))*\.max\([0-9_]+\)/g;
    for (const m of text.matchAll(settingsCap)) {
      problems.push(`${rel}: settings validation cap ${m[0].slice(0, 120)} (admins must be able to raise/clear it)`);
    }
    for (const name of CAP_CONSTANTS) {
      const m = new RegExp(`const ${name} = ([0-9_]+);`).exec(text);
      if (m && Number(m[1].replace(/_/g, '')) < 2147483646) problems.push(`${rel}: ${name} is a numeric row/list cap again`);
    }
  }
  if (rel.endsWith('common/ops-limits.ts')) {
    for (const key of VOLUME_KEYS) {
      const re = new RegExp(`'${key.replace(/\./g, '\\.')}':\\s*([0-9_]+)`);
      const m = re.exec(text);
      if (!m) problems.push(`${rel}: volume key ${key} is missing (it stays adjustable, default 0)`);
      else if (m[1] !== '0') problems.push(`${rel}: volume key ${key} defaults to ${m[1]}, not 0 = no limit`);
    }
  }
  return problems;
}

function main() {
  const problems = [];
  const files = [
    ...walk(join(root, 'contracts'), ['.yaml', '.yml']),
    ...walk(join(root, 'apps/api/src'), ['.ts']),
    ...walk(join(root, 'apps/web/src'), ['.ts', '.tsx']),
  ];
  for (const f of files) {
    if (f.endsWith('schema.d.ts')) continue; // generated from contracts, scanned there
    problems.push(...problemsIn(relative(root, f), readFileSync(f, 'utf8')));
  }
  if (problems.length) { console.error(problems.join('\n')); process.exit(1); }
  console.log(`no-limit guard ok (${files.length} files, 0 count caps)`);
}

if (process.argv[1] && import.meta.url === `file://${process.argv[1]}`) main();
