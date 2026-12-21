#!/usr/bin/env node
// Dated status-snapshot gate (SKILLS-FIX-20261218-36): plan/spec/ADR documents used to
// carry "Status (checked against main <date>)" snapshot lines. On 2026-12-18 all 227
// such lines under sham/docs were re-checked for the artifacts they name against main
// and archived verbatim in sham/docs/archive/status-snapshots-2026-12-18.md, so no
// document head presents a stale dated claim as current truth (current truth is the
// code and sham/HANDOVER.md). This gate fails if a dated snapshot line returns outside
// sham/docs/archive/. A live instruction to check migration or contract label numbers
// against main before a build is not a snapshot and is not counted.
// Run: node sham/tools/quality/check-doc-snapshots.mjs
import { readdirSync, readFileSync } from 'node:fs';
import { join, dirname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const SNAPSHOT = /Status \(checked against main|\(checked against main|Checked against main at this head/;
const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const docs = join(root, 'sham', 'docs');
const offenders = [];
const walk = (dir) => {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) {
      if (relative(docs, p) !== 'archive') walk(p);
    } else if (e.name.endsWith('.md') && SNAPSHOT.test(readFileSync(p, 'utf8'))) {
      offenders.push(relative(root, p));
    }
  }
};
walk(docs);
if (offenders.length > 0) {
  console.error(`Doc snapshots: ${offenders.length} file(s) carry a dated status snapshot line outside sham/docs/archive/:`);
  for (const f of offenders) console.error(`  ${f}`);
  console.error('Do not add a dated snapshot: write current status in sham/HANDOVER.md, or archive the snapshot line verbatim in sham/docs/archive/ after re-checking it against main.');
  process.exit(1);
}
console.log('Doc snapshots: 0 dated status snapshot lines outside sham/docs/archive/ (227 archived 2026-12-18).');
