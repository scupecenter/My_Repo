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
//   6. The canonical PMO settings doors (pmo_settings_json /
//      admin_save_pmo_settings) have exactly one definition text: every
//      migration that defines them carries the identical canonical block
//      whose home is migration 9677 (#3916).
//   8. A registry reservation whose name (suffix after the number) already
//      belongs to a migration in this tree under a different number fails
//      (CORE-11): that is the #4556 shape, where a carrier re-applied the
//      settings/PMO work of main under 9996xx names and the installer would
//      have treated it as new. The reservation is refused before the carrier
//      lands, not after. Timestamp numbers (YYYYMMDDHHMM) are governed by
//      every rule above exactly like legacy numbers.
//   7. Duplicate migration numbers and duplicate migration names (the part
//      after the number) across the whole tree, every range included, are
//      a shrink-only ratchet against
//      pmis/tools/checks/migration-duplicates-baseline.txt (MRG-04): the
//      historical duplicates already on main are recorded there with their
//      counts, and a new duplicate, a count above the baseline, or a stale
//      baseline line fails. Applied migrations are never renamed, so the
//      baseline records history; it must never grow to let a new carrier
//      reuse a number or a name.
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
  const m = name.match(/^(\d+)_(.+)$/);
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

// --- duplicate numbers and names: shrink-only ratchet (rule 7) ---------------
{
  // Scan with an unbounded digit count: the reservation rules above only
  // govern 4-6 digit numbers, but a 7-digit migration can still collide.
  const numbers = new Map(); // "8040" -> [names]
  const suffixes = new Map(); // "msg_open" -> [names]
  for (const name of readdirSync(MIG_DIR)) {
    const m = name.match(/^(\d+)_(.+)$/);
    if (!m) continue;
    if (!numbers.has(m[1])) numbers.set(m[1], []);
    numbers.get(m[1]).push(name);
    if (!suffixes.has(m[2])) suffixes.set(m[2], []);
    suffixes.get(m[2]).push(name);
  }
  const actual = new Map(); // "number 8040" | "name msg_open" -> [names]
  for (const [num, names] of numbers) if (names.length > 1) actual.set(`number ${num}`, names);
  for (const [suffix, names] of suffixes) if (names.length > 1) actual.set(`name ${suffix}`, names);

  const baselinePath = join(ROOT, 'pmis/tools/checks/migration-duplicates-baseline.txt');
  const baseline = new Map(); // key -> allowed count
  if (!existsSync(baselinePath)) {
    err('missing pmis/tools/checks/migration-duplicates-baseline.txt — the duplicate-migration ratchet baseline must exist (comments only when there are no duplicates)');
  } else {
    for (const line of readFileSync(baselinePath, 'utf8').split('\n')) {
      const text = line.replace(/#.*/, '').trim();
      if (!text) continue;
      const m = text.match(/^(number|name) (\S+) (\d+)$/);
      if (!m) { err(`migration-duplicates-baseline.txt line is not "number|name <value> <count>": ${line.trim()}`); continue; }
      baseline.set(`${m[1]} ${m[2]}`, Number(m[3]));
    }
  }
  for (const [key, names] of [...actual].sort()) {
    const allowed = baseline.get(key);
    if (allowed === undefined) {
      err(`duplicate migration ${key}: ${names.join(', ')} — a number and a name each belong to one migration; renumber or rename the new one, never baseline a new duplicate`);
    } else if (names.length > allowed) {
      err(`duplicate migration ${key} now has ${names.length} claimants, above the baseline count ${allowed}: ${names.join(', ')} — the baseline only shrinks`);
    }
  }
  for (const [key, allowed] of [...baseline].sort()) {
    const count = actual.get(key)?.length ?? 0;
    if (count < allowed) {
      err(`stale migration-duplicates-baseline.txt line: ${key} ${allowed} but only ${count} claimant(s) remain — lower or delete the line in the same change`);
    }
  }
}

// --- registry rows ------------------------------------------------------------
if (!existsSync(REGISTRY)) {
  err(`missing reservation registry: ${REGISTRY}`);
} else {
  const rows = new Map(); // number -> migration name in registry
  for (const line of readFileSync(REGISTRY, 'utf8').split('\n')) {
    const m = line.match(/^\|\s*(\d+)\s*\|\s*([a-z0-9_-]+)\s*\|\s*([^|]*)\|/);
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
    } else if (!names.some((n) => Number(n.split('_')[0]) === num && n.slice(n.indexOf('_') + 1) === rows.get(num))
               && !(HISTORICAL_EXCEPTIONS.get(num) && names.every((n) => HISTORICAL_EXCEPTIONS.get(num).has(n)))) {
      err(`registry mismatch: ${num} is reserved for ${rows.get(num)} but this tree has ${names.join(', ')}`);
    }
  }
}


// --- rule 8: a reservation must not reuse a landed migration name (CORE-11) --
{
  const landedBySuffix = new Map(); // suffix -> [names in this tree]
  for (const names of byNumber.values()) {
    for (const name of names) {
      const suffix = name.slice(name.indexOf('_') + 1);
      if (!landedBySuffix.has(suffix)) landedBySuffix.set(suffix, []);
      landedBySuffix.get(suffix).push(name);
    }
  }
  const registryPath = REGISTRY;
  if (existsSync(registryPath)) {
    for (const line of readFileSync(registryPath, 'utf8').split('\n')) {
      const m = line.match(/^\|\s*(\d+)\s*\|\s*([a-z0-9_-]+)\s*\|/);
      if (!m) continue;
      const num = Number(m[1]); const suffix = m[2];
      const landed = landedBySuffix.get(suffix) ?? [];
      const own = landed.filter((n) => Number(n.split('_')[0]) === num);
      if (landed.length > 0 && own.length === 0) {
        err(`reservation ${num} ${suffix} reuses the name of landed migration ${landed.join(', ')} (CORE-11): ` +
            'the same work under a new number would be applied a second time; close the duplicate carrier or rename the reservation');
      }
    }
  }
}

// --- orphan SQL mirrors in the reserved range -------------------------------
const MIRROR_DIR = join(ROOT, 'pmis/db/sql');
if (existsSync(MIRROR_DIR)) {
  const migrationNames = new Set([...byNumber.values()].flat());
  for (const file of readdirSync(MIRROR_DIR)) {
    const m = file.match(/^(\d+)_(.+)\.sql$/);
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
