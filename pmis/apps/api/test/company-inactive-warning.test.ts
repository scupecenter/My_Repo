import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loggedIn, makeAdmin, startApp, superDb } from './helpers';

/** Migration 9527 (K2b + automation 2): a Procurement draft that picks a suspended or blacklisted company gets the company_inactive save warning; warn only, never a block. */
let app: NestExpressApplication;
let db: PgClient;
beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
afterAll(async () => {
  await db.end();
  await app.close();
});

type W = { kind: string; message: string; status?: string };

/** A party plus its current approved company record (the shape catalog_on_approved keeps: entity id = party id). */
const mkCompany = async (name: string, status: string | null): Promise<string> => {
  const p = await db.query(`INSERT INTO external_parties (name, type, is_active) VALUES ($1, 'cw_contractor', true) RETURNING id`, [name]);
  const id = p.rows[0].id as string;
  if (status !== null) {
    await db.query(
      `INSERT INTO register_records (entity_id, register_key, record_type, is_global, state, is_current, levels_required, data)
       VALUES ($1, 'contractors', 'company', true, 'approved', true, 1, $2::jsonb)`,
      [id, JSON.stringify({ contractor_name: name, company_status: status })],
    );
  }
  return id;
};

describe('company_inactive save warning', () => {
  it('warns on a suspended and on a blacklisted company, never on an active one, a party without a record or no party', async () => {
    const api = await loggedIn(app, await makeAdmin(db));
    const tag = `CIW${Date.now()}`;
    const suspended = await mkCompany(`${tag} Suspended`, 'suspended');
    const blacklisted = await mkCompany(`${tag} Blacklisted`, 'blacklisted');
    const active = await mkCompany(`${tag} Active`, 'active');
    const noRecord = await mkCompany(`${tag} NoRecord`, null);
    const ask = async (party: string | null) =>
      (await api.call('get', '/registers/procurement/save-warnings').query({ data: JSON.stringify(party ? { external_party_id: party } : {}) })).body.warnings as W[];

    const ws = await ask(suspended);
    expect(ws.find((w) => w.kind === 'company_inactive')?.status).toBe('suspended');
    const wb = await ask(blacklisted);
    expect(wb.find((w) => w.kind === 'company_inactive')?.status).toBe('blacklisted');
    expect(wb.find((w) => w.kind === 'company_inactive')?.message).toContain('blacklisted');
    for (const party of [active, noRecord, null]) {
      const w = await ask(party);
      expect(w.some((x) => x.kind === 'company_inactive')).toBe(false);
    }
  });

  it('the six K2b fields and the order value field are seeded, and the Contractor column warns on duplicates', async () => {
    const f = await db.query(`SELECT code, field_type, section, sort_order FROM register_fields WHERE (register_key = 'contractors' AND code LIKE 'suspend_%' OR code LIKE 'blacklist_%') OR (register_key = 'procurement' AND code = 'order_value') ORDER BY register_key, sort_order`);
    expect(f.rows.map((r) => `${r.register_key}.${r.code}`)).toEqual([
      'contractors.suspend_reason', 'contractors.suspend_date', 'contractors.suspend_by', 'contractors.blacklist_reason', 'contractors.blacklist_date', 'contractors.blacklist_by', 'procurement.order_value',
    ]);
    expect(f.rows.find((r) => r.code === 'suspend_by')?.field_type).toBe('user');
    expect(f.rows.find((r) => r.code === 'order_value')?.field_type).toBe('number');
    const w = await db.query(`SELECT warn_duplicates FROM register_fields WHERE register_key = 'contractors' AND code = 'contractor_name'`);
    expect(w.rows[0]?.warn_duplicates).toBe(true);
  });

  it('a company record accepts the six fields at submit (validator wrap)', async () => {
    const tag = `CIW${Date.now()}V`;
    const p = await db.query(`INSERT INTO external_parties (name, type, is_active) VALUES ($1, 'cw_contractor', true) RETURNING id`, [tag]);
    const r = await db.query(
      `INSERT INTO register_records (entity_id, register_key, record_type, is_global, state, is_current, levels_required, data)
       VALUES ($1, 'contractors', 'company', true, 'entry', false, 1, $2::jsonb) RETURNING id`,
      [p.rows[0].id, JSON.stringify({ contractor_name: tag, company_status: 'suspended', suspend_reason: 'Late twice', suspend_date: '2026-10-15', blacklist_reason: '', blacklist_date: '', blacklist_by: '' })],
    );
    const errs = await db.query(`SELECT public.reg_validate($1) AS errs`, [r.rows[0].id]);
    const na = (errs.rows[0].errs as { code: string; path: string }[]).filter((e) => e.code === 'not_applicable');
    expect(na).toEqual([]);
  });
});
