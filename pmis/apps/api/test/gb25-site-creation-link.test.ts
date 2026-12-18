import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { type Actor, makeSite, plainAdmin, type Site } from './wf-helpers';

/**
 * Migration 4213 (registers review 2026-12-05, G-B25): the site-creation record points at the site it created.
 * site_creation_site() resolves the created site of an approved draft (NULL while the draft is still waiting),
 * and site_draft_json() carries it as created_site. Draft rows are inserted directly: an approved draft must carry
 * its site (site_drafts CHECK), an entry draft must not.
 */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
let site: Site;
beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
});
beforeEach(async () => {
  await db.query(`SELECT set_config('app.user_id', $1, false)`, [admin.user.id]);
  await db.query('SELECT pg_advisory_lock(771013)');
  // The reader is region-scoped (app_region_read); a superuser test session has no signed context, so it names its regions (all) for the session.
  await db.query(`SELECT set_config('app.region_ids', '*', false)`);
  site = await makeSite(db, 3, { prefix: 'GB25' });
});
afterEach(async () => {
  await db.query('SELECT pg_advisory_unlock(771013)');
});
afterAll(async () => {
  await db.end();
  await app.close();
});

const insertDraft = (code: string, status: string, siteId: string | null) =>
  db.query(
    `INSERT INTO site_drafts (site_code, region_id, data, status, created_by, site_id)
     VALUES ($1, 3, '{}'::jsonb, $2, $3, $4) RETURNING id`,
    [code, status, admin.user.id, siteId],
  );

describe('site creation link (4213)', () => {
  it('creates the reader function', async () => {
    const f = await db.query(
      `SELECT proname FROM pg_proc WHERE proname = 'site_creation_site' AND pg_function_is_visible(oid)`,
    );
    expect(f.rows.map((r) => r.proname)).toContain('site_creation_site');
  });

  it('returns null for an unknown draft', async () => {
    const r = await db.query(`SELECT site_creation_site(gen_random_uuid()) AS s`);
    expect(r.rows[0].s).toBeNull();
  });

  it('returns null for a draft that has created no site yet', async () => {
    const d = await insertDraft('GB25ENTRY', 'entry', null);
    const r = await db.query(`SELECT site_creation_site($1::uuid) AS s`, [d.rows[0].id]);
    expect(r.rows[0].s).toBeNull();
  });

  it('returns the created site for an approved draft, and site_draft_json carries it', async () => {
    const d = await insertDraft('GB25DONE', 'approved', site.id);
    const r = await db.query(`SELECT site_creation_site($1::uuid) AS s`, [d.rows[0].id]);
    expect(r.rows[0].s.site_code).toBe(site.code);
    expect(r.rows[0].s.id).toBe(site.id);
    const j = await db.query(`SELECT site_draft_json($1::uuid) AS j`, [d.rows[0].id]);
    expect(j.rows[0].j.created_site.site_code).toBe(site.code);
    expect(j.rows[0].j.site_id).toBe(site.id);
  });

  it('site_draft_json carries created_site null while the draft is waiting', async () => {
    const d = await insertDraft('GB25WAIT', 'entry', null);
    const j = await db.query(`SELECT site_draft_json($1::uuid) AS j`, [d.rows[0].id]);
    expect(j.rows[0].j.created_site).toBeNull();
  });

  it('the site_creation_site door refuses a session with no signed-in actor', async () => {
    await db.query(`SELECT set_config('app.user_id', '', false)`);
    await expect(db.query(`SELECT site_creation_site(gen_random_uuid())`)).rejects.toThrow(/no signed-in actor/);
  });
});
