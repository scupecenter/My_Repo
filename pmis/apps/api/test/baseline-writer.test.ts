import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { actor, Actor, makeSite, plainAdmin } from './wf-helpers';

/** F-3 (migration 4126, contract 0.15.4126): the baseline writer. Draft from the plan in force, the milestone order rule of mapping.csv
 * line 22, approve supersedes the version in force, and the `baseline` module gates the doors. */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
beforeAll(async () => { app = await startApp(); db = await superDb(); admin = await plainAdmin(app, db); });
afterAll(async () => { await db.end(); });

const R = 'the reason for the change';

describe('baseline writer (F-3)', () => {
  it('create seeds a draft from the plan in force; approve supersedes; the order rule holds; the module gates', async () => {
    const site = await makeSite(db);

    // first version: empty draft, entries saved per site and milestone
    const v1 = (await admin.api.call('post', '/settings/baseline/versions', { label: 'F-3 first', reason: R }));
    expect(v1.status).toBe(200);
    const id1 = v1.body.id as string;
    expect(v1.body).toMatchObject({ status: 'draft', entries: 0 });

    // a milestone baseline follows the baseline of the previous milestone
    const bad = await admin.api.call('put', `/settings/baseline/versions/${id1}/entries`, { site_id: site.id, milestone_code: 'MS2', baseline_date: '2031-01-10', reason: R });
    expect(bad.status).toBe(200);
    const before_ = await admin.api.call('put', `/settings/baseline/versions/${id1}/entries`, { site_id: site.id, milestone_code: 'MS1', baseline_date: '2031-01-15', reason: R });
    expect(before_.status).toBe(422);
    expect(before_.body.errors?.[0]?.code).toBe('before_previous_milestone');
    const ok = await admin.api.call('put', `/settings/baseline/versions/${id1}/entries`, { site_id: site.id, milestone_code: 'MS1', baseline_date: '2031-01-05', reason: R });
    expect(ok.status).toBe(200);
    // ... and not after the next milestone's saved baseline
    const after_ = await admin.api.call('put', `/settings/baseline/versions/${id1}/entries`, { site_id: site.id, milestone_code: 'MS1', baseline_date: '2031-02-01', reason: R });
    expect(after_.status).toBe(422);
    expect(after_.body.errors?.[0]?.code).toBe('after_next_milestone');

    // approve puts it in force
    const a1 = await admin.api.call('post', `/settings/baseline/versions/${id1}/approve`, { reason: R });
    expect(a1.status).toBe(200);
    expect(a1.body.status).toBe('approved');
    // an approved version is not edited
    expect((await admin.api.call('put', `/settings/baseline/versions/${id1}/entries`, { site_id: site.id, milestone_code: 'MS1', baseline_date: '2031-01-06', reason: R })).status).toBe(409);
    // the audit rows exist
    const audit = await db.query(`SELECT count(*)::int AS n FROM audit_log WHERE entity_type = 'baseline_version' AND entity_id = $1`, [id1]);
    expect(audit.rows[0].n).toBeGreaterThanOrEqual(3);

    // a re-baseline starts from the plan in force
    const v2 = (await admin.api.call('post', '/settings/baseline/versions', { label: 'F-3 second', reason: R })).body;
    expect(v2.entries).toBe(2);
    const one = (await admin.api.call('get', `/settings/baseline/versions/${v2.id}`)).body;
    expect(one.entries.find((e: any) => e.site_id === site.id && e.milestone_code === 'MS2')).toMatchObject({ baseline_date: '2031-01-10' });

    // approving the second supersedes the first
    expect((await admin.api.call('post', `/settings/baseline/versions/${v2.id}/approve`, { reason: R })).status).toBe(200);
    const list = (await admin.api.call('get', '/settings/baseline/versions')).body.items as any[];
    expect(list.find((v) => v.id === id1)?.status).toBe('superseded');

    // the `baseline` module gates the doors: a user without the delegation gets 403
    const outsider = await actor(app, db);
    expect((await outsider.api.call('get', '/settings/baseline/versions')).status).toBe(403);
    expect((await outsider.api.call('post', '/settings/baseline/versions', { label: 'x', reason: R })).status).toBe(403);
  });
});
