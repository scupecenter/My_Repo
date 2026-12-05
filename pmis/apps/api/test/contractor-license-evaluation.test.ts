import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { superDb } from './helpers';

/** AH-02 (migration 4227): the shape of the migration, read from the file (no database). */
const sql = readFileSync(join(__dirname, '../../../db/sql/4227_contractor_license_evaluation.sql'), 'utf8');
const mirror = readFileSync(join(__dirname, '../prisma/migrations/4227_contractor_license_evaluation/migration.sql'), 'utf8');

describe('4227 contractor licence and evaluation link', () => {
  it('is mirrored and additive', () => {
    expect(mirror).toBe(sql);
    expect(sql).not.toMatch(/DROP |DELETE |CREATE TABLE|GRANT |ALTER TABLE/i);
  });
  it('does not add scope or active status again', () => {
    expect(sql).not.toMatch(/'contract_scopes'|'company_status'|'contract_status'/);
  });
});

describe('4227 contractor licence and evaluation link, in the database', () => {
  let db: PgClient;
  beforeAll(async () => { db = await superDb(); });
  afterAll(async () => { await db.end(); });
  it('adds the licence fields in order, with a date field the alert rules can offer', async () => {
    const r = await db.query("SELECT code, field_type, list_catalogue FROM register_fields WHERE register_key = 'contractors' AND (code LIKE 'license_%' OR code = 'evaluation_meeting_id') ORDER BY sort_order");
    expect(r.rows.map((x: { code: string }) => x.code)).toEqual(['license_no', 'license_issued', 'license_expiry', 'license_status', 'evaluation_meeting_id']);
    expect(r.rows.find((x: { code: string }) => x.code === 'license_expiry')).toMatchObject({ field_type: 'date' });
    expect(r.rows.find((x: { code: string }) => x.code === 'license_status')).toMatchObject({ list_catalogue: 'ContractorLicenseStatus' });
  });
  it('seeds the editable list and the declared link to meetings (check off)', async () => {
    expect((await db.query("SELECT count(*)::int AS n FROM list_values WHERE catalogue_code = 'ContractorLicenseStatus'")).rows[0].n).toBe(5);
    expect((await db.query("SELECT target_register, enforce FROM register_links WHERE register_key = 'contractors' AND field_code = 'evaluation_meeting_id'")).rows[0]).toEqual({ target_register: 'meetings', enforce: false });
  });
});
