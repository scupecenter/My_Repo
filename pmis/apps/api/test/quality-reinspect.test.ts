import type { NestExpressApplication } from '@nestjs/platform-express';
import { randomBytes } from 'node:crypto';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { G, Team, approveAll, createRec, recPath, team } from './reg-helpers';
import { actor } from './wf-helpers';

/**
 * B14 (F12, contract 0.15.9544): re-inspection of a failed Quality inspection. A new record of the same type and site, result Pending, linked to the failed one,
 * created through the normal create (rights, region and the L1/L2 route of a new record); the failed record is not changed; one open re-inspection at a time.
 */
const REGION = 4;
const U = randomBytes(3).toString('hex').toUpperCase();
let app: NestExpressApplication;
let db: PgClient;
let t: Team;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  t = await team(app, db, 'quality', 'quality', REGION);
});
afterAll(async () => {
  await db.end();
  await app.close();
});

const failed = async (code: string, type = 'qc', result = 'Fail') => {
  const r = await createRec(t, { record_code: code, description: 'Rebar cover too thin', severity: 'MAJOR', stage: 'CW QC', result }, { record_type: type });
  return approveAll(t, r.id as string, r.version as number);
};
const reinspect = (a: { api: Team['entry']['api'] }, id: string) => a.api.call('post', recPath('quality', id, '/reinspect'));

describe('re-inspection of a failed Quality inspection', () => {
  it('creates a linked Pending record with the copied fields, leaves the failed record alone, and allows one open re-inspection at a time', async () => {
    const f = await failed(`QC-${U}-1`);
    // allowed_actions are per caller: reinspect is offered to whoever may create Quality records (the entry holder), not to the approver whose response approveAll returns.
    const seenByEntry = await t.entry.api.call('get', recPath('quality', f.id as string));
    expect(seenByEntry.body.allowed_actions).toContain('reinspect');
    const res = await reinspect(t.entry, f.id as string);
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ state: 'entry', record_type: 'qc', site_id: t.site.id });
    expect(res.body.data).toMatchObject({ record_code: `QC-${U}-1-R1`, linked_record: `QC-${U}-1`, result: 'Pending', description: 'Rebar cover too thin', severity: 'MAJOR', stage: 'CW QC' });
    const old = await t.entry.api.call('get', recPath('quality', f.id as string));
    expect(old.body).toMatchObject({ state: 'approved', version: f.version });
    expect((await reinspect(t.entry, f.id as string)).status).toBe(409);
  });

  it('refuses a passed record, a snag, a record not yet approved, and a person without the create right; nothing is written', async () => {
    const pass = await failed(`QC-${U}-2`, 'qc', 'Pass');
    expect(pass.allowed_actions ?? []).not.toContain('reinspect');
    expect((await reinspect(t.entry, pass.id as string)).status).toBe(422);
    const snag = await failed(`SN-${U}-3`, 'snag', 'Fail');
    expect((await reinspect(t.entry, snag.id as string)).status).toBe(422);
    const draft = await createRec(t, { record_code: `QC-${U}-4`, result: 'Fail' }, { record_type: 'qc' });
    expect((await reinspect(t.entry, draft.id as string)).status).toBe(422);

    const f = await failed(`QC-${U}-5`);
    const viewer = await actor(app, db, { level: 'view', grants: G('quality', 'view'), regions: [REGION], modules: null });
    const seen = await viewer.api.call('get', recPath('quality', f.id as string));
    expect(seen.body.allowed_actions ?? []).not.toContain('reinspect');
    expect((await reinspect(viewer, f.id as string)).status).toBe(403);
    expect((await db.query(`SELECT count(*)::int AS n FROM register_records WHERE register_key = 'quality' AND data ->> 'linked_record' = $1`, [`QC-${U}-5`])).rows[0].n).toBe(0);
  });
});
