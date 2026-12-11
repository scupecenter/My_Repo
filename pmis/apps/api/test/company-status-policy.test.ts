import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loggedIn, makeAdmin, startApp, superDb } from './helpers';
import { actor } from './wf-helpers';

/** Q294 (migration 0880): a Suspended or Blacklisted company is blocked on new orders by default; the choice 'warn' keeps it selectable. */
let app: NestExpressApplication;
let db: PgClient;
beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
afterAll(async () => {
  await db.end();
});

describe('company status policy (Q294)', () => {
  it('defaults to block, needs Contractors view to read and an admin with a reason and If-Match to change, and is audited', async () => {
    const plain = await actor(app, db, { grants: [['sites', 'view']] });
    expect((await plain.api.call('get', '/settings/company-status-policy')).status).toBe(403);
    const api = await loggedIn(app, await makeAdmin(db));
    const g = await api.call('get', '/settings/company-status-policy');
    expect(g.status).toBe(200);
    expect(g.body.status_block).toBe('block');
    const h = { 'If-Match': `"${g.body.version}"` };
    expect((await api.call('put', '/settings/company-status-policy', { status_block: 'warn', reason: 'x' }, h)).status).toBe(422);
    expect((await api.call('put', '/settings/company-status-policy', { status_block: 'maybe', reason: 'test choice' }, h)).status).toBe(422);
    const ok = await api.call('put', '/settings/company-status-policy', { status_block: 'warn', reason: 'test warn only' }, h);
    expect(ok.status).toBe(200);
    expect(ok.body.status_block).toBe('warn');
    expect((await api.call('put', '/settings/company-status-policy', { status_block: 'block', reason: 'test stale' }, h)).status).toBe(412);
    expect((await plain.api.call('put', '/settings/company-status-policy', { status_block: 'block', reason: 'test no right' }, { 'If-Match': `"${ok.body.version}"` })).status).toBe(403);
    const au = await db.query(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'company_status_policy'`);
    expect(au.rows[0].n).toBeGreaterThanOrEqual(1);
    const back = await api.call('put', '/settings/company-status-policy', { status_block: 'block', reason: 'test restore' }, { 'If-Match': `"${ok.body.version}"` });
    expect(back.status).toBe(200);
    expect(back.body.status_block).toBe('block');
  });

  it('the policy decides whether a Suspended company keeps its party active (the rule of catalog_on_approved)', async () => {
    const rows = async () => (await db.query(`SELECT public.company_status_blocks() AS b`)).rows[0].b as boolean;
    expect(await rows()).toBe(true);
    const def = (await db.query(`SELECT pg_get_functiondef('public.catalog_on_approved()'::regprocedure) AS d`)).rows[0].d as string;
    expect(def).toContain('company_status_blocks');
  });
});
