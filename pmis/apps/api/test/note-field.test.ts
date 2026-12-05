import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { G, PROC, createRec, patch, recPath, team } from './reg-helpers';
import { actor } from './wf-helpers';

/** E12: a note column type. A changed note notifies the people it names through the read filter of a comment mention; nobody else, nothing about who reads. */
const REGION = 5;
let app: NestExpressApplication;
let db: PgClient;
let before: unknown;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  before = (await db.query(`SELECT options FROM register_fields WHERE register_key = 'procurement' AND code = 'remark'`)).rows[0]?.options ?? null;
  await db.query(`UPDATE register_fields SET options = '{"format":"note"}'::jsonb WHERE register_key = 'procurement' AND code = 'remark'`);
});
afterAll(async () => {
  await db.query(`UPDATE register_fields SET options = $1::jsonb WHERE register_key = 'procurement' AND code = 'remark'`, [before === null ? null : JSON.stringify(before)]);
  await db.end();
  await app.close();
});

const mentions = async (id: string): Promise<number> => (await db.query(`SELECT count(*)::int AS n FROM notifications WHERE user_id = $1 AND kind = 'mention'`, [id])).rows[0].n;

describe('E12 note field', () => {
  it('the column admin knows the type', async () => {
    const eff = (await db.query(`SELECT rcol_eff_type('text', '{"format":"note"}'::jsonb) AS t, (rcol_storage('note', NULL, NULL, NULL)).o_options AS o`)).rows[0];
    expect(eff.t).toBe('note');
    expect(eff.o).toEqual({ format: 'note' });
  });

  it('notifies a named reader once per change, never a person who cannot read, and the field shows as a note', async () => {
    const t = await team(app, db, 'procurement', 'procurement', REGION);
    const reader = await actor(app, db, { level: 'view', grants: G('procurement', 'view'), regions: [REGION], modules: null });
    const wrongRegion = await actor(app, db, { level: 'view', grants: G('procurement', 'view'), regions: [1], modules: null });
    const noGrant = await actor(app, db, { level: 'view', grants: G('approvals', 'view'), regions: [REGION], modules: null });
    const rec = await createRec(t, { ...PROC, remark: `check @${reader.user.employeeId} @${wrongRegion.user.employeeId} @${noGrant.user.employeeId}` });
    expect([await mentions(reader.user.id), await mentions(wrongRegion.user.id), await mentions(noGrant.user.id)]).toEqual([1, 0, 0]);
    // the same text again is not a change
    const same = await patch(t.entry.api, 'procurement', rec.id, rec.version, { data: { remark: rec.data.remark } });
    expect(same.status).toBe(200);
    expect(await mentions(reader.user.id)).toBe(1);
    // a new text names the reader again
    const next = await patch(t.entry.api, 'procurement', rec.id, same.body.version, { data: { remark: `again @${reader.user.employeeId}` } });
    expect(next.status).toBe(200);
    expect(await mentions(reader.user.id)).toBe(2);
    const n = (await reader.api.call('get', '/notifications?kind=mention')).body.items[0];
    expect(n.link).toBe(`/registers/procurement/records/${rec.id}`);
    // an unknown number and a stranger look the same: no notice
    const quiet = await patch(t.entry.api, 'procurement', rec.id, next.body.version, { data: { remark: '@0000 @abcd' } });
    expect(quiet.status).toBe(200);
    expect(await mentions(reader.user.id)).toBe(2);
    const fields = (await t.entry.api.call('get', '/registers')).body.items.find((r: { register_key: string }) => r.register_key === 'procurement').fields as { code: string; format?: string }[];
    expect(fields.find((f) => f.code === 'remark')?.format).toBe('note');
    void recPath;
  });
});
