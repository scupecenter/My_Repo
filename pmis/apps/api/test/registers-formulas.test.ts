import type { NestExpressApplication } from '@nestjs/platform-express';
import { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDbRcols } from './helpers';
import { recPath, team, withHolders, type Team } from './reg-helpers';
import { Actor, plainAdmin } from './wf-helpers';

/**
 * C3-7 (migration 10422, contract 0.15.10422): formulas and editable computed columns in register grids.
 * Its own columns on the risks register of the register-columns database (TEST_DATABASE_URL_RCOLS): the register-columns
 * suite owns gecol there, so nothing here touches its columns. The module key and the required fields of risks are read live
 * from GET /registers, never hard-coded. Tests build on one another, in order.
 */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
let t: Team;
let requiredData: Record<string, unknown>;
let siteScoped = false;

const REASON = 'C3-7 test';
const F = '/registers/risks/fields';
const etag = (res: { headers: Record<string, unknown> }): string => String(res.headers.etag);

/** A value for every required field of the register, by type, so a record can be created. */
const fillRequired = (fields: { code: string; type: string; required?: boolean; read_only?: boolean; options?: { value: string }[] }[]): Record<string, unknown> => {
  const data: Record<string, unknown> = {};
  for (const f of fields) {
    if (!f.required || f.read_only || f.type === 'computed') continue;
    switch (f.type) {
      case 'text': case 'long_text': case 'email': case 'phone': case 'link': data[f.code] = 'C37'; break;
      case 'number': case 'currency': case 'percentage': data[f.code] = 1; break;
      case 'date': data[f.code] = '2026-01-05'; break;
      case 'datetime': data[f.code] = '2026-01-05T10:00:00Z'; break;
      case 'yes_no': data[f.code] = true; break;
      case 'list': data[f.code] = f.options?.[0]?.value ?? (() => { throw new Error(`no option to fill required list ${f.code}`); })(); break;
      case 'multi_list': data[f.code] = f.options?.[0] ? [f.options[0].value] : (() => { throw new Error(`no option to fill required list ${f.code}`); })(); break;
      case 'user': data[f.code] = t.entry.user.id; break;
      case 'multi_user': data[f.code] = [t.entry.user.id]; break;
      case 'site': data[f.code] = t.site.id; break;
      case 'multi_site': data[f.code] = [t.site.id]; break;
      default: throw new Error(`cannot fill required field ${f.code} of type ${f.type}`);
    }
  }
  return data;
};

const screen = async () => (await admin.api.call('get', F)).body as { register: { version: number }; fields: { code: string; type: string; version: number; formula?: unknown }[] };
const field = async (code: string) => (await screen()).fields.find((f) => f.code === code);
const setFormulas = async (enabled: boolean) => {
  const scr = await admin.api.call('get', F);
  const res = await admin.api.call('put', '/registers/risks/formulas', { enabled, reason: REASON }, { 'If-Match': etag(scr) });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return res.body as { formulas_enabled: boolean; version: number };
};
const mkRec = async (data: Record<string, unknown>) =>
  withHolders(db, t, () => t.entry.api.call('post', recPath('risks'), { ...(siteScoped ? { site_id: t.site.id } : {}), data: { ...requiredData, ...data } }));
const getRec = async (id: string) => (await t.entry.api.call('get', recPath('risks', id))).body as { data: Record<string, unknown>; version: number };

beforeAll(async () => {
  app = await startApp({ databaseUrl: process.env.TEST_DATABASE_URL_RCOLS as string });
  db = await superDbRcols();
  admin = await plainAdmin(app, db, true);
  const defs = (await admin.api.call('get', '/registers')).body.items as { register_key: string; module_key: string; site_scoped: boolean; fields: { code: string; type: string; required?: boolean; read_only?: boolean; options?: { value: string }[] }[] }[];
  const risks = defs.find((d) => d.register_key === 'risks');
  expect(risks).toBeDefined();
  siteScoped = risks!.site_scoped;
  t = await team(app, db, 'risks', risks!.module_key, 9);
  requiredData = fillRequired(risks!.fields);
});

afterAll(async () => {
  await db.end();
  await app.close();
});

describe('C3-7: formulas and editable computed columns (migration 10422)', () => {
  it('formulas are off by default, and a computed column is refused while off (403)', async () => {
    const states = (await admin.api.call('get', '/settings/register-state')).body.items as { register_key: string; formulas_enabled?: boolean }[];
    expect(states.find((s) => s.register_key === 'risks')?.formulas_enabled).toBe(false);
    const r = await admin.api.call('post', F, { code: 'c37_off', label_en: 'Off', field_type: 'computed', formula: { op: 'sum', a: 'c37_a', b: 'c37_b' }, reason: REASON });
    expect(r.status).toBe(403);
    expect(r.body.code).toBe('action_forbidden');
  });

  it('the switch turns formulas on (audited, ETag)', async () => {
    const r = await setFormulas(true);
    expect(r.formulas_enabled).toBe(true);
    const audit = await db.query(`SELECT after FROM audit_log WHERE action = 'register_formulas_set' AND entity_id = 'risks' ORDER BY created_at DESC LIMIT 1`);
    expect(audit.rows[0]?.after).toMatchObject({ formulas_enabled: true });
  });

  it('a formula can be tested before saving it (no write)', async () => {
    for (const c of [
      { code: 'c37_a', label_en: 'A', field_type: 'number' },
      { code: 'c37_b', label_en: 'B', field_type: 'number' },
      { code: 'c37_d_a', label_en: 'Start', field_type: 'date' },
      { code: 'c37_d_b', label_en: 'End', field_type: 'date' },
    ]) {
      const r = await admin.api.call('post', F, { ...c, reason: REASON });
      expect(r.status, JSON.stringify(r.body)).toBe(201);
    }
    const url = '/registers/risks/fields/formula-test';
    const ok = await admin.api.call('post', url, { formula: { expr: { op: 'add', args: [{ field: 'c37_a' }, { field: 'c37_b' }] } }, data: { c37_a: 2, c37_b: 3 } });
    expect(ok.status).toBe(200);
    expect(ok.body).toEqual({ value: 5 });
    const zero = await admin.api.call('post', url, { formula: { expr: { op: 'div', args: [{ field: 'c37_a' }, { const: 0 }] } }, data: { c37_a: 2 } });
    expect(zero.status).toBe(200);
    expect(zero.body).toEqual({ value: null });
    const days = await admin.api.call('post', url, { formula: { op: 'days_between', a: 'c37_d_a', b: 'c37_d_b' }, data: { c37_d_a: '2026-01-01', c37_d_b: '2026-01-05' } });
    expect(days.status).toBe(200);
    expect(days.body).toEqual({ value: 4 });
    const bad = await admin.api.call('post', url, { formula: { expr: { op: 'add', args: [{ field: 'nope' }, { field: 'c37_b' }] } }, data: { c37_b: 3 } });
    expect(bad.status).toBe(422);
    expect((await t.entry.api.call('post', url, { formula: { expr: { op: 'add', args: [{ field: 'c37_a' }, { field: 'c37_b' }] } }, data: { c37_a: 2, c37_b: 3 } })).status).toBe(403);
  });

  it('a computed column is created, served on the definition, and filled at save', async () => {
    const r = await admin.api.call('post', F, { code: 'c37_total', label_en: 'Total', field_type: 'computed', formula: { op: 'sum', a: 'c37_a', b: 'c37_b', metric_key: 'pmo.risk.exposure' }, in_list: true, reason: REASON });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(await field('c37_total')).toMatchObject({ type: 'computed', formula: { op: 'sum', a: 'c37_a', b: 'c37_b', metric_key: 'pmo.risk.exposure' } });
    const defs = (await t.entry.api.call('get', '/registers')).body.items as { register_key: string; fields: { code: string; type: string; formula?: unknown }[] }[];
    const total = defs.find((d) => d.register_key === 'risks')?.fields.find((f) => f.code === 'c37_total');
    expect(total?.type).toBe('computed');
    expect(total?.formula).toEqual({ op: 'sum', a: 'c37_a', b: 'c37_b', metric_key: 'pmo.risk.exposure' });
    const typed = await mkRec({ c37_a: 4, c37_b: 6.5, c37_total: 5 });
    expect(typed.status).toBe(422);
    const made = await mkRec({ c37_a: 4, c37_b: 6.5 });
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    expect(made.body.data.c37_total).toBe(10.5);
    (globalThis as { c37RecordId?: string }).c37RecordId = made.body.id as string;
  });

  it('the formula can be edited, and the change is audited with before and after', async () => {
    const cur = await field('c37_total');
    const r = await admin.api.call('patch', `${F}/c37_total`, { formula: { op: 'product', a: 'c37_a', b: 'c37_b', metric_key: 'pmo.risk.exposure' }, reason: REASON }, { 'If-Match': `"${cur!.version}"` });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(await field('c37_total')).toMatchObject({ formula: { op: 'product', a: 'c37_a', b: 'c37_b' } });
    const audit = await db.query(`SELECT before, after FROM audit_log WHERE action = 'register_field_update' AND entity_id = 'risks:c37_total' AND after -> 'formula' ->> 'op' = 'product' ORDER BY created_at DESC LIMIT 1`);
    expect(audit.rows[0]?.before?.formula).toMatchObject({ op: 'sum' });
    expect(audit.rows[0]?.after?.formula).toMatchObject({ op: 'product' });
  });

  it('a recompute refreshes the stored values after a formula change', async () => {
    const id = (globalThis as { c37RecordId?: string }).c37RecordId!;
    const before = await getRec(id);
    expect(before.data.c37_total).toBe(10.5);
    const res = await admin.api.call('post', '/registers/risks/records/recompute', {});
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.records).toBeGreaterThanOrEqual(1);
    expect(res.body).toMatchObject({ register_key: 'risks', recomputed: 1, rejected: 0 });
    expect(res.body.unchanged).toBe(res.body.records - 1);
    expect(typeof res.body.bulk_action_id).toBe('string');
    const after = await getRec(id);
    expect(after.data.c37_total).toBe(26);
    const ops = await db.query(`SELECT kind, rows_created, rows_rejected, status FROM register_bulk_operations WHERE bulk_action_id = $1`, [res.body.bulk_action_id]);
    expect(ops.rows).toEqual([{ kind: 'recompute', rows_created: 1, rows_rejected: 0, status: 'done' }]);
    const again = await admin.api.call('post', '/registers/risks/records/recompute', {});
    expect(again.status).toBe(200);
    expect(again.body).toMatchObject({ recomputed: 0, rejected: 0 });
    expect(again.body.unchanged).toBe(again.body.records);
  });

  it('turning formulas off refuses a new formula (and leaves the switch off)', async () => {
    const r = await setFormulas(false);
    expect(r.formulas_enabled).toBe(false);
    const add = await admin.api.call('post', F, { code: 'c37_off2', label_en: 'Off 2', field_type: 'computed', formula: { op: 'sum', a: 'c37_a', b: 'c37_b' }, reason: REASON });
    expect(add.status).toBe(403);
    expect(add.body.code).toBe('action_forbidden');
  });
});
