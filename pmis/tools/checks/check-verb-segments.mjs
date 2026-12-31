#!/usr/bin/env node
// Verb-segment ratchet (SKILLS-FIX-20261218-06).
//
// Action segments in route paths (export, run, approve, ...) are legitimate
// where no CRUD resource exists (workflow transitions, jobs, file transfer,
// auth), and renaming them would break clients. The inventory and the
// classification live in pmis/docs/reference/api-verb-segments.md. This gate
// freezes the measured counts: more routes carrying an existing segment, or
// a segment from CANDIDATE_VERBS (common action verbs not yet in the API),
// fails until the inventory classifies it and the baseline here is raised in
// the same change. Counts may only shrink silently. Ambiguous noun/verb and
// hyphenated compound segments are outside this frozen set (see inventory).
//
// Scan: @Controller prefixes x @Get/@Post/@Put/@Patch/@Delete literal paths
// in pmis/apps/api/src/**/*.controller.ts (inherited/array-template routes
// are outside this scan, as in the inventory).
// Run from the repository root: node pmis/tools/checks/check-verb-segments.mjs
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const BASELINE = {
  accept: 4,
  ack: 3,
  acknowledge: 1,
  activate: 1,
  adjust: 1,
  appeal: 1,
  apply: 10,
  approve: 9,
  archive: 15,
  assemble: 1,
  assess: 5,
  assign: 1,
  bypass: 1,
  cancel: 6,
  check: 1,
  claim: 6,
  close: 1,
  commit: 1,
  compare: 5,
  complete: 2,
  confirm: 6,
  compare: 4,
  complete: 2,
  confirm: 6,
  convert: 2,
  copy: 2,
  deactivate: 4,
  decide: 15,
  deindex: 1,
  delete: 8,
  disable: 2,
  discard: 1,
  dismiss: 1,
  dispatch: 3,
  dissolve: 1,
  download: 19,
  enable: 1,
  end: 2,
  enrol: 4,
  ensure: 2,
  escalate: 1,
  evaluate: 4,
  export: 32,
  extend: 1,
  extract: 1,
  follow: 5,
  forward: 1,
  freeze: 1,
  generate: 5,
  grant: 2,
  hide: 3,
  import: 13,
  insert: 1,
  instantiate: 1,
  invalidate: 1,
  learn: 1,
  leave: 1,
  lift: 1,
  lock: 7,
  login: 1,
  logout: 1,
  merge: 3,
  move: 1,
  notify: 2,
  open: 2,
  pin: 3,
  preview: 13,
  promote: 1,
  preview: 12,
  propose: 1,
  prune: 1,
  publish: 6,
  purge: 2,
  reactivate: 3,
  reapply: 1,
  reassign: 1,
  reconcile: 1,
  redact: 1,
  redeliver: 1,
  refresh: 2,
  reinspect: 1,
  reject: 6,
  remove: 3,
  render: 1,
  request: 2,
  resend: 2,
  reset: 3,
  resolve: 5,
  respond: 2,
  restore: 5,
  retire: 1,
  retry: 2,
  revert: 4,
  revoke: 19,
  rollback: 26,
  rotate: 2,
  run: 28,
  rotate: 2,
  run: 27,
  scan: 1,
  seal: 4,
  schedule: 1,
  search: 13,
  send: 3,
  share: 3,
  simulate: 4,
  snooze: 2,
  start: 9,
  stop: 2,
  submit: 10,
  subscribe: 1,
  suggest: 4,
  sweep: 1,
  sync: 9,
  test: 14,
  tick: 23,
  touch: 1,
  transfer: 3,
  transition: 30,
  triage: 3,
  unassign: 1,
  undo: 3,
  unlock: 2,
  undo: 2,
  unlock: 2,
  unmatch: 1,
  unpin: 1,
  unregister: 1,
  unsubscribe: 1,
  upload: 2,
  validate: 2,
  verify: 5,
  wipe: 1,
  void: 3,
  withdraw: 4,
  invite: 1,
};
export const CANDIDATE_VERBS = new Set([
  'abandon',
  'abort',
  'allocate',
  'annotate',
  'attest',
  'authorize',
  'backfill',
  'bootstrap',
  'broadcast',
  'calculate',
  'certify',
  'clone',
  'compile',
  'compute',
  'configure',
  'consolidate',
  'decrypt',
  'deduplicate',
  'delegate',
  'deliver',
  'demote',
  'deploy',
  'detach',
  'disconnect',
  'downgrade',
  'duplicate',
  'encrypt',
  'expire',
  'finalize',
  'flush',
  'fork',
  'hydrate',
  'impersonate',
  'ingest',
  'initialize',
  'invoke',
  'kill',
  'migrate',
  'mirror',
  'normalize',
  'onboard',
  'optimize',
  'orchestrate',
  'provision',
  'quarantine',
  'rebuild',
  'recover',
  'regenerate',
  'rehearse',
  'reload',
  'remediate',
  'replicate',
  'rerun',
  'restart',
  'resume',
  'sanitize',
  'seed',
  'shrink',
  'signoff',
  'spin',
  'throttle',
  'transform',
  'truncate',
  'unarchive',
  'unfreeze',
  'upgrade',
  'warmup',
]);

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

/** Count frozen/candidate verb segments in controller source texts. */
export function countSegments(sources) {
  const counts = {};
  const unclassified = {};
  let routes = 0;
  for (const src of sources) {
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
            else if (CANDIDATE_VERBS.has(seg)) unclassified[seg] = (unclassified[seg] || 0) + 1;
          }
        }
      }
    }
  }
  return { routes, counts, unclassified };
}

function main() {
  const sources = controllerFiles(join(process.cwd(), 'pmis/apps/api/src'))
    .map((file) => readFileSync(file, 'utf8'));
  const { routes, counts, unclassified } = countSegments(sources);
  let fail = 0;
  for (const [verb, base] of Object.entries(BASELINE)) {
    const now = counts[verb] || 0;
    if (now > base) {
      console.error(`verb segment "${verb}" grew ${base} -> ${now}: classify it in pmis/docs/reference/api-verb-segments.md and raise the baseline in the same change`);
      fail = 1;
    }
  }
  for (const [verb, now] of Object.entries(unclassified)) {
    console.error(`new verb segment "${verb}" (${now} route(s)) is not classified: add it to pmis/docs/reference/api-verb-segments.md and the baseline in the same change, or rename it to a resource noun`);
    fail = 1;
  }
  if (!fail) {
    const total = Object.values(counts).reduce((a, b) => a + b, 0);
    console.log(`verb segments ok: ${routes} routes scanned, ${Object.keys(BASELINE).length} classified verb segments, ${total} occurrences at or below baseline`);
  }
  process.exit(fail);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();

