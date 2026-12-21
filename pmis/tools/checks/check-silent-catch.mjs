#!/usr/bin/env node
/**
 * Silent-catch gate (ARCH46-35). A failure must never be swallowed: every
 * catch either logs/reports a structured error, retries safely, or rethrows.
 * Existing occurrences are ratcheted in silent-catch-baseline.txt (per-file
 * counts, generated from main); CI fails on any NEW silent catch or any
 * increase in a baselined file. Reducing a count is always allowed — update
 * the baseline in the same change with --update-baseline so it only shrinks.
 * Owner: quality carriers. Scope: pmis apps and packages src trees
 * (*.ts/*.tsx, tests and mocks excluded). Disabling this gate removes the
 * only mechanical guard against new swallowed failures; do not disable it
 * to land a change — log/report/rethrow instead.
 */
import { readdirSync, readFileSync, statSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const PATTERNS = [
  { kind: 'empty-catch', re: /\bcatch\s*(\([^)]*\))?\s*\{\s*(\/\*[\s\S]*?\*\/\s*|\/\/[^\n]*\n\s*)*\}/g },
  { kind: 'silent-promise-catch', re: /\.catch\(\s*(\(\s*\)|_?\w+)\s*=>\s*(undefined|null|false|\{\s*\})\s*\)/g },
  { kind: 'silent-fallback-return', re: /\bcatch\s*(\([^)]*\))?\s*\{\s*return\s+(null|undefined|false|\[\]|\{\})\s*;?\s*\}/g },
];

export function findSilentCatches(text) {
  const found = [];
  for (const { kind, re } of PATTERNS) {
    for (const m of text.matchAll(re)) {
      found.push({ kind, index: m.index, line: text.slice(0, m.index).split('\n').length });
    }
  }
  return found.sort((a, b) => a.index - b.index);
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
      problems.push(`${file}: ${count} silent catch(es), baseline allows ${allowed} — log/report a structured error, retry safely, or rethrow`);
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
  const roots = ['apps', 'packages'].flatMap((group) => {
    const groupDir = join(pmisRoot, group);
    if (!existsSync(groupDir)) return [];
    return readdirSync(groupDir).map((name) => join(groupDir, name, 'src'));
  });
  for (const root of roots) {
    for (const file of walk(root)) {
      if (!/\.(ts|tsx)$/.test(file) || /\.(test|spec)\.(ts|tsx)$/.test(file)) continue;
      if (file.includes('/mocks/') || file.includes('/test/')) continue;
      const n = findSilentCatches(readFileSync(file, 'utf8')).length;
      if (n > 0) counts[relative(join(pmisRoot, '..'), file)] = n;
    }
  }
  return counts;
}

function main() {
  const pmis = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
  const baselinePath = join(dirname(fileURLToPath(import.meta.url)), 'silent-catch-baseline.txt');
  const counts = scanTree(pmis);
  if (process.argv.includes('--update-baseline')) {
    const header = '# Silent-catch ratchet baseline (ARCH46-35). Per-file counts from main; only shrink.\n# Regenerate: node pmis/tools/checks/check-silent-catch.mjs --update-baseline\n';
    const body = Object.entries(counts).sort().map(([f, n]) => `${f} ${n}`).join('\n');
    writeFileSync(baselinePath, header + body + '\n');
    console.log(`baseline updated: ${Object.keys(counts).length} files, ${Object.values(counts).reduce((a, b) => a + b, 0)} silent catches`);
    return;
  }
  const baseline = existsSync(baselinePath) ? parseBaseline(readFileSync(baselinePath, 'utf8')) : {};
  const problems = compareBaseline(counts, baseline);
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  if (problems.length) {
    console.error(`silent-catch gate FAILED (${problems.length} file(s)):`);
    for (const p of problems) console.error(`  ${p}`);
    process.exit(1);
  }
  console.log(`silent-catch gate ok: ${total} baselined occurrence(s) in ${Object.keys(counts).length} file(s), no new silent catches`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
