#!/usr/bin/env node
/**
 * Source-text test gate (ARCH46-36). Tests must assert behaviour, not the
 * text of source files: reading a source file and asserting toContain /
 * includes on its text passes while behaviour is broken and breaks on any
 * refactor. Existing occurrences are ratcheted in
 * source-text-tests-baseline.txt (per-file counts, generated from main);
 * CI fails on any NEW source-text assertion or increase. Replace them with
 * behaviour tests and shrink the baseline with --update-baseline.
 * Owner: test/CI carriers. Scope: pmis/apps test trees (*.test.ts(x)).
 * Disabling removes the guard against weak tests; do not disable to land.
 */
import { readdirSync, readFileSync, statSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export function findSourceTextAssertions(text) {
  const found = [];
  // A readFileSync whose result (directly or via a variable) is asserted as text.
  const readVars = new Set();
  for (const m of text.matchAll(/(?:const|let|var)\s+(\w+)\s*=\s*(?:fs\.)?readFileSync\(/g)) readVars.add(m[1]);
  const assertRe = /\bexpect\(\s*(\w+)\s*\)\s*\.\s*(toContain|toMatch)\b|\bassert\.(?:ok|match)\(\s*(\w+)(?:\.includes\(|\s*,)/g;
  for (const m of text.matchAll(assertRe)) {
    const v = m[1] ?? m[3];
    if (readVars.has(v)) found.push({ variable: v, index: m.index, line: text.slice(0, m.index).split('\n').length });
  }
  for (const m of text.matchAll(/\bexpect\(\s*(?:fs\.)?readFileSync\([\s\S]*?\)\s*\)\s*\.\s*(toContain|toMatch)\b/g)) {
    found.push({ variable: '(inline)', index: m.index, line: text.slice(0, m.index).split('\n').length });
  }
  return found;
}

export function parseBaseline(text) {
  const base = {};
  for (const line of text.split('\n')) {
    const m = line.trim().match(/^(\S+)\s+(\d+)$/);
    if (m) base[m[1]] = Number(m[2]);
  }
  return base;
}

export function compareBaseline(counts, baseline) {
  const problems = [];
  for (const [file, count] of Object.entries(counts)) {
    const allowed = baseline[file] ?? 0;
    if (count > allowed) {
      problems.push(`${file}: ${count} source-text assertion(s), baseline allows ${allowed} — assert behaviour instead of source text`);
    }
  }
  return problems;
}

function walk(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((name) => {
    if (name === 'node_modules' || name === '.git') return [];
    const p = join(dir, name);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

export function scanTree(pmisRoot) {
  const counts = {};
  for (const file of walk(join(pmisRoot, 'apps'))) {
    if (!/\.test\.(ts|tsx)$/.test(file)) continue;
    const n = findSourceTextAssertions(readFileSync(file, 'utf8')).length;
    if (n > 0) counts[relative(join(pmisRoot, '..'), file)] = n;
  }
  return counts;
}

function main() {
  const pmis = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
  const baselinePath = join(dirname(fileURLToPath(import.meta.url)), 'source-text-tests-baseline.txt');
  const counts = scanTree(pmis);
  if (process.argv.includes('--update-baseline')) {
    const header = '# Source-text test ratchet baseline (ARCH46-36). Per-file counts from main; only shrink.\n# Regenerate: node pmis/tools/checks/check-source-text-tests.mjs --update-baseline\n';
    const body = Object.entries(counts).sort().map(([f, n]) => `${f} ${n}`).join('\n');
    writeFileSync(baselinePath, header + body + '\n');
    console.log(`baseline updated: ${Object.keys(counts).length} files, ${Object.values(counts).reduce((a, b) => a + b, 0)} source-text assertions`);
    return;
  }
  const baseline = existsSync(baselinePath) ? parseBaseline(readFileSync(baselinePath, 'utf8')) : {};
  const problems = compareBaseline(counts, baseline);
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  if (problems.length) {
    console.error(`source-text test gate FAILED (${problems.length} file(s)):`);
    for (const p of problems) console.error(`  ${p}`);
    process.exit(1);
  }
  console.log(`source-text test gate ok: ${total} baselined assertion(s) in ${Object.keys(counts).length} file(s), no new source-text tests`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
