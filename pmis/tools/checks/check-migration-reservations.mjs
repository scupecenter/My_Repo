#!/usr/bin/env node
// Migration reservation check (architecture priority 1, 2026-12-12).
// Run from the repository root: node pmis/tools/checks/check-migration-reservations.mjs
//
// The reservation registry is pmis/docs/reference/migration-reservations.md.
// Rules enforced here, on the tree being checked (main + the pull request):
//   1. No two migrations share a number. A number is claimed by exactly one
//      migration name; a second claim is a collision and fails the check.
//   2. Every migration numbered 9600 or higher is listed in the registry
//      (one row per number), so a new migration cannot land unreserved.
//   3. Every registry row for a migration that is present in this tree names
//      the same migration; rows for migrations in still-open pull requests
//      are reservations and are not required to exist in this tree yet.
//   4. Every registry row names an owner, and no number is listed twice,
//      even with the identical name: one row is the reservation.
//   5. Every SQL mirror numbered 9600 or higher has a migration with the
//      same number and name in this tree (no orphan mirror claiming a
//      number no migration owns).
// Migration numbers run 4-6 digits: the late guard range overflowed five
// digits (999501, 999661, 999945, ...), so every pattern here reads \d{4,6}
// A five-digit-only
// pattern silently skipped six-digit claims and let collisions through.
//   6. The canonical PMO settings doors (pmo_settings_json /
//      admin_save_pmo_settings) have exactly one definition text: every
//      migration that defines them carries the identical canonical block
//      whose home is migration 9677 (#3916).
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = process.cwd();
const MIG_DIR = join(ROOT, 'pmis/apps/api/prisma/migrations');
const REGISTRY = join(ROOT, 'pmis/docs/reference/migration-reservations.md');
const FIRST_RESERVED = 9600;
// Historical exceptions: numbers claimed twice by migrations already applied
// on main. Applied migration names are never edited or renamed, so these
// duplicates stay as shipped and are named here so the gate can run.
// Until then these exact name sets are tolerated so the gate can run on any
// tree; any other claimant of these numbers still fails. Delete this block
// once no tree contains the duplicate names.
const HISTORICAL_EXCEPTIONS = new Map([
  [9669, new Set(['9669_pmo_allocation', '9669_settings_registry_ai_reader'])],
  [9943, new Set(['9943_observability_registry_guard', '9943_report_calendar_registry_guard', '9943_report_governance_registry_guard'])],
]);
let fail = 0;
const err = (m) => { console.error(m); fail = 1; };

// --- migrations in this tree -------------------------------------------------
const byNumber = new Map(); // number -> [names]
for (const name of readdirSync(MIG_DIR)) {
  const m = name.match(/^(\d{4,6})_(.+)$/);
  if (!m) continue;
  const num = Number(m[1]);
  if (!byNumber.has(num)) byNumber.set(num, []);
  byNumber.get(num).push(name);
}
for (const [num, names] of [...byNumber].sort((a, b) => a[0] - b[0])) {
  // Numbers below the registry range predate it (8040 is claimed twice on
  // main); collisions fail only inside the reserved range.
  const exc = HISTORICAL_EXCEPTIONS.get(num);
  if (num >= FIRST_RESERVED && names.length > 1 && !(exc && names.every((n) => exc.has(n))))
    err(`migration number collision: ${num} claimed by ${names.join(', ')}`);
}

// --- registry rows ------------------------------------------------------------
if (!existsSync(REGISTRY)) {
  err(`missing reservation registry: ${REGISTRY}`);
} else {
  const rows = new Map(); // number -> migration name in registry
  for (const line of readFileSync(REGISTRY, 'utf8').split('\n')) {
    const m = line.match(/^\|\s*(\d{4,6})\s*\|\s*([a-z0-9_-]+)\s*\|\s*([^|]*)\|/);
    if (!m) continue;
    const num = Number(m[1]);
    if (!m[3].trim()) err(`registry row without owner: ${num} ${m[2]} names no owner carrier`);
    if (rows.has(num)) {
      err(rows.get(num) !== m[2]
        ? `registry collision: ${num} reserved for both ${rows.get(num)} and ${m[2]}`
        : `registry duplicate row: ${num} ${m[2]} is listed twice; one row is the reservation`);
    }
    rows.set(num, m[2]);
  }
  for (const [num, names] of byNumber) {
    if (num < FIRST_RESERVED) continue;
    if (!rows.has(num)) {
      err(`unreserved migration: ${names[0]} has no row in migration-reservations.md`);
    } else if (!names.some((n) => n === `${num}_${rows.get(num)}`)
               && !(HISTORICAL_EXCEPTIONS.get(num) && names.every((n) => HISTORICAL_EXCEPTIONS.get(num).has(n)))) {
      err(`registry mismatch: ${num} is reserved for ${rows.get(num)} but this tree has ${names.join(', ')}`);
    }
  }
}

// --- orphan SQL mirrors in the reserved range -------------------------------
const MIRROR_DIR = join(ROOT, 'pmis/db/sql');
if (existsSync(MIRROR_DIR)) {
  const migrationNames = new Set([...byNumber.values()].flat());
  for (const file of readdirSync(MIRROR_DIR)) {
    const m = file.match(/^(\d{4,6})_(.+)\.sql$/);
    if (!m || Number(m[1]) < FIRST_RESERVED) continue;
    if (!migrationNames.has(`${m[1]}_${m[2]}`)) {
      err(`orphan mirror: pmis/db/sql/${file} has no migration ${m[1]}_${m[2]} in this tree`);
    }
  }
}

// --- one canonical PMO settings definition -----------------------------------
const CANON_START = '-- Canonical PMO settings doors';
const blocks = new Map(); // block text -> [files]
for (const [num, names] of byNumber) {
  for (const name of names) {
    const file = join(MIG_DIR, name, 'migration.sql');
    if (!existsSync(file)) continue;
    // Applied-on-main definitions (9612, 9643) predate the portfolio section and
    // are never edited; 9677 supersedes them, so only unapplied carriers are
    // compared for the one canonical block.
    if (name === '9612_pmo_demand_intake_scoring' || name === '9643_pmo_projects_portfolio') continue;
    const text = readFileSync(file, 'utf8');
    if (!/CREATE OR REPLACE FUNCTION public\.pmo_settings_json\(\)/.test(text)) continue;
    const start = text.indexOf(CANON_START);
    if (start < 0) {
      err(`non-canonical pmo_settings_json definition in ${name}: use the canonical block from 9677 (#3916)`);
      continue;
    }
    const endMarker = 'RETURN after;\nEND $$;';
    const end = text.indexOf(endMarker, start);
    if (end < 0) { err(`canonical block in ${name} is truncated`); continue; }
    const block = text.slice(start, end + endMarker.length);
    if (!blocks.has(block)) blocks.set(block, []);
    blocks.get(block).push(name);
  }
}
if (blocks.size > 1) {
  err(`pmo_settings_json/admin_save_pmo_settings defined ${blocks.size} different ways: ` +
      [...blocks.values()].map((v) => v.join(',')).join(' vs '));
}

if (!fail) console.log('migration reservations ok');
process.exit(fail);
