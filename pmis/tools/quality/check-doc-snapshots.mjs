#!/usr/bin/env node
// Stale status-snapshot ratchet (SKILLS-FIX-20261218-36): spec/plan documents carry
// "Status (checked against main <date>)" snapshot lines. They are history, not current
// truth (current truth is pmis/HANDOVER.md and the Master), and each one must be
// re-checked against main before its date may move. This gate counts the files that
// still carry such a line and fails when the count grows above the recorded baseline,
// so no new stale snapshot is added while the existing ones are archived/re-checked
// in dedicated work. Lower the baseline whenever the count drops.
// Run: node pmis/tools/quality/check-doc-snapshots.mjs
import { readdirSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const BASELINE = 238; // files under pmis/docs with a snapshot line, measured on main 2026-12-18
const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const docs = join(root, 'pmis', 'docs');
let count = 0;
const walk = (dir) => {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) walk(p);
    else if (e.name.endsWith('.md') && readFileSync(p, 'utf8').includes('checked against main')) count += 1;
  }
};
walk(docs);
if (count > BASELINE) {
  console.error(`Doc snapshots: ${count} files carry a "checked against main" status line, above the baseline ${BASELINE}.`);
  console.error('Do not add a new dated snapshot: write current status in pmis/HANDOVER.md, or re-check the document against main and archive its snapshot line.');
  process.exit(1);
}
console.log(`Doc snapshots: ${count} files with a dated status snapshot (baseline ${BASELINE}, shrink-only${count < BASELINE ? '; lower BASELINE in this change' : ''}).`);
