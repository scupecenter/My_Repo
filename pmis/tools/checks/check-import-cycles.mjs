#!/usr/bin/env node
// ARC-20 import-cycle ratchet: count direct two-way import pairs between
// folders of apps/api/src and fail when the count grows past the baseline
// (46 measured pairs in the ARC-20 evidence). Breaking a pair lowers the
// baseline in the same change; the count never rises silently.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const BASELINE_PAIRS = 46;

export function twoWayPairs(edges) {
  const set = new Set(edges.map(([a, b]) => `${a}->${b}`));
  const pairs = [];
  for (const [a, b] of edges) {
    if (a < b && set.has(`${b}->${a}`)) pairs.push([a, b]);
  }
  return pairs.sort();
}

/** Direct three-folder cycles a->b->c->a, each once (ARC-20: reported so
 * breaking them is visible; the blocking ratchet stays the two-way count). */
export function threeWayCycles(edges) {
  const set = new Set(edges.map(([a, b]) => `${a}->${b}`));
  const out = [];
  for (const [a, b] of edges) {
    for (const [b2, c] of edges) {
      if (b2 !== b || c === a || c === b) continue;
      if (set.has(`${c}->${a}`) && a < b && a < c) out.push([a, b, c]);
    }
  }
  return out.sort();
}

export function folderEdges(srcDir) {
  const edges = new Set();
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) { walk(path); continue; }
      if (!entry.name.endsWith('.ts') || entry.name.endsWith('.test.ts')) continue;
      const from = relative(srcDir, dir).split('/')[0] || '.';
      const text = readFileSync(path, 'utf8');
      for (const m of text.matchAll(/from\s+'(\.[^']+)'/g)) {
        const target = join(dir, m[1]);
        const to = relative(srcDir, target).split('/')[0] || '.';
        if (to && to !== from && !to.startsWith('..')) edges.add(`${from}->${to}`);
      }
    }
  };
  walk(srcDir);
  return [...edges].map((e) => e.split('->'));
}

function main() {
  const srcDir = join(root, 'apps/api/src');
  if (!existsSync(srcDir)) { console.error('check-import-cycles: apps/api/src missing'); process.exit(1); }
  const edges = folderEdges(srcDir);
  const pairs = twoWayPairs(edges);
  const triples = threeWayCycles(edges);
  console.log(`import cycles: ${pairs.length} direct two-way folder pair(s), baseline ${BASELINE_PAIRS}; ${triples.length} three-folder cycle(s) reported`);
  if (triples.length) console.log(`three-folder cycles: ${triples.map((t) => t.join('->')).join(', ')}`);
  if (pairs.length > BASELINE_PAIRS) {
    console.error(`import cycles grew past the ratchet: ${pairs.map(([a, b]) => `${a}<->${b}`).join(', ')}`);
    process.exit(1);
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
