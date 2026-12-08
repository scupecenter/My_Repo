import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { delegate, loggedIn, makeAdmin, startApp, superDb } from './helpers';
import { actor, makeSite } from './wf-helpers';
import { G } from './reg-helpers';

/** GAP2-06..09 (migration 9120): quorum, vendor SLA, document review, incident investigation. Off by default. */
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
  approval_quorum: { enabled: true, require_reason: true },
  vendor_sla: { enabled: true, auto_deductions: false, external_notify: false, scorecard_period: 'monthly' },
  document_review: { enabled: true, min_reviewers: 1, external_notify: false },
  incident_investigation: { enabled: true, require_capa_verification: true, external_notify: false },
};

describe('advanced operations GAP2-06..09', () => {
  it('is off by default, then quorum, vendor SLA, document review and incident CAPA work end to end', async () => {
    const admin = await makeAdmin(db);
    const api = await loggedIn(app, admin);
    const g = await api.call('get', '/settings/advanced-ops');
    expect(g.status).toBe(200);
    const before = g.body.config;
    // a door refuses while its area is off (unless another suite turned it on)
    if (!before.approval_quorum?.enabled) {
      const off = await api.call('post', '/approval-quorum/policies', {
        area: 'test', name_en: 'T', name_ar: 'ت', quorum_n: 1, quorum_m: 1,
        eligible_user_ids: [admin.id],
      });
      expect(off.status).toBeGreaterThanOrEqual(400);
    }
    const put = await api.call('put', '/settings/advanced-ops',
      { reason: 'gap2 test on', config: ON }, { 'If-Match': `"${g.body.version}"` });
    expect(put.status).toBe(200);
    try {
      // B6: 1-of-1 value-conditional policy, vote reaches quorum
      const pol = await api.call('post', '/approval-quorum/policies', {
        area: 'gap2-test', branch_key: 'finance', parallel_group: 'gap2',
        name_en: 'Finance quorum', name_ar: 'نصاب المالية', quorum_n: 1, quorum_m: 1,
        value_min: 100, value_max: 1000, currency: 'LYD', eligible_user_ids: [admin.id],
      });
      expect(pol.status).toBe(200);
      const ev0 = await api.call('post', '/approval-quorum/evaluate', {
        area: 'gap2-test', subject_type: 'record', subject_id: 'gap2-1', value_amount: 50,
      });
      expect(ev0.body.state).toBe('no_policy');
      const vote = await api.call('post', '/approval-quorum/votes', {
        policy_id: pol.body.id, subject_type: 'record', subject_id: 'gap2-1',
        decision: 'approve', value_amount: 500, note: 'within value band',
      });
      expect(vote.status).toBe(200);
      expect(vote.body.evaluation.state).toBe('approved');

      // B7: rule, assessed deduction with cap, periodic scorecard
      const party = await db.query(
        `INSERT INTO external_parties (name, type) VALUES ($1, 'te_vendor') RETURNING id`,
        [`GAP2 Vendor ${Date.now()}`]);
      const partyId = party.rows[0].id as string;
      const rule = await api.call('post', '/vendor-sla/rules', {
        party_id: partyId, metric: 'response_hours', name_en: 'Response', name_ar: 'الاستجابة',
        target_value: 4, penalty_per_unit: 10, cap_amount: 25, currency: 'LYD',
      });
      expect(rule.status).toBe(200);
      const assessed = await api.call('post', '/vendor-sla/assess', {
        party_id: partyId, period_start: '2026-11-01', period_end: '2026-11-30',
        measured: { response_hours: 9 },
      });
      expect(assessed.status).toBe(200);
      expect(Number(assessed.body.deductions[0].amount)).toBe(25);
      const card = await api.call('post', '/vendor-sla/scorecards/generate', {
        party_id: partyId, period_start: '2026-11-01', period_end: '2026-11-30',
      });
      expect(card.status).toBe(200);
      expect(card.body.grade).toBeDefined();

      // B9: investigation on an incidents record, CAPA verified, closure gate
      const site = await makeSite(db);
      const rec = await db.query(
        `INSERT INTO register_records (entity_id, register_key, site_id, region_id, is_global, is_current, state, data)
         VALUES (gen_random_uuid(), 'incidents', $1, $2, false, true, 'approved',
                 '{"incident_date":"2026-11-20","severity":"Major"}'::jsonb) RETURNING entity_id`,
        [site.id, site.region]);
      const inv = await api.call('post', '/incident-investigations', {
        incident_entity_id: rec.rows[0].entity_id, method: 'five_whys',
        root_cause_category: 'process', root_cause: 'No permit check before work',
        timeline: [{ at: '2026-11-20', event_en: 'Incident', event_ar: 'حادث' }],
      });
      expect(inv.status).toBe(200);
      const early = await api.call('post', '/incident-investigations/close', {
        investigation_id: inv.body.id, reason: 'too early',
      });
      expect(early.status).toBeGreaterThanOrEqual(400); // no verified CAPA yet
      const capa = await api.call('post', '/incident-investigations/capa', {
        investigation_id: inv.body.id, kind: 'corrective',
        action_en: 'Add permit check', action_ar: 'إضافة فحص التصريح', status: 'verified',
        effectiveness_check: 'Audited next permit',
      });
      expect(capa.status).toBe(200);
      const closed = await api.call('post', '/incident-investigations/close', {
        investigation_id: inv.body.id, reason: 'CAPA verified',
      });
      expect(closed.status).toBe(200);
      expect(closed.body.status).toBe('closed');
      const ind = await api.call('get', '/incident-investigations/indicators');
      expect(ind.status).toBe(200);
      expect(ind.body.investigations_closed).toBeGreaterThanOrEqual(1);

      // B8: compare + stamp when a document fixture exists in the seeded data
      const files = await db.query(`SELECT id FROM document_files ORDER BY uploaded_at LIMIT 2`);
      if (files.rows.length === 2) {
        const cmp = await api.call('post', '/document-review/compare', {
          file_id: files.rows[0].id, compare_file_id: files.rows[1].id,
        });
        expect(cmp.status).toBe(200);
        const stamp = await api.call('post', '/document-review/stamps', {
          file_id: files.rows[0].id, stamp_type: 'reviewed', note: 'checked',
        });
        expect(stamp.status).toBe(200);
      }
    } finally {
      const cur = await api.call('get', '/settings/advanced-ops');
      await api.call('put', '/settings/advanced-ops',
        { reason: 'gap2 test restore', config: before }, { 'If-Match': `"${cur.body.version}"` });
    }
  });

  it('9135 doors: scorecards need the contractors view, policy changes need a global admin, incident doors check the record region, a closed investigation takes no CAPA', async () => {
    const admin = await makeAdmin(db);
    const api = await loggedIn(app, admin);
    const g = await api.call('get', '/settings/advanced-ops');
    const before = g.body.config;
    expect((await api.call('put', '/settings/advanced-ops', { reason: '9135 test on', config: ON }, { 'If-Match': `"${g.body.version}"` })).status).toBe(200);
    try {
      const noView = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [4], modules: null });
      expect((await noView.api.call('get', '/vendor-sla/scorecards')).status).toBe(403);
      const view = await actor(app, db, { level: 'view', grants: G('contractors', 'view'), regions: [4], modules: null });
      expect((await view.api.call('get', '/vendor-sla/scorecards')).status).toBe(200);

      const pol = { area: 'gap2-9135', name_en: 'P', name_ar: 'س', quorum_n: 1, quorum_m: 1, eligible_user_ids: [admin.id] };
      const regional = await actor(app, db, { level: 'admin', grants: G('sites', 'view'), regions: [4], modules: null });
      await delegate(db, regional.user.id, [['settings', 'edit'], ['contractors', 'edit']], [4]);
      expect((await regional.api.call('post', '/approval-quorum/policies', pol)).status).toBe(403);
      expect((await regional.api.call('post', '/vendor-sla/rules', { metric: 'response_hours', name_en: 'R', name_ar: 'ر', target_value: 4 })).status).toBe(403);
      const global = await actor(app, db, { level: 'admin', grants: G('sites', 'view'), regions: null, modules: null });
      await delegate(db, global.user.id, [['settings', 'edit']]);
      expect((await global.api.call('post', '/approval-quorum/policies', pol)).status).toBe(200);

      const site = await makeSite(db);
      const other = site.region === 4 ? 5 : 4;
      const rec = await db.query(
        `INSERT INTO register_records (entity_id, register_key, site_id, region_id, is_global, is_current, state, data)
         VALUES (gen_random_uuid(), 'incidents', $1, $2, false, true, 'approved', '{"incident_date":"2026-11-21","severity":"Minor"}'::jsonb) RETURNING entity_id`,
        [site.id, site.region]);
      const body = { incident_entity_id: rec.rows[0].entity_id, method: 'five_whys', root_cause_category: 'process', root_cause: 'No permit check before work' };
      const wrong = await actor(app, db, { level: 'admin', grants: G('sites', 'view'), regions: [other], modules: null });
      await delegate(db, wrong.user.id, [['incidents', 'edit']], [other]);
      expect((await wrong.api.call('post', '/incident-investigations', body)).status).toBe(403);
      const right = await actor(app, db, { level: 'admin', grants: G('sites', 'view'), regions: [site.region], modules: null });
      await delegate(db, right.user.id, [['incidents', 'edit']], [site.region]);
      const inv = await right.api.call('post', '/incident-investigations', body);
      expect(inv.status).toBe(200);
      const capaBody = { investigation_id: inv.body.id, kind: 'corrective', action_en: 'Add permit check', status: 'verified', effectiveness_check: 'Audited' };
      expect((await wrong.api.call('post', '/incident-investigations/capa', capaBody)).status).toBe(403);
      const capa = await right.api.call('post', '/incident-investigations/capa', capaBody);
      expect(capa.status).toBe(200);
      expect((await wrong.api.call('post', '/incident-investigations/close', { investigation_id: inv.body.id, reason: 'not mine' })).status).toBe(403);
      expect((await api.call('post', '/incident-investigations/close', { investigation_id: inv.body.id, reason: 'done' })).status).toBe(200);
      expect((await api.call('post', '/incident-investigations/capa', { ...capaBody, action_en: 'Late action' })).status).toBeGreaterThanOrEqual(400);
      await expect(db.query(`UPDATE incident_capa_actions SET action_en = 'x' WHERE id = $1`, [capa.body.id])).rejects.toThrow(/closed/);
    } finally {
      const cur = await api.call('get', '/settings/advanced-ops');
      await api.call('put', '/settings/advanced-ops', { reason: '9135 test restore', config: before }, { 'If-Match': `"${cur.body.version}"` });
    }
  });
});
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { delegate, loggedIn, makeAdmin, startApp, superDb } from './helpers';
import { actor, makeSite } from './wf-helpers';
import { G } from './reg-helpers';

/** GAP2-06..09 (migration 9120): quorum, vendor SLA, document review, incident investigation. Off by default. */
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
  approval_quorum: { enabled: true, require_reason: true },
  vendor_sla: { enabled: true, auto_deductions: false, external_notify: false, scorecard_period: 'monthly' },
  document_review: { enabled: true, min_reviewers: 1, external_notify: false },
  incident_investigation: { enabled: true, require_capa_verification: true, external_notify: false },
};

describe('advanced operations GAP2-06..09', () => {
  it('is off by default, then quorum, vendor SLA, document review and incident CAPA work end to end', async () => {
    const admin = await makeAdmin(db);
    const api = await loggedIn(app, admin);
    const g = await api.call('get', '/settings/advanced-ops');
    expect(g.status).toBe(200);
    const before = g.body.config;
    // a door refuses while its area is off (unless another suite turned it on)
    if (!before.approval_quorum?.enabled) {
      const off = await api.call('post', '/approval-quorum/policies', {
        area: 'test', name_en: 'T', name_ar: 'ت', quorum_n: 1, quorum_m: 1,
        eligible_user_ids: [admin.id],
      });
      expect(off.status).toBeGreaterThanOrEqual(400);
    }
    const put = await api.call('put', '/settings/advanced-ops',
      { reason: 'gap2 test on', config: ON }, { 'If-Match': `"${g.body.version}"` });
    expect(put.status).toBe(200);
    try {
      // B6: 1-of-1 value-conditional policy, vote reaches quorum
      const pol = await api.call('post', '/approval-quorum/policies', {
        area: 'gap2-test', branch_key: 'finance', parallel_group: 'gap2',
        name_en: 'Finance quorum', name_ar: 'نصاب المالية', quorum_n: 1, quorum_m: 1,
        value_min: 100, value_max: 1000, currency: 'LYD', eligible_user_ids: [admin.id],
      });
      expect(pol.status).toBe(200);
      const ev0 = await api.call('post', '/approval-quorum/evaluate', {
        area: 'gap2-test', subject_type: 'record', subject_id: 'gap2-1', value_amount: 50,
      });
      expect(ev0.body.state).toBe('no_policy');
      const vote = await api.call('post', '/approval-quorum/votes', {
        policy_id: pol.body.id, subject_type: 'record', subject_id: 'gap2-1',
        decision: 'approve', value_amount: 500, note: 'within value band',
      });
      expect(vote.status).toBe(200);
      expect(vote.body.evaluation.state).toBe('approved');

      // B7: rule, assessed deduction with cap, periodic scorecard
      const party = await db.query(
        `INSERT INTO external_parties (name, type) VALUES ($1, 'te_vendor') RETURNING id`,
        [`GAP2 Vendor ${Date.now()}`]);
      const partyId = party.rows[0].id as string;
      const rule = await api.call('post', '/vendor-sla/rules', {
        party_id: partyId, metric: 'response_hours', name_en: 'Response', name_ar: 'الاستجابة',
        target_value: 4, penalty_per_unit: 10, cap_amount: 25, currency: 'LYD',
      });
      expect(rule.status).toBe(200);
      const assessed = await api.call('post', '/vendor-sla/assess', {
        party_id: partyId, period_start: '2026-11-01', period_end: '2026-11-30',
        measured: { response_hours: 9 },
      });
      expect(assessed.status).toBe(200);
      expect(Number(assessed.body.deductions[0].amount)).toBe(25);
      // 9420: client measured values are limited to the metrics of the party's active rules, 0..1000000
      const assessBody = { party_id: partyId, period_start: '2026-11-01', period_end: '2026-11-30' };
      expect((await api.call('post', '/vendor-sla/assess', { ...assessBody, measured: { response_hours: 9, not_a_rule_metric: 1 } })).status).toBeGreaterThanOrEqual(400);
      expect((await api.call('post', '/vendor-sla/assess', { ...assessBody, measured: { response_hours: 1e9 } })).status).toBeGreaterThanOrEqual(400);
      expect((await api.call('post', '/vendor-sla/assess', { ...assessBody, measured: { response_hours: -1 } })).status).toBeGreaterThanOrEqual(400);
      const card = await api.call('post', '/vendor-sla/scorecards/generate', {
        party_id: partyId, period_start: '2026-11-01', period_end: '2026-11-30',
      });
      expect(card.status).toBe(200);
      expect(card.body.grade).toBeDefined();

      // B9: investigation on an incidents record, CAPA verified, closure gate
      const site = await makeSite(db);
      const rec = await db.query(
        `INSERT INTO register_records (entity_id, register_key, site_id, region_id, is_global, is_current, state, data)
         VALUES (gen_random_uuid(), 'incidents', $1, $2, false, true, 'approved',
                 '{"incident_date":"2026-11-20","severity":"Major"}'::jsonb) RETURNING entity_id`,
        [site.id, site.region]);
      const inv = await api.call('post', '/incident-investigations', {
        incident_entity_id: rec.rows[0].entity_id, method: 'five_whys',
        root_cause_category: 'process', root_cause: 'No permit check before work',
        timeline: [{ at: '2026-11-20', event_en: 'Incident', event_ar: 'حادث' }],
      });
      expect(inv.status).toBe(200);
      const early = await api.call('post', '/incident-investigations/close', {
        investigation_id: inv.body.id, reason: 'too early',
      });
      expect(early.status).toBeGreaterThanOrEqual(400); // no verified CAPA yet
      const capa = await api.call('post', '/incident-investigations/capa', {
        investigation_id: inv.body.id, kind: 'corrective',
        action_en: 'Add permit check', action_ar: 'إضافة فحص التصريح', status: 'verified',
        effectiveness_check: 'Audited next permit',
      });
      expect(capa.status).toBe(200);
      const closed = await api.call('post', '/incident-investigations/close', {
        investigation_id: inv.body.id, reason: 'CAPA verified',
      });
      expect(closed.status).toBe(200);
      expect(closed.body.status).toBe('closed');
      // 9344: a closed investigation is frozen, the save door refuses it and the row cannot be changed by any writer
      const reopen = await api.call('post', '/incident-investigations', {
        incident_entity_id: rec.rows[0].entity_id, method: 'fishbone', root_cause: 'Rewritten after closure',
      });
      expect(reopen.status).toBeGreaterThanOrEqual(400);
      const frozen = await db.query('SELECT method, root_cause FROM incident_investigations WHERE id = $1', [inv.body.id]);
      expect(frozen.rows[0]).toEqual({ method: 'five_whys', root_cause: 'No permit check before work' });
      await expect(db.query(`UPDATE incident_investigations SET root_cause = 'x' WHERE id = $1`, [inv.body.id])).rejects.toThrow(/closed/);
      const ind = await api.call('get', '/incident-investigations/indicators');
      expect(ind.status).toBe(200);
      expect(ind.body.investigations_closed).toBeGreaterThanOrEqual(1);

      // B8: compare + stamp when a document fixture exists in the seeded data
      const files = await db.query(`SELECT id FROM document_files ORDER BY uploaded_at LIMIT 2`);
      if (files.rows.length === 2) {
        const cmp = await api.call('post', '/document-review/compare', {
          file_id: files.rows[0].id, compare_file_id: files.rows[1].id,
        });
        expect(cmp.status).toBe(200);
        const stamp = await api.call('post', '/document-review/stamps', {
          file_id: files.rows[0].id, stamp_type: 'reviewed', note: 'checked',
        });
        expect(stamp.status).toBe(200);
        // 9420: the view right alone does not allow a stamp
        const viewer = await actor(app, db, { level: 'view', grants: G('sites.documents', 'view'), regions: null, modules: null });
        const viewStamp = await viewer.api.call('post', '/document-review/stamps', { file_id: files.rows[0].id, stamp_type: 'reviewed', note: 'view only' });
        expect(viewStamp.status).toBeGreaterThanOrEqual(400);
        const viewerRows = await db.query(`SELECT 1 FROM document_review_stamps WHERE file_id = $1 AND reviewer_id = $2`, [files.rows[0].id, viewer.user.id]);
        expect(viewerRows.rows.length).toBe(0);
      }
    } finally {
      const cur = await api.call('get', '/settings/advanced-ops');
      await api.call('put', '/settings/advanced-ops',
        { reason: 'gap2 test restore', config: before }, { 'If-Match': `"${cur.body.version}"` });
    }
  });

  it('9135 doors: scorecards need the contractors view, policy changes need a global admin, incident doors check the record region, a closed investigation takes no CAPA', async () => {
    const admin = await makeAdmin(db);
    const api = await loggedIn(app, admin);
    const g = await api.call('get', '/settings/advanced-ops');
    const before = g.body.config;
    expect((await api.call('put', '/settings/advanced-ops', { reason: '9135 test on', config: ON }, { 'If-Match': `"${g.body.version}"` })).status).toBe(200);
    try {
      const noView = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [4], modules: null });
      expect((await noView.api.call('get', '/vendor-sla/scorecards')).status).toBe(403);
      const view = await actor(app, db, { level: 'view', grants: G('contractors', 'view'), regions: [4], modules: null });
      expect((await view.api.call('get', '/vendor-sla/scorecards')).status).toBe(200);

      const pol = { area: 'gap2-9135', name_en: 'P', name_ar: 'س', quorum_n: 1, quorum_m: 1, eligible_user_ids: [admin.id] };
      const regional = await actor(app, db, { level: 'admin', grants: G('sites', 'view'), regions: [4], modules: null });
      await delegate(db, regional.user.id, [['settings', 'edit'], ['contractors', 'edit']], [4]);
      expect((await regional.api.call('post', '/approval-quorum/policies', pol)).status).toBe(403);
      expect((await regional.api.call('post', '/vendor-sla/rules', { metric: 'response_hours', name_en: 'R', name_ar: 'ر', target_value: 4 })).status).toBe(403);
      const global = await actor(app, db, { level: 'admin', grants: G('sites', 'view'), regions: null, modules: null });
      await delegate(db, global.user.id, [['settings', 'edit']]);
      expect((await global.api.call('post', '/approval-quorum/policies', pol)).status).toBe(200);

      const site = await makeSite(db);
      const other = site.region === 4 ? 5 : 4;
      const rec = await db.query(
        `INSERT INTO register_records (entity_id, register_key, site_id, region_id, is_global, is_current, state, data)
         VALUES (gen_random_uuid(), 'incidents', $1, $2, false, true, 'approved', '{"incident_date":"2026-11-21","severity":"Minor"}'::jsonb) RETURNING entity_id`,
        [site.id, site.region]);
      const body = { incident_entity_id: rec.rows[0].entity_id, method: 'five_whys', root_cause_category: 'process', root_cause: 'No permit check before work' };
      const wrong = await actor(app, db, { level: 'admin', grants: G('sites', 'view'), regions: [other], modules: null });
      await delegate(db, wrong.user.id, [['incidents', 'edit']], [other]);
      expect((await wrong.api.call('post', '/incident-investigations', body)).status).toBe(403);
      const right = await actor(app, db, { level: 'admin', grants: G('sites', 'view'), regions: [site.region], modules: null });
      await delegate(db, right.user.id, [['incidents', 'edit']], [site.region]);
      const inv = await right.api.call('post', '/incident-investigations', body);
      expect(inv.status).toBe(200);
      const capaBody = { investigation_id: inv.body.id, kind: 'corrective', action_en: 'Add permit check', status: 'verified', effectiveness_check: 'Audited' };
      expect((await wrong.api.call('post', '/incident-investigations/capa', capaBody)).status).toBe(403);
      const capa = await right.api.call('post', '/incident-investigations/capa', capaBody);
      expect(capa.status).toBe(200);
      expect((await wrong.api.call('post', '/incident-investigations/close', { investigation_id: inv.body.id, reason: 'not mine' })).status).toBe(403);
      expect((await api.call('post', '/incident-investigations/close', { investigation_id: inv.body.id, reason: 'done' })).status).toBe(200);
      expect((await api.call('post', '/incident-investigations/capa', { ...capaBody, action_en: 'Late action' })).status).toBeGreaterThanOrEqual(400);
      await expect(db.query(`UPDATE incident_capa_actions SET action_en = 'x' WHERE id = $1`, [capa.body.id])).rejects.toThrow(/closed/);
    } finally {
      const cur = await api.call('get', '/settings/advanced-ops');
      await api.call('put', '/settings/advanced-ops', { reason: '9135 test restore', config: before }, { 'If-Match': `"${cur.body.version}"` });
    }
  });
});
