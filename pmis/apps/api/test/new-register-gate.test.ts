import type { Client as PgClient } from 'pg';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { superDb } from './helpers';

/**
 * CI gate of the new-register checklist (FINAL-S1, extends links-settings-guard.test.ts): an enabled, active register ships with everything the
 * platform builds around a register, in the same PR as the register. It reads the migrated database, so it sees every migration.
 *
 * A ratchet over `fixtures/new-register-gate-baseline.json` (the gaps known when the gate was added): a NEW gap fails; a baseline entry that is
 * no longer a gap also fails, so the file only shrinks. Categories:
 *   no_matrix_row     no matrix_cells row for the register (its Responsibility Matrix row has no cell yet).
 *   no_arabic_name    register_definitions.name_ar empty.
 *   no_arabic_label   an active field with an empty label_ar.
 *   no_template       no template_definitions row (the import template; tpl_sync_all creates it).
 *   no_expiry_alert   the register has an active date field named *expir* or *valid_to* and is not in the `expiry.radar` setting.
 *   no_dashboard_card the register has no card in the dashboard catalogue (the per-register hook of migration 1981 appends one card
 *                     `register_<key>` per enabled, active register, so a gap means the hook stopped covering it).
 *   no_autofill_rule  an active register_links row of the register has no active auto-fill rule in register_link_fills (0772: approval
 *                     fills the linked record; edited in Settings, seeded empty).
 */
type Baseline = Record<'no_matrix_row' | 'no_arabic_name' | 'no_arabic_label' | 'no_template' | 'no_expiry_alert' | 'no_dashboard_card' | 'no_autofill_rule', string[]>;
const baseline = JSON.parse(readFileSync(join(__dirname, 'fixtures', 'new-register-gate-baseline.json'), 'utf8')) as Baseline;

let db: PgClient;
/** Other test files create registers (custom_*) in the same database; they are not seed data, so they are not judged. */
const TEST_ARTIFACT = /^(custom_|F17|P5Test|Zl[a-z]{2}[0-9a-f]{6})/;
const found: Baseline = { no_matrix_row: [], no_arabic_name: [], no_arabic_label: [], no_template: [], no_expiry_alert: [], no_dashboard_card: [], no_autofill_rule: [] };
const LIVE = `JOIN register_definitions d ON d.register_key = f.register_key AND d.enabled AND d.is_active`;

beforeAll(async () => {
  db = await superDb();
  const q = async (sql: string): Promise<string[]> => (await db.query<{ k: string }>(sql)).rows.map((r) => r.k).filter((k) => !TEST_ARTIFACT.test(k)).sort();
  found.no_matrix_row = await q(`SELECT d.register_key AS k FROM register_definitions d WHERE d.enabled AND d.is_active
    AND NOT EXISTS (SELECT 1 FROM matrix_cells c WHERE c.register_key = d.register_key)`);
  found.no_arabic_name = await q(`SELECT d.register_key AS k FROM register_definitions d WHERE d.enabled AND d.is_active AND (d.name_ar IS NULL OR btrim(d.name_ar) = '')`);
  found.no_arabic_label = await q(`SELECT f.register_key || '.' || f.code AS k FROM register_fields f ${LIVE} WHERE f.is_active AND (f.label_ar IS NULL OR btrim(f.label_ar) = '')`);
  found.no_template = await q(`SELECT d.register_key AS k FROM register_definitions d WHERE d.enabled AND d.is_active
    AND NOT EXISTS (SELECT 1 FROM template_definitions t WHERE t.register_key = d.register_key)`);
  found.no_expiry_alert = await q(`SELECT DISTINCT f.register_key AS k FROM register_fields f ${LIVE}
    WHERE f.is_active AND f.field_type = 'date' AND f.code ~ '(expir|valid_to)'
      AND NOT EXISTS (SELECT 1 FROM settings s WHERE s.key = 'expiry.radar' AND s.value -> 'registers' ? f.register_key)`);
  found.no_dashboard_card = await q(`SELECT d.register_key AS k FROM register_definitions d WHERE d.enabled AND d.is_active
    AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(public.dashboard_settings_json() -> 'catalogue' -> 'cards') c WHERE c ->> 'code' = 'register_' || d.register_key)`);
  found.no_autofill_rule = await q(`SELECT l.register_key || '.' || l.field_code AS k FROM register_links l
    JOIN register_definitions d ON d.register_key = l.register_key AND d.enabled AND d.is_active
    WHERE l.is_active
      AND NOT EXISTS (SELECT 1 FROM register_link_fills f WHERE f.register_key = l.register_key AND f.link_field = l.field_code AND f.is_active)`);
});
afterAll(async () => { await db.end(); });

const FIX: Record<keyof Baseline, string> = {
  no_matrix_row: 'add the register row to the Responsibility Matrix (matrix_cells) in the same PR',
  no_arabic_name: 'set register_definitions.name_ar',
  no_arabic_label: 'set label_ar on every field of the register',
  no_template: 'run tpl_sync_all in the migration so the register has its import template',
  no_expiry_alert: 'add the register and its date field to the expiry.radar setting',
  no_dashboard_card: 'the per-register dashboard card hook (migration 1981) covers every enabled active register; find why this one is missing',
  no_autofill_rule: 'add the auto-fill rules of the register links (register_link_fills rows) in the same PR',
};

describe('new-register checklist gate', () => {
  for (const cat of Object.keys(FIX) as (keyof Baseline)[]) {
    it(`${cat}: no new gap and no stale baseline entry`, () => {
      const fresh = found[cat].filter((k) => !baseline[cat].includes(k));
      const stale = baseline[cat].filter((k) => !found[cat].includes(k));
      if (fresh.length || stale.length) console.log(`new-register-gate ${cat} gaps now: ${JSON.stringify(found[cat])}`);
      expect(fresh, `new ${cat} (${FIX[cat]})`).toEqual([]);
      expect(stale, `baseline entries of ${cat} that are no longer gaps: remove them from fixtures/new-register-gate-baseline.json`).toEqual([]);
    });
  }
});
