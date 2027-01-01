import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, startApp, superDb } from './helpers';
import { plainAdmin, type Actor } from './wf-helpers';
import { canOpenIntervention, effectiveMaxOpen, nextSeq } from '../src/sites/site-interventions';

const root = join(__dirname, '..', '..', '..');
const sql = readFileSync(join(root, 'db/sql/202701010101_feat02_site_interventions.sql'), 'utf8');
const mirror = readFileSync(join(root,
  'apps/api/prisma/migrations/202701010101_feat02_site_interventions/migration.sql'), 'utf8');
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
    await db.query('BEGIN');
    try {
      const site = (await db.query('SELECT id FROM sites ORDER BY created_at LIMIT 1')).rows[0]?.id;
      expect(site).toBeTruthy();
      await beginAs(db, admin.user.id);
      await db.query('SET LOCAL ROLE sham_app');
      const before = (await db.query('SELECT public.site_interventions_json($1) AS j', [site])).rows[0].j;
      const first = before.items[0];
      const opened = (await db.query(
        `SELECT public.site_intervention_open($1, $2::jsonb, $3) AS j`,
        [site, JSON.stringify({ discipline: 'rf', scenario: 'hot_swap',
          planned_start: '2027-02-01', planned_finish: '2027-05-01' }), 'FEAT-02 hot swap test'])).rows[0].j;
      expect(opened.seq_no).toBeGreaterThan(1);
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
      const row = (await db.query(
        `SELECT default_value, screen, owner_door FROM settings_registry WHERE key = 'sites.interventions'`)).rows[0];
      expect(row.default_value.max_open_per_discipline).toBe(1);
      expect(row.default_value.allow_multiple_open_per_discipline).toBe(false);
      expect(row.screen).toBe('/settings/sites/interventions');
      expect(row.owner_door).toBe('admin_save_setting');
      await db.query('RESET ROLE');
    } finally { await db.query('ROLLBACK'); }
  });
});
