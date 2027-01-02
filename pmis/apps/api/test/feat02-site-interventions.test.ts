import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, startApp, superDb } from './helpers';
import { actor, makeSite, plainAdmin, type Actor } from './wf-helpers';
import { canOpenIntervention, effectiveMaxOpen, nextSeq } from '../src/sites/site-interventions';

const root = join(__dirname, '..', '..', '..');
const sql = readFileSync(join(root, 'db/sql/202701012100_feat02_site_interventions.sql'), 'utf8');
const mirror = readFileSync(join(root,
  'apps/api/prisma/migrations/202701012100_feat02_site_interventions/migration.sql'), 'utf8');
const cfg = { enabled: true, max_open_per_discipline: 1, allow_multiple_open_per_discipline: false,
  disciplines: ['rf', 'civil'], scenarios: ['hot_swap', 'expansion'] };

describe('FEAT-02 rules', () => {
  it('one open per discipline by default; Settings raises the cap', () => {
    expect(effectiveMaxOpen(cfg)).toBe(1);
    expect(canOpenIntervention(cfg, 'rf', 'hot_swap', 0).ok).toBe(true);
    const refused = canOpenIntervention(cfg, 'rf', 'hot_swap', 1);
    expect(refused.ok).toBe(false);
    if (!refused.ok) expect(refused.message).toContain('maximum 1');
    const raised = { ...cfg, allow_multiple_open_per_discipline: true, max_open_per_discipline: 3 };
    expect(canOpenIntervention(raised, 'rf', 'hot_swap', 2).ok).toBe(true);
    expect(canOpenIntervention(cfg, 'power', 'hot_swap', 0).ok).toBe(false);
    expect(nextSeq([1, 2])).toBe(3);
  });
  it('migration+mirror identical, settings complete, no broad policy', () => {
    expect(mirror).toBe(sql);
    expect(sql).toContain('site_interventions');
    expect(sql).toContain('sites.interventions');
    expect(sql).toContain('"max_open_per_discipline": 1');
    expect(sql).toContain('FORCE ROW LEVEL SECURITY');
    expect(sql).not.toContain('USING (true)');
  });
});

let app: NestExpressApplication; let db: PgClient; let admin: Actor;
beforeAll(async () => { app = await startApp(); db = await superDb(); admin = await plainAdmin(app, db); });
afterAll(async () => { await db.end(); await app.close(); });

describe('FEAT-02 under sham_app', () => {
  it('hot swap gets its own seq/dates; second open rf refused; first rollout unchanged', async () => {
    const made = await makeSite(db, 2, { prefix: 'FEAT02SEQ' });
    const site = made.id;
    await db.query('BEGIN');
    try {
      await beginAs(db, admin.user.id);
      await db.query('SET LOCAL ROLE sham_app');
      const firstOpened = (await db.query(
        `SELECT public.site_intervention_open($1, $2::jsonb, $3) AS j`,
        [site, JSON.stringify({ discipline: 'civil', scenario: 'new_build',
          planned_start: '2027-01-01', planned_finish: '2027-03-01' }), 'FEAT-02 first rollout test'])).rows[0].j;
      expect(firstOpened.seq_no).toBe(1);
      const before = (await db.query('SELECT public.site_interventions_json($1) AS j', [site])).rows[0].j;
      const first = before.items.find((i: { id: string }) => i.id === firstOpened.id);
      expect(first).toBeTruthy();
      const opened = (await db.query(
        `SELECT public.site_intervention_open($1, $2::jsonb, $3) AS j`,
        [site, JSON.stringify({ discipline: 'rf', scenario: 'hot_swap',
          planned_start: '2027-02-01', planned_finish: '2027-05-01' }), 'FEAT-02 hot swap test'])).rows[0].j;
      expect(opened.seq_no).toBe(2);
      expect(opened.scenario).toBe('hot_swap');
      await db.query('SAVEPOINT feat02_refused');
      await expect(db.query(
        `SELECT public.site_intervention_open($1, $2::jsonb, $3) AS j`,
        [site, JSON.stringify({ discipline: 'rf', scenario: 'expansion',
          planned_start: '2027-06-01', planned_finish: '2027-09-01' }), 'FEAT-02 second rf test']))
        .rejects.toThrow(/open intervention/);
      await db.query('ROLLBACK TO SAVEPOINT feat02_refused');
      await db.query('RESET ROLE');
      const after = (await db.query('SELECT public.site_interventions_json($1) AS j', [site])).rows[0].j;
      if (first) {
        const kept = after.items.find((i: { id: string }) => i.id === first.id);
        expect(kept.planned_start).toBe(first.planned_start);
        expect(kept.status).toBe(first.status);
      }
    } finally { await db.query('ROLLBACK'); }
  });
  it('settings registry row carries the owner default cap of 1', async () => {
    await db.query('BEGIN');
    try {
      await beginAs(db, admin.user.id);
      await db.query('SET LOCAL ROLE sham_app');
      // settings_registry is door-only for sham_app (9639); read the row as owner.
      await db.query('RESET ROLE');
      const row = (await db.query(
        `SELECT default_value, screen, owner_door FROM settings_registry WHERE key = 'sites.interventions'`)).rows[0];
      expect(row.default_value.max_open_per_discipline).toBe(1);
      expect(row.default_value.allow_multiple_open_per_discipline).toBe(false);
      expect(row.screen).toBe('/admin/settings/sites/interventions');
      expect(row.owner_door).toBe('admin_save_setting');
      await db.query('RESET ROLE');
    } finally { await db.query('ROLLBACK'); }
  });
});

describe('V14-02 FEAT-02 authorization (IDOR differential)', () => {
  it('ordinary, contractor and cross-region/project actors are refused; region manager and signed job pass', async () => {
    const site = await makeSite(db, 2, { prefix: 'V1402' });
    const ordinary = await actor(app, db, { level: 'view', regions: [2], modules: ['sites'], grants: [] });
    const cross = await actor(app, db, { regions: [1], modules: ['sites'],
      grants: [['sites', 'view'], ['sites', 'edit']] });
    const manager = await actor(app, db, { regions: [2], modules: ['sites'],
      grants: [['sites', 'view'], ['sites', 'edit']] });
    const contractor = await actor(app, db, { regions: null, modules: null,
      grants: [['sites', 'view'], ['sites', 'edit']] });
    const party = (await db.query(
      `INSERT INTO external_parties (name, type, is_active) VALUES ($1, 'cw_contractor', true) RETURNING id`,
      [`V14-02 Co ${Date.now()}`])).rows[0].id as string;
    await db.query('INSERT INTO external_portal_members (user_id, party_id) VALUES ($1, $2)',
      [contractor.user.id, party]);

    // HTTP layer: ordinary 403, cross-region 404 (no existence leak), contractor 403.
    expect((await ordinary.api.call('get', `/sites/${site.id}?view=interventions`)).status).toBe(403);
    expect((await ordinary.api.call('patch', `/sites/${site.id}`,
      { intervention: { action: 'open', reason: 'v14 ordinary', discipline: 'rf', scenario: 'hot_swap',
        planned_start: '2027-02-01', planned_finish: '2027-05-01' } })).status).toBe(403);
    expect((await cross.api.call('get', `/sites/${site.id}?view=interventions`)).status).toBe(404);
    expect((await cross.api.call('patch', `/sites/${site.id}`,
      { intervention: { action: 'open', reason: 'v14 cross region', discipline: 'rf', scenario: 'hot_swap',
        planned_start: '2027-02-01', planned_finish: '2027-05-01' } })).status).toBe(404);
    expect((await contractor.api.call('get', `/sites/${site.id}?view=interventions`)).status).toBe(403);
    // Cross-project payload is refused for the region manager too.
    expect((await manager.api.call('patch', `/sites/${site.id}`,
      { intervention: { action: 'open', reason: 'v14 cross project', discipline: 'civil', scenario: 'expansion',
        project_id: '00000000-0000-4000-8000-000000000001',
        planned_start: '2027-02-01', planned_finish: '2027-05-01' } })).status).toBe(404);
    // Authorized region manager: read, open, transition all pass over HTTP.
    expect((await manager.api.call('get', `/sites/${site.id}?view=interventions`)).status).toBe(200);
    const openedHttp = await manager.api.call('patch', `/sites/${site.id}`,
      { intervention: { action: 'open', reason: 'v14 manager open', discipline: 'civil', scenario: 'expansion',
        planned_start: '2027-02-01', planned_finish: '2027-05-01' } });
    expect(openedHttp.status).toBe(200);
    const httpId = (openedHttp.body as { id: string }).id;
    expect((await ordinary.api.call('patch', `/sites/${site.id}`,
      { intervention: { action: 'transition', id: httpId, reason: 'v14 ordinary transition', status: 'on_air' } })).status).toBe(403);
    expect((await cross.api.call('patch', `/sites/${site.id}`,
      { intervention: { action: 'transition', id: httpId, reason: 'v14 cross transition', status: 'on_air' } })).status).toBe(404);
    expect((await manager.api.call('patch', `/sites/${site.id}`,
      { intervention: { action: 'transition', id: httpId, reason: 'v14 manager transition', status: 'on_air' } })).status).toBe(200);

    // DB doors under sham_app, same differential, plus the signed job.
    await db.query('BEGIN');
    try {
      const refused = async (sql: string, params: unknown[], pattern: RegExp) => {
        await db.query('SAVEPOINT v1402_refused');
        await expect(db.query(sql, params)).rejects.toThrow(pattern);
        await db.query('ROLLBACK TO SAVEPOINT v1402_refused');
      };
      for (const who of [ordinary, cross, contractor]) {
        await beginAs(db, who.user.id);
        await db.query('SET LOCAL ROLE sham_app');
        await refused('SELECT public.site_interventions_json($1) AS j', [site.id],
          /permission|portal|not found/);
        await refused('SELECT public.site_intervention_open($1, $2::jsonb, $3) AS j',
          [site.id, JSON.stringify({ discipline: 'rf', scenario: 'hot_swap',
            planned_start: '2027-02-01', planned_finish: '2027-05-01' }), 'v14 door open'],
          /permission|portal|not found/);
        await refused('SELECT public.site_intervention_transition($1, $2, $3) AS j',
          [httpId, 'closed', 'v14 door transition'], /permission|portal|not found/);
        const direct = await db.query(
          'SELECT id FROM site_interventions WHERE site_id = $1', [site.id]);
        expect(direct.rows).toHaveLength(0);
        await db.query('RESET ROLE');
      }
      await beginAs(db, manager.user.id);
      await db.query('SET LOCAL ROLE sham_app');
      const mine = (await db.query('SELECT public.site_interventions_json($1) AS j',
        [site.id])).rows[0].j;
      expect(mine.items.length).toBeGreaterThan(0);
      await refused('SELECT public.site_intervention_open($1, $2::jsonb, $3) AS j',
        [site.id, JSON.stringify({ discipline: 'rf', scenario: 'hot_swap',
          project_id: '00000000-0000-4000-8000-000000000001',
          planned_start: '2027-02-01', planned_finish: '2027-05-01' }), 'v14 cross project door'],
        /project scope/);
      await refused('SELECT public.setting_sites_interventions() AS j', [],
        /permission denied/);
      const directMine = await db.query(
        'SELECT id FROM site_interventions WHERE site_id = $1', [site.id]);
      expect(directMine.rows.length).toBeGreaterThan(0);
      await db.query('RESET ROLE');
      await beginAs(db, null, { via: 'job', jobName: 'site_interventions' });
      await db.query('SET LOCAL ROLE sham_app');
      const jobOpened = (await db.query(
        'SELECT public.site_intervention_open($1, $2::jsonb, $3) AS j',
        [site.id, JSON.stringify({ discipline: 'power', scenario: 'upgrade',
          planned_start: '2027-02-01', planned_finish: '2027-05-01' }), 'v14 signed job open'])).rows[0].j;
      expect(jobOpened.discipline).toBe('power');
      const jobRead = (await db.query('SELECT public.site_interventions_json($1) AS j',
        [site.id])).rows[0].j;
      expect(jobRead.items.some((i: { id: string }) => i.id === jobOpened.id)).toBe(true);
      await db.query('RESET ROLE');
    } finally { await db.query('ROLLBACK'); }
  });
});
