#!/usr/bin/env node
// realApi contract gate (SKILLS-FIX-20261218-31): pmis/apps/web/src/mocks/realApi.ts
// is a hand-maintained hybrid passthrough allowlist, deliberately partial, so the
// gate is containment, not completeness: every listed method + path must be an
// operation in pmis/contracts/openapi.yaml, with no duplicates after parameter
// names are normalised (:id and {id} are the same segment). A stale entry passes
// a dead URL to the real server while the live route stays mocked, which is how
// the pre-rename /client-errors/settings/* and /messages/:id/forward|read lines
// survived beside their corrected twins. Zero baseline: any unknown, duplicate
// or unparseable entry fails.
// Run: node pmis/tools/quality/check-realapi-contract.mjs
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const METHODS = ['get', 'post', 'put', 'patch', 'delete', 'head', 'options'];

export function normalisePath(path) {
  const clean = path.length > 1 && path.endsWith('/') ? path.slice(0, -1) : path;
  return clean
    .split('/')
    .map((seg) => (seg.startsWith(':') || (seg.startsWith('{') && seg.endsWith('}')) ? '{}' : seg))
    .join('/');
}

export function parseRealApi(text) {
  const entries = [];
  const entryRe = new RegExp(`\\[\\s*'(${METHODS.join('|')})'\\s*,\\s*'([^']+)'\\s*\\]`, 'g');
  for (const m of text.matchAll(entryRe)) entries.push({ method: m[1], path: m[2] });
  // Any entry-shaped line the strict pattern could not read is a failure, not a
  // silent skip: a reformatted entry must never escape the gate.
  const shaped = text.match(new RegExp(`\\[\\s*'(${METHODS.join('|')})'\\s*,`, 'g')) ?? [];
  return { entries, unparseable: shaped.length - entries.length };
}

export function parseOpenApi(text) {
  const operations = new Set();
  let inPaths = false;
  let currentPath = null;
  for (const line of text.split('\n')) {
    if (/^paths:\s*$/.test(line)) { inPaths = true; continue; }
    if (inPaths && /^[A-Za-z]/.test(line)) break; // next top-level section
    if (!inPaths) continue;
    const pathMatch = line.match(/^ {2}(\/\S*):\s*$/);
    if (pathMatch) { currentPath = pathMatch[1]; continue; }
    const methodMatch = line.match(new RegExp(`^ {4}(${METHODS.join('|')}):\\s*$`));
    if (methodMatch && currentPath) {
      operations.add(`${methodMatch[1]} ${normalisePath(currentPath)}`);
    }
  }
  return operations;
}

export function checkRealApi(realApiText, openApiText) {
  const { entries, unparseable } = parseRealApi(realApiText);
  const operations = parseOpenApi(openApiText);
  const problems = [];
  if (unparseable > 0) problems.push(`${unparseable} realApi entr${unparseable === 1 ? 'y' : 'ies'} could not be parsed`);
  if (operations.size === 0) problems.push('no operations parsed from openapi.yaml');
  const seen = new Map();
  for (const e of entries) {
    const key = `${e.method} ${normalisePath(e.path)}`;
    if (seen.has(key)) problems.push(`duplicate realApi entry: ${e.method} ${e.path} (same operation as ${seen.get(key)})`);
    else seen.set(key, e.path);
    if (!operations.has(key)) problems.push(`realApi entry not in contract: ${e.method} ${e.path}`);
  }
  return { entries: entries.length, operations: operations.size, problems };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
  const realApi = readFileSync(join(root, 'pmis/apps/web/src/mocks/realApi.ts'), 'utf8');
  const openApi = readFileSync(join(root, 'pmis/contracts/openapi.yaml'), 'utf8');
  const { entries, operations, problems } = checkRealApi(realApi, openApi);
  if (problems.length) {
    console.error(`realApi contract: ${problems.length} problem(s) (${entries} entries, ${operations} contract operations):`);
    for (const p of problems) console.error(`  - ${p}`);
    process.exit(1);
  }
  console.log(`realApi contract: ${entries} entries, every one a contract operation (${operations}), no duplicates.`);
}
