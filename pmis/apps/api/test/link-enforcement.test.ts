import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loggedIn, makeAdmin, startApp, superDb } from './helpers';
import { actor } from './wf-helpers';

/** FINAL-R5 / migration 1677 (contract 0.15.1096): the one switch turns the link checks on (or off) for every declared link. OFF by default. */
let app: NestExpressApplication;
let db: PgClient;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
afterAll(async () => {
  await db.end();
});

describe('link enforcement switch (FINAL-R5)', () => {
  it('is OFF by default, refuses a caller without the settings right, and flips the whole list audited with If-Match', async () => {
    // OFF by default: no seeded link enforces
    const seeded = await db.query(`SELECT count(*)::int AS n FROM register_links WHERE enforce OR same_site`);
    expect(seeded.rows[0].n).toBe(0);

    const a = await actor(app, db, { grants: [['sites', 'view']] });
    expect((await a.api.call('post', '/settings/register-links/enforce-all', { mode: 'enforce', reason: 'FINAL-R5 test' })).status).toBe(403);

    const api = await loggedIn(app, await makeAdmin(db));
    const cat = await api.call('get', '/settings/register-links');
    expect(cat.status).toBe(200);
    const tag = cat.headers['etag'] as string;

    expect((await api.call('post', '/settings/register-links/enforce-all', { mode: 'bogus', reason: 'FINAL-R5 test' }, { 'if-match': tag })).status).toBe(422);
    expect((await api.call('post', '/settings/register-links/enforce-all', { mode: 'enforce', reason: 'FINAL-R5 test' }, { 'if-match': '"999999999"' })).status).toBe(412);

    const on = await api.call('post', '/settings/register-links/enforce-all', { mode: 'enforce', reason: 'FINAL-R5 test: enforce all' }, { 'if-match': tag });
    expect(on.status).toBe(200);
    const links = on.body.links as { enabled: boolean; enforce: boolean; same_site: boolean }[];
    expect(links.length).toBeGreaterThan(10);
    expect(links.filter((l) => l.enabled).every((l) => l.enforce)).toBe(true);
    expect(links.every((l) => !l.same_site)).toBe(true);
    const audit = await db.query(`SELECT action FROM audit_log WHERE action = 'link_enforcement_update' ORDER BY id DESC LIMIT 1`);
    expect(audit.rows[0]?.action).toBe('link_enforcement_update');

    const sameSite = await api.call('post', '/settings/register-links/enforce-all', { mode: 'same_site', reason: 'FINAL-R5 test: same site' }, { 'if-match': on.headers['etag'] as string });
    expect(sameSite.status).toBe(200);

    const off = await api.call('post', '/settings/register-links/enforce-all', { mode: 'off', reason: 'FINAL-R5 test: back off' }, { 'if-match': sameSite.headers['etag'] as string });
    expect(off.status).toBe(200);
    expect((off.body.links as { enforce: boolean; same_site: boolean }[]).every((l) => !l.enforce && !l.same_site)).toBe(true);
  });
});
