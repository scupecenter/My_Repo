import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loggedIn, makeAdmin, startApp, superDb, type Api } from './helpers';
import { actor } from './wf-helpers';

/**
 * Exact-head audit fixes for the Report Center carrier: admin catalogue keys
 * run everywhere, PMO/board-pack membership scope, cache re-authorization,
 * definition-version binding, a real board pack, maker-checker visibility
 * and state guards, publish ownership/sharing/QC, and enforced settings.
 */
let app: NestExpressApplication;
let db: PgClient;
beforeAll(async () => { app = await startApp(); db = await superDb(); });
afterAll(async () => { await db.end(); await app.close(); });

async function adminApi(): Promise<Api> {
  return loggedIn(app, await makeAdmin(db));
}
async function putSettings(api: Api, path: string, patch: Record<string, unknown>): Promise<void> {
  const s = await api.call('get', path);
  expect(s.status).toBe(200);
  const { version: _v, can_edit: _c, updated_at: _a, ...cfg } = s.body as Record<string, unknown>;
  void _v; void _c; void _a;
  const version = (s.body as Record<string, unknown>).version;
  const put = await api.call('put', path, { ...cfg, ...patch, reason: 'audit fix test settings' },
    version === undefined ? {} : { 'If-Match': String(version) });
  expect(put.status, JSON.stringify(put.body)).toBe(200);
}
const definition = {
  report_key: 'procurement_status', title_en: 'Audit custom', title_ar: 'مخصص',
  kind: 'live', columns: [], filters: [], aggregations: [],
  format: { view: 'table', decimals: 2, conditional: false, currency: '' },
  limit: 5000, period: {}, scope: {}, parameters: {},
};

describe('report center audit fixes', () => {
  it('an enabled admin catalogue key runs, designs, compares, packs and joins like a built-in', async () => {
    const api = await adminApi();
    const key = `audit_cat_${Date.now().toString(36)}`;
    const saved = await api.call('put', '/reports/catalogue', {
      key, register: 'procurement', group: 'procurement', title_en: 'Audit catalogue',
      title_ar: 'كتالوج', group_by: 'state', default_view: 'table', enabled: true,
      sort_order: 500, reason: 'audit fix catalogue entry',
    });
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    expect(saved.body.version).toBe(1);
    const lib = await api.call('get', '/reports/ready');
    expect(lib.body.items.find((i: { key: string }) => i.key === key))
      .toMatchObject({ definition_version: 1, source_kind: 'register' });
    const run = await api.call('post', `/reports/ready/${key}/run`, { definition_version: 1 });
    expect(run.status, JSON.stringify(run.body)).toBe(200);
    expect(run.body).toMatchObject({ key, definition_version: 1 });
    expect((await api.call('post', `/reports/ready/${key}/run`, { definition_version: 999 })).status).toBe(422);
    const design = await api.call('put', '/reports/designs', { report_key: key, name: 'Catalogue design', options: {} });
    expect(design.status, JSON.stringify(design.body)).toBe(200);
    const designs = await api.call('get', `/reports/designs?report_key=${key}`);
    expect(designs.body.items.map((i: { id: string }) => i.id)).toContain(design.body.id);
    expect((await api.call('post', `/reports/ready/${key}/compare`, { left: {}, right: {} })).status).toBe(200);
    expect((await api.call('post', `/reports/ready/${key}/consistency-check`, {})).status).toBe(200);
    await putSettings(api, '/reports/advanced/settings', { packs_enabled: true });
    try {
    const pack = await api.call('put', '/reports/packs', {
      name: 'Catalogue pack', sections: [
        { key: 'cat', title_en: 'Catalogue', title_ar: 'كتالوج', report_key: key, required: true },
      ],
    });
    expect(pack.status, JSON.stringify(pack.body)).toBe(200);
    const ranPack = await api.call('post', `/reports/packs/${pack.body.id}/run`, {});
    expect(ranPack.body).toMatchObject({ complete: true });
    expect(ranPack.body.sections[0].run.key).toBe(key);
    const joined = await api.call('post', '/reports/ready/procurement_status/run', {
      join: { source: key, left: 'site_code', right: 'site_code', type: 'left' },
    });
    expect(joined.status, JSON.stringify(joined.body)).toBe(200);
    // Every admin save is a new real definition version; the old pin refuses.
    const saved2 = await api.call('put', '/reports/catalogue', {
      key, register: 'procurement', group: 'procurement', title_en: 'Audit catalogue v2',
      title_ar: 'كتالوج', group_by: 'state', default_view: 'table', enabled: true,
      sort_order: 500, reason: 'audit fix catalogue entry v2',
    });
    expect(saved2.body.version).toBe(2);
    expect((await api.call('post', `/reports/ready/${key}/run`, { definition_version: 1 })).status).toBe(422);
    expect((await api.call('post', `/reports/ready/${key}/run`, { definition_version: 2 })).status).toBe(200);
    await api.call('delete', `/reports/packs/${pack.body.id}`);
    await api.call('delete', `/reports/designs/${design.body.id}`);
    await api.call('delete', `/reports/catalogue/${key}`, { reason: 'audit fix cleanup' });
    } finally {
      // Shared-database suites read the advanced defaults; never leak packs_enabled.
      await putSettings(api, '/reports/advanced/settings', { packs_enabled: false });
    }
  });

  it('PMO metrics and the board pack respect membership regions; the pack assembles real sections', async () => {
    const api = await adminApi();
    const restricted = await actor(app, db, { grants: [['dashboard', 'view']], regions: [2] });
    expect((await restricted.api.call('post', '/reports/ready/pmo_metrics/run', { region_id: 3 })).status).toBe(403);
    // Off by default: not offered, not runnable, and not the PMO report.
    const lib0 = await api.call('get', '/reports/ready');
    expect(lib0.body.items.find((i: { key: string }) => i.key === 'board_pack')).toBeUndefined();
    expect((await api.call('post', '/reports/ready/board_pack/run', {})).status).toBe(403);
    await putSettings(api, '/reports/board-pack/settings', { enabled: true });
    try {
      const lib = await api.call('get', '/reports/ready');
      expect(lib.body.items.find((i: { key: string }) => i.key === 'board_pack'))
        .toMatchObject({ source_kind: 'board_pack' });
      const run = await api.call('post', '/reports/ready/board_pack/run', {
        narratives: { executive_summary: 'Summary', exceptions: 'Two decisions asked' },
      });
      expect(run.status, JSON.stringify(run.body)).toBe(200);
      expect(run.body.key).toBe('board_pack');
      const sections = run.body.board_pack.sections as { key: string; present: boolean; run?: { key: string } }[];
      expect(sections.find((s) => s.key === 'executive_summary')!.present).toBe(true);
      expect(sections.find((s) => s.key === 'exceptions')!.present).toBe(true);
      expect(sections.find((s) => s.key === 'delivery')).toMatchObject({ present: true, run: { key: 'site_portfolio' } });
      expect((await restricted.api.call('post', '/reports/ready/board_pack/run', { region_id: 3 })).status).toBe(403);
      const scoped = await restricted.api.call('post', '/reports/ready/board_pack/run', {
        region_id: 2, narratives: { executive_summary: 'S', exceptions: 'E' },
      });
      expect(scoped.status, JSON.stringify(scoped.body)).toBe(200);
      expect(scoped.body.params.region_id).toBe(2);
    } finally {
      await putSettings(api, '/reports/board-pack/settings', { enabled: false });
    }
  });

  it('a cached snapshot is never served after the grant is revoked', async () => {
    const api = await adminApi();
    await putSettings(api, '/reports/advanced/settings', { cache_enabled: true });
    try {
      const a = await actor(app, db, { grants: [['procurement', 'view']] });
      const first = await a.api.call('post', '/reports/ready/procurement_status/run', {});
      expect(first.status, JSON.stringify(first.body)).toBe(200);
      expect(first.body.cache.hit).toBe(false);
      const second = await a.api.call('post', '/reports/ready/procurement_status/run', {});
      expect(second.body.cache.hit).toBe(true);
      await db.query(`DELETE FROM user_role_assignment_regions WHERE assignment_id IN
        (SELECT id FROM user_role_assignments WHERE user_id = $1)`, [a.user.id]);
      await db.query(`DELETE FROM user_role_assignment_modules WHERE assignment_id IN
        (SELECT id FROM user_role_assignments WHERE user_id = $1)`, [a.user.id]);
      await db.query(`DELETE FROM user_role_assignment_profiles WHERE assignment_id IN
        (SELECT id FROM user_role_assignments WHERE user_id = $1)`, [a.user.id]);
      await db.query('DELETE FROM user_role_assignments WHERE user_id = $1', [a.user.id]);
      expect((await a.api.call('post', '/reports/ready/procurement_status/run', {})).status).toBe(403);
    } finally {
      await putSettings(api, '/reports/advanced/settings', { cache_enabled: false });
    }
  });

  it('publish is owner-only, respects share_enabled, and QC does not demand read', async () => {
    const api = await adminApi();
    const owner = await actor(app, db, {
      grants: [['reports', 'draft'], ['reports', 'publish'], ['procurement', 'view']],
    });
    const saved = await owner.api.call('put', '/reports/custom', { name: 'Owner report', definition, shared: false });
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    const published = await owner.api.call('post', `/reports/custom/${saved.body.id}/publish`, { reason: 'publish mine' });
    expect(published.status, JSON.stringify(published.body)).toBe(200);
    expect(published.body).toMatchObject({ status: 'published', shared: false, approval_kind: 'report_publish' });
    const stranger = await actor(app, db, { grants: [['reports', 'publish'], ['procurement', 'view']] });
    expect((await stranger.api.call('post', `/reports/custom/${saved.body.id}/publish`, { reason: 'publish yours' })).status).toBe(404);
    await putSettings(api, '/reports/custom/settings', { share_enabled: false });
    try {
      const second = await owner.api.call('put', '/reports/custom', { name: 'No share', definition, shared: false });
      expect(second.status).toBe(200);
      expect((await owner.api.call('post', `/reports/custom/${second.body.id}/publish`,
        { reason: 'publish and share', shared: true })).status).toBe(403);
      const plain = await owner.api.call('post', `/reports/custom/${second.body.id}/publish`, { reason: 'publish only' });
      expect(plain.body).toMatchObject({ status: 'published', shared: false });
    } finally {
      await putSettings(api, '/reports/custom/settings', { share_enabled: true });
    }
  });

  it('definition, version and snapshot-retention settings are enforced', async () => {
    const api = await adminApi();
    await putSettings(api, '/reports/custom/settings', {
      max_definitions_per_owner: 1, max_versions: 1, snapshot_retention_days: 1,
    });
    try {
      const a = await actor(app, db, { grants: [['reports', 'draft'], ['reports', 'edit_definition'], ['procurement', 'view']] });
      const one = await a.api.call('put', '/reports/custom', { name: 'Only one', definition, shared: false });
      expect(one.status, JSON.stringify(one.body)).toBe(200);
      expect((await a.api.call('put', '/reports/custom', { name: 'One too many', definition, shared: false })).status).toBe(422);
      expect((await a.api.call('put', '/reports/custom',
        { id: one.body.id, name: 'Edited', definition, shared: false })).status).toBe(422);
      const snap = await a.api.call('post', `/reports/custom/${one.body.id}/snapshot`, {});
      expect(snap.status, JSON.stringify(snap.body)).toBe(200);
      expect(snap.body.retention_days).toBe(1);
      const old = await db.query(
        `INSERT INTO report_custom_snapshots (definition_id, version, run, citations, created_by, created_at)
         VALUES ($1, 1, '{}'::jsonb, '[]'::jsonb, $2, now() - interval '10 days') RETURNING id`,
        [one.body.id, a.user.id]);
      expect((await a.api.call('post', `/reports/custom/${one.body.id}/snapshot`, {})).status).toBe(200);
      const left = await db.query('SELECT id FROM report_custom_snapshots WHERE id = $1', [old.rows[0].id]);
      expect(left.rows).toHaveLength(0);
    } finally {
      await putSettings(api, '/reports/custom/settings', {
        max_definitions_per_owner: 100, max_versions: 50, snapshot_retention_days: 365,
      });
    }
  });

  it('an approve_data holder sees proposals and every decision is state-guarded', async () => {
    const proposer = await actor(app, db, { grants: [['reports', 'propose_data']] });
    const approver = await actor(app, db, { grants: [['reports', 'approve_data']] });
    const insert = async (status: string): Promise<string> => {
      const r = await db.query(
        `INSERT INTO report_data_change_proposals
           (proposer_id, register_key, record_id, field, before_value, after_value, reason, status)
         VALUES ($1, 'procurement', gen_random_uuid(), 'state', '"open"'::jsonb, '"closed"'::jsonb,
                 'audit fix proposal', $2) RETURNING id`,
        [proposer.user.id, status]);
      return r.rows[0].id as string;
    };
    const proposed = await insert('proposed');
    const list = await approver.api.call('get', '/reports/data-changes');
    expect(list.status, JSON.stringify(list.body)).toBe(200);
    expect(list.body.items.map((i: { id: string }) => i.id)).toContain(proposed);
    const own = await proposer.api.call('get', '/reports/data-changes');
    expect(own.body.items.map((i: { id: string }) => i.id)).toContain(proposed);
    const rejected = await approver.api.call('post', `/reports/data-changes/${proposed}/decide`,
      { decision: 'reject', reason: 'not now' });
    expect(rejected.body.status).toBe('rejected');
    for (const decision of ['reject', 'approve_execute', 'rollback']) {
      expect((await approver.api.call('post', `/reports/data-changes/${proposed}/decide`,
        { decision, reason: 'again' })).status).toBe(409);
    }
    const executed = await insert('executed');
    expect((await approver.api.call('post', `/reports/data-changes/${executed}/decide`,
      { decision: 'approve_execute', reason: 'again' })).status).toBe(409);
    const rollback = await approver.api.call('post', `/reports/data-changes/${executed}/decide`,
      { decision: 'rollback', reason: 'undo it' });
    expect(rollback.status, JSON.stringify(rollback.body)).toBe(200);
    expect(rollback.body.rollback_proposal.status).toBe('proposed');
    const still = await db.query('SELECT status FROM report_data_change_proposals WHERE id = $1', [executed]);
    expect(still.rows[0].status).toBe('executed');
    const compensating = rollback.body.rollback_proposal.id as string;
    expect((await approver.api.call('post', `/reports/data-changes/${compensating}/decide`,
      { decision: 'reject', reason: 'keep it' })).status).toBe(200);
    const after = await db.query('SELECT status FROM report_data_change_proposals WHERE id = $1', [executed]);
    expect(after.rows[0].status).toBe('executed');
  });

  it('Ask presence distinguishes wide, mobile and excluded surfaces', async () => {
    const api = await adminApi();
    const a = await actor(app, db, { grants: [['reports', 'view']], regions: [2] });
    const wide = await a.api.call('get', '/reports/ask-presence?surface=report_center&form_factor=wide');
    expect(wide.body).toMatchObject({ visible: true, placement: 'header+contextual', panel: 'contextual' });
    const mobile = await a.api.call('get', '/reports/ask-presence?surface=connect&form_factor=mobile');
    expect(mobile.body).toMatchObject({ visible: true, placement: 'bottom+bottom_panel', panel: 'bottom' });
    await putSettings(api, '/reports/custom/settings', {
      ask_excluded_surfaces: ['table'], ask_contextual: false,
    });
    try {
      const excluded = await a.api.call('get', '/reports/ask-presence?surface=table&form_factor=wide');
      expect(excluded.body).toMatchObject({ visible: false, reason: 'excluded_surface' });
      const plain = await a.api.call('get', '/reports/ask-presence?surface=report_center&form_factor=wide');
      expect(plain.body).toMatchObject({ visible: true, contextual: false, placement: 'header' });
    } finally {
      await putSettings(api, '/reports/custom/settings', {
        ask_excluded_surfaces: [], ask_contextual: true,
      });
    }
  });
});
