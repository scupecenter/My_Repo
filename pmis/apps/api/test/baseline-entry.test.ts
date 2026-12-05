import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { actor, type Actor, makeSite, plainAdmin } from './wf-helpers';

/** Migration 8061: the entry door on top of the baseline writer (8024). The milestone order rules of mapping.csv line 22, drafts only, the `baseline` module gates. */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
beforeAll(async () => { app = await startApp(); db = await superDb(); admin = await plainAdmin(app, db); });
afterAll(async () => { await db.end(); await app.close(); });

const R = 'the reason for the change';

describe('baseline entries (8061)', () => {
  it('saves a date in a draft, keeps the milestone order, refuses an approved version, and is gated', async () => {
    const site = await makeSite(db);
    const d = await admin.api.call('post', '/baselines', { label: 'Entry test', reason: R });
    expect(d.status, JSON.stringify(d.body)).toBe(201);
    const id = d.body.id as string;
    const put = (code: string, date: string | null) => admin.api.call('put', `/baselines/${id}/entries`, { site_id: site.id, milestone_code: code, baseline_date: date, reason: R });
    expect((await put('MS2', '2031-01-10')).status).toBe(200);
    const before_ = await put('MS1', '2031-01-15');
    expect(before_.status).toBe(422);
    expect(JSON.stringify(before_.body)).toContain('after_next_milestone');
    expect((await put('MS1', '2031-01-05')).status).toBe(200);
    const late = await put('MS2', '2031-01-01');
    expect(late.status).toBe(422);
    expect(JSON.stringify(late.body)).toContain('before_previous_milestone');
    expect((await put('NOPE', '2031-01-05')).status).toBe(422);
    const one = (await admin.api.call('get', `/baselines/${id}`)).body;
    expect(one.entries.find((e: any) => e.site_id === site.id && e.milestone_code === 'MS1')).toMatchObject({ baseline_date: '2031-01-05' });
    const audit = await db.query(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'baseline_entry_save' AND entity_id = $1`, [id]);
    expect(audit.rows[0].n).toBe(2);
    expect((await admin.api.call('post', `/baselines/${id}/approve`, { reason: R })).status).toBe(200);
    expect((await put('MS1', '2031-01-06')).status).toBe(409);
    const outsider = await actor(app, db);
    expect((await outsider.api.call('get', `/baselines/${id}`)).status).toBe(403);
    expect((await outsider.api.call('put', `/baselines/${id}/entries`, { site_id: site.id, milestone_code: 'MS1', baseline_date: '2031-01-06', reason: R })).status).toBe(403);
  });

  it('the application role reads the baseline tables but cannot write them (8065)', async () => {
    const has = (await db.query(`SELECT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') AS e`)).rows[0].e as boolean;
    if (!has) return;
    for (const t of ['baseline_versions', 'baseline_entries']) {
      const p = (await db.query(
        `SELECT has_table_privilege('pmis_app', $1, 'SELECT') AS s, has_table_privilege('pmis_app', $1, 'INSERT') AS i,
                has_table_privilege('pmis_app', $1, 'UPDATE') AS u, has_table_privilege('pmis_app', $1, 'DELETE') AS d`, [t])).rows[0];
      expect(p, t).toEqual({ s: true, i: false, u: false, d: false });
    }
  });
});
