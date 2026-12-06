import type { Client as PgClient } from 'pg';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { superDb } from './helpers';

/**
 * CI guard for the links and Settings rule (audit 2026-11-29): every register is linked to the registers it relates to, every list lives in the
 * list catalogue (Settings > Registers > Lists), and a reference field is a typed link, not typed text. It reads the migrated database, so it
 * sees every migration, whatever shape its inserts take.
 *
 * It is a ratchet over `fixtures/links-settings-baseline.json` (the offenders known when the guard was added):
 *   - a NEW offender fails the test: declare the links / move the options to a list / type the field, in the same PR as the register;
 *   - a baseline entry that is no longer an offender also fails: remove it from the file, so the file only ever shrinks.
 * Categories:
 *   no_links       an enabled, active register with no register_links row as source or target.
 *   inline_options an active `list` field with options typed inside the field (an array) and no list catalogue.
 *   untyped_ref    an active, not derived `text` field whose code ends in _id or _no and that is not a declared link field.
 *   untyped_name_ref  the same, for a text field whose code names a record kind (contractor, supplier, company, party, owner, landlord,
 *                     stakeholder, vendor, client, tenant) without an _id/_no suffix; the name of a record is a reference too.
 *   orphan_list    an active list catalogue that no register field uses (it exists only for code or a seed, with no field a user can see).
 */
type Baseline = Record<'no_links' | 'inline_options' | 'untyped_ref' | 'untyped_name_ref' | 'orphan_list', string[]>;
const baseline = JSON.parse(readFileSync(join(__dirname, 'fixtures', 'links-settings-baseline.json'), 'utf8')) as Baseline;
/**
 * Offenders that are accepted on purpose, each with a written reason (a boq line number is the register's own key, a serial number is a value,
 * a system list types a column of a screen table). Unlike the baseline this is not debt: an entry needs a reason of at least 40 characters, and an entry
 * that no longer offends also fails (remove it). Only untyped_ref and orphan_list can be accepted this way.
 */
type Reasons = { untyped_ref: Record<string, string>; untyped_name_ref: Record<string, string>; orphan_list: Record<string, string> };
const reasons = JSON.parse(readFileSync(join(__dirname, 'fixtures', 'links-settings-reasons.json'), 'utf8')) as Reasons;

let db: PgClient;
/** Other test files create registers (custom_*) and lists (F17..., P5Test..., Zl...) in the same database; they are not seed data, so they are not judged. */
const TEST_ARTIFACT = /^(custom_|zz_|F17|P5Test|Zl[a-z]{2}[0-9a-f]{6})/;
const found: Baseline = { no_links: [], inline_options: [], untyped_ref: [], untyped_name_ref: [], orphan_list: [] };

beforeAll(async () => {
  db = await superDb();
  const q = async (sql: string): Promise<string[]> => (await db.query<{ k: string }>(sql)).rows.map((r) => r.k).filter((k) => !TEST_ARTIFACT.test(k)).sort();
  found.no_links = await q(`
    SELECT d.register_key AS k FROM register_definitions d
    WHERE d.enabled AND d.is_active
      AND NOT EXISTS (SELECT 1 FROM register_links l WHERE l.is_active AND (l.register_key = d.register_key OR l.target_register = d.register_key))`);
  found.inline_options = await q(`
    SELECT f.register_key || '.' || f.code AS k FROM register_fields f
    JOIN register_definitions d ON d.register_key = f.register_key AND d.enabled AND d.is_active
    WHERE f.is_active AND f.field_type = 'list' AND f.list_catalogue IS NULL AND jsonb_typeof(f.options) = 'array'`);
  found.untyped_ref = await q(`
    SELECT f.register_key || '.' || f.code AS k FROM register_fields f
    JOIN register_definitions d ON d.register_key = f.register_key AND d.enabled AND d.is_active
    WHERE f.is_active AND NOT f.derived AND f.field_type = 'text' AND f.code ~ '(_id|_no)$'
      AND NOT EXISTS (SELECT 1 FROM register_links l WHERE l.register_key = f.register_key AND l.field_code = f.code)
      AND NOT EXISTS (SELECT 1 FROM register_table_links t WHERE t.is_active AND t.register_key = f.register_key AND t.field_code = f.code)`);
  found.untyped_name_ref = await q(`
    SELECT f.register_key || '.' || f.code AS k FROM register_fields f
    JOIN register_definitions d ON d.register_key = f.register_key AND d.enabled AND d.is_active
    WHERE f.is_active AND NOT f.derived AND f.field_type = 'text'
      AND f.code ~ '(^|_)(contractor|supplier|company|party|owner|landlord|stakeholder|vendor|client|tenant)(_|$)'
      AND f.code !~ '(_id|_no)$'
      AND NOT EXISTS (SELECT 1 FROM register_links l WHERE l.register_key = f.register_key AND l.field_code = f.code)
      AND NOT EXISTS (SELECT 1 FROM register_table_links t WHERE t.is_active AND t.register_key = f.register_key AND t.field_code = f.code)`);
  found.orphan_list = await q(`
    SELECT c.code AS k FROM list_catalogues c
    WHERE c.is_active AND NOT EXISTS (SELECT 1 FROM register_fields f WHERE f.list_catalogue = c.code)`);
});
afterAll(async () => { await db.end(); });

const FIX: Record<keyof Baseline, string> = {
  no_links: 'declare at least one register_links row (Settings > Registers > Links) for the register, in the same PR',
  inline_options: 'move the options into a list catalogue (Settings > Registers > Lists) and set register_fields.list_catalogue',
  untyped_ref: 'make the field a declared link (register_links or register_table_links), a picker type (user, site, ...), mark it derived, or give a written reason in fixtures/links-settings-reasons.json',
  untyped_name_ref: 'make the field a declared link (register_links or register_table_links), a picker type (user, site, ...), mark it derived, or give a written reason in fixtures/links-settings-reasons.json',
  orphan_list: 'use the list in a register field, or remove it from the seed',
};

describe('links and Settings guard', () => {
  for (const cat of Object.keys(FIX) as (keyof Baseline)[]) {
    it(`${cat}: no new offender and no stale baseline entry`, () => {
      const accepted = cat === 'untyped_ref' || cat === 'untyped_name_ref' || cat === 'orphan_list' ? Object.keys(reasons[cat]) : [];
      const fresh = found[cat].filter((k) => !baseline[cat].includes(k) && !accepted.includes(k));
      const stale = baseline[cat].filter((k) => !found[cat].includes(k));
      if (fresh.length || stale.length) console.log(`links-settings-guard ${cat} offenders now: ${JSON.stringify(found[cat])}`);
      expect(fresh, `new ${cat} (${FIX[cat]})`).toEqual([]);
      expect(stale, `baseline entries of ${cat} that no longer offend: remove them from fixtures/links-settings-baseline.json`).toEqual([]);
    });
  }

  for (const cat of ['untyped_ref', 'untyped_name_ref', 'orphan_list'] as const) {
    it(`${cat}: every accepted entry has a reason and still offends`, () => {
      const entries = Object.entries(reasons[cat]);
      expect(entries.filter(([, why]) => why.trim().length < 40).map(([k]) => k), 'accepted entries need a written reason of 40+ characters').toEqual([]);
      expect(entries.map(([k]) => k).filter((k) => !found[cat].includes(k)), 'reasons that no longer offend: remove them from fixtures/links-settings-reasons.json').toEqual([]);
      expect(entries.map(([k]) => k).filter((k) => baseline[cat].includes(k)), 'an entry is either baseline debt or a reasoned acceptance, not both').toEqual([]);
    });
  }
});
