import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { superDb } from './helpers';

/** Migration 7110: the Lessons loop links (GR-10), declared once on the existing catalogue and list. */
let db: PgClient;
beforeAll(async () => { db = await superDb(); });
afterAll(async () => { await db.end(); });

describe('lessons loop links', () => {
  it('a lesson can be linked to a risk through the register link catalogue, check off', async () => {
    const r = await db.query(`SELECT l.target_register, l.enforce, l.is_active FROM register_links l WHERE l.register_key = 'lessons_learned' AND l.field_code = 'risk_entity_id'`);
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0].target_register).toBe('risks');
    expect(r.rows[0].enforce).toBe(false);
    expect(r.rows[0].is_active).toBe(true);
    const f = await db.query(`SELECT 1 FROM register_fields WHERE register_key = 'lessons_learned' AND code = 'risk_entity_id'`);
    expect(f.rows).toHaveLength(1);
  });
  it('a lesson can be linked to the contractor company through the register link catalogue, check off', async () => {
    const r = await db.query(`SELECT l.target_register, l.target_record_type, l.enforce, l.is_active FROM register_links l WHERE l.register_key = 'lessons_learned' AND l.field_code = 'contractor_record_id'`);
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0].target_register).toBe('contractors');
    expect(r.rows[0].target_record_type).toBe('company');
    expect(r.rows[0].enforce).toBe(false);
    expect(r.rows[0].is_active).toBe(true);
    const f = await db.query(`SELECT 1 FROM register_fields WHERE register_key = 'lessons_learned' AND code = 'contractor_record_id'`);
    expect(f.rows).toHaveLength(1);
  });
  it('the NCR link has its field, or neither exists while the NCR register is not installed', async () => {
    const f = await db.query(`SELECT 1 FROM register_fields WHERE register_key = 'lessons_learned' AND code = 'ncr_record_id'`);
    const l = await db.query(`SELECT 1 FROM register_links WHERE register_key = 'lessons_learned' AND field_code = 'ncr_record_id'`);
    expect(l.rows.length).toBeLessThanOrEqual(f.rows.length);
  });
  it('applied to the template and the checklist are choices of the LessonAppliedTo list, which stays open', async () => {
    const v = await db.query(`SELECT code FROM list_values WHERE catalogue_code = 'LessonAppliedTo' AND code IN ('Template', 'Checklist')`);
    expect(v.rows.map((x: { code: string }) => x.code).sort()).toEqual(['Checklist', 'Template']);
    const c = await db.query(`SELECT allow_other FROM list_catalogues WHERE code = 'LessonAppliedTo'`);
    expect(c.rows[0].allow_other).toBe(true);
  });
});
