import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loggedIn, makeAdmin, makeUser, startApp, superDb } from './helpers';
import { makeSite } from './wf-helpers';

/** GAP2-09 (migration 8930): the region-scoped read door of one incident investigation. */
let app: NestExpressApplication;
let db: PgClient;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
afterAll(async () => {
  await db.end();
});

const ON = {
  approval_quorum: { enabled: false, require_reason: true },
  vendor_sla: { enabled: false, auto_deductions: false, external_notify: false, scorecard_period: 'monthly' },
  document_review: { enabled: false, min_reviewers: 2, external_notify: false },
  incident_investigation: { enabled: true, require_capa_verification: true, external_notify: false },
};

describe('incident investigation read door (GAP2-09, 8930)', () => {
  it('answers null without an investigation, then the investigation with CAPA and display names', async () => {
    const admin = await makeAdmin(db);
    const api = await loggedIn(app, admin);
    const g = await api.call('get', '/settings/advanced-ops');
    const before = g.body.config;
    const put = await api.call('put', '/settings/advanced-ops',
      { reason: 'gap2 read test on', config: ON }, { 'If-Match': `"${g.body.version}"` });
    expect(put.status).toBe(200);
    try {
      const site = await makeSite(db);
      const rec = await db.query(
        `INSERT INTO register_records (entity_id, register_key, site_id, region_id, is_global, is_current, state, data)
         VALUES (gen_random_uuid(), 'incidents', $1, $2, false, true, 'approved',
                 '{"incident_date":"2026-12-01","severity":"Minor"}'::jsonb) RETURNING entity_id`,
        [site.id, site.region]);
      const entityId = rec.rows[0].entity_id as string;

      const none = await api.call('get', `/incident-investigations/${entityId}`);
      expect(none.status).toBe(200);
      expect(none.body.investigation).toBeNull();
      expect(none.body.capa).toEqual([]);

      const inv = await api.call('post', '/incident-investigations', {
        incident_entity_id: entityId, method: 'fishbone', lead_id: admin.id,
        root_cause_category: 'process', root_cause: 'No toolbox talk held',
      });
      expect(inv.status).toBe(200);
      const capa = await api.call('post', '/incident-investigations/capa', {
        investigation_id: inv.body.id, kind: 'preventive', action_en: 'Daily toolbox talk',
        owner_id: admin.id, status: 'in_progress',
      });
      expect(capa.status).toBe(200);

      const read = await api.call('get', `/incident-investigations/${entityId}`);
      expect(read.status).toBe(200);
      expect(read.body.investigation.id).toBe(inv.body.id);
      expect(read.body.investigation.method).toBe('fishbone');
      expect(read.body.investigation.lead_name).toBe(admin.name);
      expect(read.body.capa).toHaveLength(1);
      expect(read.body.capa[0].action_en).toBe('Daily toolbox talk');
      expect(read.body.capa[0].owner_name).toBe(admin.name);

      const missing = await api.call('get', `/incident-investigations/${crypto.randomUUID()}`);
      expect(missing.status).toBe(200);
      expect(missing.body.investigation).toBeNull();
    } finally {
      const cur = await api.call('get', '/settings/advanced-ops');
      await api.call('put', '/settings/advanced-ops',
        { reason: 'gap2 read test restore', config: before }, { 'If-Match': `"${cur.body.version}"` });
    }
  });

  it('refuses a caller without the region', async () => {
    const admin = await makeAdmin(db);
    const adminApi = await loggedIn(app, admin);
    const g = await adminApi.call('get', '/settings/advanced-ops');
    const before = g.body.config;
    await adminApi.call('put', '/settings/advanced-ops',
      { reason: 'gap2 read region test on', config: ON }, { 'If-Match': `"${g.body.version}"` });
    try {
      const site = await makeSite(db);
      const rec = await db.query(
        `INSERT INTO register_records (entity_id, register_key, site_id, region_id, is_global, is_current, state, data)
         VALUES (gen_random_uuid(), 'incidents', $1, $2, false, true, 'approved',
                 '{"incident_date":"2026-12-02","severity":"Minor"}'::jsonb) RETURNING entity_id`,
        [site.id, site.region]);
      const entityId = rec.rows[0].entity_id as string;
      const inv = await adminApi.call('post', '/incident-investigations', {
        incident_entity_id: entityId, method: 'five_whys', root_cause: 'Region test',
      });
      expect(inv.status).toBe(200);

      // a signed-in user whose assignment holds no regions: the area is on, the region is not theirs
      const outsider = await makeUser(db);
      await db.query('UPDATE user_role_assignments SET all_regions = false WHERE user_id = $1', [outsider.id]);
      const outApi = await loggedIn(app, outsider);
      const denied = await outApi.call('get', `/incident-investigations/${entityId}`);
      expect(denied.status).toBeGreaterThanOrEqual(400);
    } finally {
      const cur = await adminApi.call('get', '/settings/advanced-ops');
      await adminApi.call('put', '/settings/advanced-ops',
        { reason: 'gap2 read region test restore', config: before }, { 'If-Match': `"${cur.body.version}"` });
    }
  });
});
