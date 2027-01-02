#!/usr/bin/env node
/**
 * Shrink-only ratchet for eslint-disable comments in production sources.
 *
 * Every disable is a place a rule could not judge the code: the inventory is
 * counted per rule against eslint-disables-baseline.json and any growth
 * fails. Removing a disable lowers the baseline in the same change; never
 * raise the baseline to make a run pass. A disable with a justification
 * (`-- reason`) is the norm; the baseline records how many still lack one.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..', '..', '..');
const ROOTS = ['pmis/apps/api/src', 'pmis/apps/web/src'];

/** Count eslint-disable comments per rule in one file's text. */
export function countDisables(text) {
  const counts = {};
  let unjustified = 0;
  for (const line of text.split('\n')) {
    const m = /eslint-disable(?:-next-line|-line)?\b([^\n]*)/.exec(line);
    if (!m) continue;
    // Rules are the comma-separated list before any `-- reason`; a disable
    // naming no rule turns every rule off and counts as `(all)`, so it can
    // never slip past the ratchet uncounted.
    const rules = m[1].split('--')[0].replace(/\*\/+\s*$/, '').split(',')
      .map((r) => r.trim()).filter((r) => /^[@\w/-]+$/.test(r));
    for (const rule of rules.length ? rules : ['(all)']) {
      counts[rule] = (counts[rule] ?? 0) + 1;
    }
    if (!line.includes('--')) unjustified += 1;
  }
  return { counts, unjustified };
}

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walk(path, out);
    else if (/\.(ts|tsx)$/.test(name) && !/\.test\.(ts|tsx)$/.test(name)
      && !path.endsWith('api/schema.d.ts')) out.push(path);
  }
  return out;
}

export function inventory(base = root) {
  const counts = {};
  let unjustified = 0;
  let total = 0;
  for (const rel of ROOTS) {
    for (const file of walk(join(base, rel))) {
      const r = countDisables(readFileSync(file, 'utf8'));
      for (const [rule, n] of Object.entries(r.counts)) {
        counts[rule] = (counts[rule] ?? 0) + n;
        total += n;
      }
      unjustified += r.unjustified;
    }
  }
  return { counts, unjustified, total };
}

function main() {
  const baseline = JSON.parse(readFileSync(join(here, 'eslint-disables-baseline.json'), 'utf8'));
  const now = inventory();
  const problems = [];
  for (const [rule, n] of Object.entries(now.counts)) {
    const allowed = baseline.rules[rule] ?? 0;
    if (n > allowed) problems.push(`${rule}: ${n} > baseline ${allowed}`);
  }
  if (now.total > baseline.total) problems.push(`total: ${now.total} > baseline ${baseline.total}`);
  if (now.unjustified > baseline.unjustified) {
    problems.push(`unjustified (no -- reason): ${now.unjustified} > baseline ${baseline.unjustified}`);
  }
  if (problems.length) {
    console.error('eslint-disable ratchet FAILED (shrink-only; fix the code or justify, never raise the baseline):');
    for (const p of problems) console.error(`  ${p}`);
    process.exit(1);
  }
  console.log(`eslint-disable ratchet OK: total ${now.total}/${baseline.total}, `
    + `unjustified ${now.unjustified}/${baseline.unjustified}, rules ${JSON.stringify(now.counts)}`);
  void relative;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
