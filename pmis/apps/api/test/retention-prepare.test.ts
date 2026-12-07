import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loggedIn, makeAdmin, makeUser, startApp, superDb } from './helpers';
import { makeSite } from './wf-helpers';

/** GAP2-18 (migration 8931): record retention, prepare-only. Off by default; rules, dry-run counts, backup check, typed PREPARE; never deletes. */
let app: NestExpressApplication;
let db: PgClient;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
afterAll(async () => {
  await db.end();
});

type Api = Awaited<ReturnType<typeof loggedIn>>;
const enable = async (api: Api, on: boolean) => {
  const g = await api.call('get', '/retention/settings');
  return api.call('put', '/retention/settings', { enabled: on, reason: `gap218 test ${on ? 'on' : 'off'}` }, { 'If-Match': `"${g.body.version}"` });
};

describe('retention prepare (GAP2-18, 8931)', () => {
  it('is off by default and refuses rules and dry-runs while off', async () => {
    const admin = await makeAdmin(db);
    const api = await loggedIn(app, admin);
    const g = await api.call('get', '/retention/settings');
    expect(g.status).toBe(200);
    expect(g.body.config.enabled).toBe(false);

    const rule = await api.call('post', '/retention/rules', { register_key: 'incidents', retain_days: 30, name_en: 'Incidents', name_ar: 'الحوادث' });
    expect(rule.status).toBe(422);
    const dry = await api.call('post', '/retention/dry-run', { reason: 'off test' });
    expect(dry.status).toBe(422);
  });

  it('saves a rule, refuses an unknown register, counts on dry-run, and requires a backup plus PREPARE; the record survives', async () => {
    const admin = await makeAdmin(db);
    const api = await loggedIn(app, admin);
    expect((await enable(api, true)).status).toBe(200);
    try {
      const bad = await api.call('post', '/retention/rules', { register_key: 'no_such_register_xyz', retain_days: 30, name_en: 'X', name_ar: 'X' });
      expect(bad.status).toBe(422);

      const rule = await api.call('post', '/retention/rules', { register_key: 'incidents', retain_days: 30, name_en: 'Incidents', name_ar: 'الحوادث' });
      expect(rule.status).toBe(200);
      expect(rule.body.register_key).toBe('incidents');

      const site = await makeSite(db);
      const rec = await db.query(
        `INSERT INTO register_records (entity_id, register_key, site_id, region_id, is_global, is_current, state, data, created_at, updated_at)
         VALUES (gen_random_uuid(), 'incidents', $1, $2, false, true, 'approved', '{}'::jsonb, now() - interval '40 days', now() - interval '40 days')
         RETURNING entity_id`,
        [site.id, site.region]);
      const entityId = rec.rows[0].entity_id as string;

      const dry = await api.call('post', '/retention/dry-run', { reason: 'gap218 test', note: 'first pass' });
      expect(dry.status).toBe(200);
      const row = dry.body.counts.find((c: { register_key: string }) => c.register_key === 'incidents');
      expect(row.matched).toBeGreaterThanOrEqual(1);
      expect(dry.body.status).toBe('computed');
      expect(dry.body.backup).toBeDefined();

      // no fresh backup yet: confirmation must refuse regardless of the typed phrase
      const noBackup = await api.call('post', '/retention/confirm', { run_id: dry.body.id, confirm_text: 'PREPARE', reason: 'gap218 test' });
      expect(noBackup.status).toBe(422);

      await db.query(
        `INSERT INTO system_log (at, level, source, message, context) VALUES (now(), 'info', 'backup', 'Database backup completed',
           '{"script":"db-backup","event":"backup_ok","mode":"full","type":"full"}'::jsonb)`);

      const wrongText = await api.call('post', '/retention/confirm', { run_id: dry.body.id, confirm_text: 'DELETE', reason: 'gap218 test' });
      expect(wrongText.status).toBe(422);

      const ok = await api.call('post', '/retention/confirm', { run_id: dry.body.id, confirm_text: 'PREPARE', reason: 'gap218 test' });
      expect(ok.status).toBe(200);
      expect(ok.body.status).toBe('confirmed');
      expect(ok.body.confirmed_at).not.toBeNull();

      const still = await db.query('SELECT 1 FROM register_records WHERE entity_id = $1', [entityId]);
      expect(still.rowCount).toBe(1);

      const runs = await api.call('get', '/retention/runs');
      expect(runs.status).toBe(200);
      expect(runs.body[0].id).toBe(dry.body.id);
      expect(runs.body[0].status).toBe('confirmed');
    } finally {
      await enable(api, false);
    }
  });

  it('refuses a plain user', async () => {
    const user = await makeUser(db);
    const plain = await loggedIn(app, user);
    const g = await plain.call('get', '/retention/settings');
    expect([401, 403]).toContain(g.status);
  });
});
