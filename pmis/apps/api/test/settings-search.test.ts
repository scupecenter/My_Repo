import type { NestExpressApplication } from '@nestjs/platform-express';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Api, startApp } from './helpers';
import { G } from './reg-helpers';
import { Actor, actor, plainAdmin } from './wf-helpers';

/**
 * Migration 10341 (contract 0.15.10341): the deep settings search (C2-2). The server
 * searches the catalogue of every setting (key, group, section, titles, descriptions
 * and synonyms, Arabic and English) and answers the total, the match counts per
 * group and one page of hits with a deep link (C2-1) each. The suite runs in its own
 * database (TEST_DATABASE_URL_SRCH).
 */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor; // a System Admin with step-up
let plain: Actor; // a user with the Sites module only

beforeAll(async () => {
  app = await startApp({ databaseUrl: process.env.TEST_DATABASE_URL_SRCH as string });
  db = new PgClient({ connectionString: process.env.TEST_SUPER_URL_SRCH });
  await db.connect();
  admin = await plainAdmin(app, db);
  plain = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [5], modules: null });
});
afterAll(async () => {
  await db.end();
  await app.close();
});

const search = (who: Actor, qs: string) => who.api.call('get', `/settings/search${qs}`);
const keys = (res: { body: any }): string[] => (res.body.items ?? []).map((i: { key: string }) => i.key);

describe('deep settings search (migration 10341)', () => {
  it('the web registry and the database catalogue carry the same settings, with the same English titles', () => {
    const registry = readFileSync(fileURLToPath(new URL('../../web/src/pages/settings/settingsRegistry.ts', import.meta.url)), 'utf8');
    const sql = readFileSync(fileURLToPath(new URL('../../db/sql/10341_settings_search.sql', import.meta.url)), 'utf8');
    const registryKeys = [...registry.matchAll(/key: '([a-z][a-z0-9._-]+)'/g)].map((m) => m[1]);
    const sqlRows = [...sql.matchAll(/^    \('([a-z][a-z0-9._-]+)', '([a-z]+)', '([a-z-]+)', '([^']+)',/gm)];
    expect(new Set(registryKeys).size).toBe(registryKeys.length);
    expect(sqlRows.map((r) => r[1]).sort()).toEqual([...registryKeys].sort());
    for (const [, key, , , titleEn] of sqlRows) {
      const entry = registry.match(new RegExp(`key: '${key.replace(/\./g, '\\.')}',[\\s\\S]*?titleEn: '([^']+)'`));
      expect(entry?.[1], key).toBe(titleEn);
    }
  });

  it('finds a setting by its content and synonyms; every hit carries its deep link', async () => {
    const res = await search(admin, '?q=notification');
    expect(res.status).toBe(200);
    expect(res.body.total).toBe(2);
    expect(keys(res)).toEqual(['notifications.module', 'notifications.policy']);
    expect(res.body.counts).toEqual({ alerts: 2 });
    expect(res.body.items[0].deep_link).toBe('/admin/settings/alerts/policy#setting:notifications.module');
  });

  it('searches Arabic the same way, folding tatweel', async () => {
    const res = await search(admin, '?q=' + encodeURIComponent('تنبيه'));
    expect(res.status).toBe(200);
    expect(keys(res)).toContain('notifications.policy');
    expect(keys(res)).toContain('tasks.idle_alert');
    const folded = await search(admin, '?q=' + encodeURIComponent('الإعـدادات'));
    expect(folded.body.total).toBeGreaterThan(0);
  });

  it('counts the matches per group and pages through them', async () => {
    const res = await search(admin, '?q=pmo&limit=2&offset=0');
    expect(res.status).toBe(200);
    expect(res.body.total).toBe(5);
    expect(res.body.counts).toEqual({ pmo: 5 });
    expect(res.body.items).toHaveLength(2);
    const next = await search(admin, '?q=pmo&limit=2&offset=2');
    expect(next.body.items).toHaveLength(2);
    expect(keys(next)[0]).not.toBe(keys(res)[0]);
  });

  it('an empty query answers nothing', async () => {
    const res = await search(admin, '?q=');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ total: 0, counts: {}, items: [] });
  });

  it('changed_only keeps only the settings with an audit row, after a real change', async () => {
    const before = await search(admin, '?q=idle&changed_only=true');
    expect(before.body.total).toBe(0);
    const cur = await admin.api.call('get', '/settings/idle-task-alert');
    const put = await admin.api.call('put', '/settings/idle-task-alert', { enabled: true, working_days: 3, reason: 'Search test change' }, { 'If-Match': String(cur.headers.etag) });
    expect(put.status).toBe(200);
    const after = await search(admin, '?q=idle&changed_only=true');
    expect(keys(after)).toEqual(['tasks.idle_alert']);
    expect(after.body.items[0].changed).toBe(true);
  });

  it('never names a hidden setting to a caller who may not see it; nobody signed in gets 401', async () => {
    expect((await search(plain, '?q=invitation')).body.total).toBe(0);
    expect((await search(plain, '?q=dlp')).body.total).toBe(0);
    expect(keys(await search(admin, '?q=invitation'))).toEqual(['invitations.expiry_hours']);
    expect((await new Api(app).raw('get', '/settings/search?q=idle')).status).toBe(401);
  });
});
