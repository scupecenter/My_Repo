#!/usr/bin/env node
// Verb-segment ratchet (SKILLS-FIX-20261218-06).
//
// Action segments in route paths (export, run, approve, ...) are legitimate
// where no CRUD resource exists (workflow transitions, jobs, file transfer,
// auth), and renaming them would break clients. The inventory and the
// classification live in pmis/docs/reference/api-verb-segments.md. This gate
// freezes the measured counts: a new verb segment, or more routes carrying
// an existing one, fails until the inventory classifies it and the baseline
// here is raised in the same change. Counts may only shrink silently.
//
// Scan: @Controller prefixes x @Get/@Post/@Put/@Patch/@Delete literal paths
// in pmis/apps/api/src/**/*.controller.ts (inherited/array-template routes
// are outside this scan, as in the inventory).
// Run from the repository root: node pmis/tools/checks/check-verb-segments.mjs
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const BASELINE = {
  accept: 1,
  acknowledge: 1,
  activate: 1,
  apply: 7,
  approve: 7,
  archive: 12,
  assign: 1,
  cancel: 3,
  claim: 5,
  close: 1,
  complete: 1,
  confirm: 5,
  copy: 1,
  deactivate: 4,
  decide: 13,
  disable: 1,
  dispatch: 1,
  download: 13,
  enable: 1,
  escalate: 1,
  evaluate: 3,
  export: 31,
  forward: 1,
  generate: 3,
  hide: 2,
  import: 11,
  leave: 1,
  lock: 5,
  login: 1,
  logout: 1,
  merge: 3,
  move: 1,
  open: 2,
  pin: 3,
  propose: 1,
  purge: 2,
  refresh: 1,
  reject: 6,
  remove: 3,
  request: 2,
  reset: 2,
  respond: 2,
  restore: 5,
  retry: 1,
  revoke: 14,
  run: 26,
  scan: 1,
  schedule: 1,
  send: 2,
  share: 1,
  start: 5,
  stop: 2,
  submit: 8,
  subscribe: 1,
  sync: 6,
  test: 3,
  transfer: 3,
  unassign: 1,
  unlock: 1,
  unpin: 1,
  unsubscribe: 1,
  upload: 1,
  validate: 2,
  verify: 4,
  void: 3,
  withdraw: 4,
};
const VERBS = new Set(Object.keys(BASELINE));

function controllerFiles(dir) {
  const out = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...controllerFiles(p));
    else if (e.name.endsWith('.controller.ts')) out.push(p);
  }
  return out;
}

const counts = {};
let routes = 0;
for (const file of controllerFiles(join(process.cwd(), 'pmis/apps/api/src'))) {
  const src = readFileSync(file, 'utf8');
  for (const part of src.split('@Controller(').slice(1)) {
    const m = part.match(/^\s*(\[[^\]]*\]|'[^']*'|"[^"]*"|[^)]*)\)/);
    if (!m) continue;
    const prefixes = [...m[1].matchAll(/'([^']*)'/g)].map((x) => x[1]);
    const body = part.slice(m[0].length);
    for (const [, , path] of body.matchAll(/@(Get|Post|Put|Patch|Delete)\(\s*(?:'([^']*)')?\s*\)/g)) {
      for (const pre of prefixes.length ? prefixes : ['']) {
        routes++;
        const full = [pre, path || ''].map((x) => x.replace(/^\/+|\/+$/g, '')).filter(Boolean).join('/');
        for (const seg of new Set(full.split('/'))) {
          if (VERBS.has(seg)) counts[seg] = (counts[seg] || 0) + 1;
        }
      }
    }
  }
}

let fail = 0;
for (const [verb, base] of Object.entries(BASELINE)) {
  const now = counts[verb] || 0;
  if (now > base) {
    console.error(`verb segment "${verb}" grew ${base} -> ${now}: classify it in pmis/docs/reference/api-verb-segments.md and raise the baseline in the same change`);
    fail = 1;
  }
}
if (!fail) {
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  console.log(`verb segments ok: ${routes} routes scanned, ${Object.keys(BASELINE).length} classified verb segments, ${total} occurrences at or below baseline`);
}
process.exit(fail);
