import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { plainAdmin } from './wf-helpers';

/** R1-2 (contract 0.15.9906, migration 9906): the Reports settings, the data-source index and the report library. */
let app: NestExpressApplication;
let db: PgClient;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
afterAll(async () => {
  await db.end();
  await app.close();
});

describe('reports settings', () => {
  it('reads the defaults, refuses bad values and a short reason, and saves with an audit row', async () => {
    const a = await plainAdmin(app, db);
    const got = await a.api.call('get', '/settings/reports');
    expect(got.status).toBe(200);
    expect(got.body.config.row_limit).toBe(5000);
    expect(got.body.config.default_format).toBe('pdf');
    expect(got.body.config.retention_days).toBe(365);
    expect(got.body.config.snapshot_retention_days).toBe(90);
    expect(got.body.config.mail_language).toBe('recipient');
    expect(got.body.can_edit).toBe(true);
    const put = (body: unknown) => a.api.call('put', '/settings/reports', body, { 'if-match': '*' });
    expect((await put({ reason: 'x', row_limit: 50 })).status).toBe(422);                    // below the floor
    expect((await put({ reason: 'Bad row limit', row_limit: 50 })).status).toBe(422);
    expect((await put({ reason: 'Bad format', default_format: 'doc' })).status).toBe(422);
    expect((await put({ reason: 'Bad bands', scope: { health_bands: { green: 85, amber: 70 } } })).status).toBe(422); // health bands live in the one thresholds store (#1944), not here
    expect(got.body.config.scope).not.toHaveProperty('health_bands');
    expect((await put({ reason: 'Bad scope', scope: { evm_thresholds: { spi_low: 5 } } })).status).toBe(422);
    expect((await put({ reason: 'ok', row_limit: 1000 })).status).toBe(422);                 // a reason of 2 characters
    const ok = await put({ reason: 'Row limit for the board pack', row_limit: 1000 });
    expect(ok.status).toBe(200);
    expect(ok.body.config.row_limit).toBe(1000);
    const audit = await db.query(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'reports_config_update' AND entity_id = 'reports.config'`);
    expect(audit.rows[0].n).toBeGreaterThan(0);
    await put({ reason: 'Restore the default', row_limit: 5000 });
  });

  it('the source index lists every active register and the PMO families, searched', async () => {
    const a = await plainAdmin(app, db);
    const all = await a.api.call('get', '/exports/sources');
    expect(all.status).toBe(200);
    const items = all.body.items as Array<{ key: string; kind: string; certified: boolean; available: boolean; dependency: string | null }>;
    expect(items.some((i) => i.key.startsWith('src_'))).toBe(true);
    const pmo = items.filter((i) => i.kind === 'pmo');
    expect(pmo.map((i) => i.key).sort()).toEqual([
      'pmo_baselines', 'pmo_benefits', 'pmo_contracts', 'pmo_evm', 'pmo_finance', 'pmo_gates', 'pmo_metrics_dictionary', 'pmo_portfolio_rollup', 'pmo_risks',
    ]);
    // no PMO backing objects have landed on main: every family is listed with its dependency, never with invented numbers
    expect(pmo.every((i) => i.available === false && !!i.dependency)).toBe(true);
    const found = await a.api.call('get', '/exports/sources?q=pmo_evm');
    expect((found.body.items as Array<{ key: string }>).map((i) => i.key)).toEqual(['pmo_evm']);
  });

  it('the library holds favourites and recent, searches them, and keeps only the latest 20 recent', async () => {
    const a = await plainAdmin(app, db);
    const lib = await a.api.call('get', '/exports/library');
    expect(lib.status).toBe(200);
    expect(Array.isArray(lib.body.sources)).toBe(true);
    expect(lib.body.favourites).toEqual([]);
    expect(lib.body.recent).toEqual([]);
    const src = (lib.body.sources as Array<{ key: string }>).find((s) => s.key.startsWith('src_'))?.key as string;
    expect((await a.api.call('post', '/exports/library/favourite', { report_key: 'not a key', favourite: true, label: 'x' })).status).toBe(422);
    const fav = await a.api.call('post', '/exports/library/favourite', { report_key: src, favourite: true, label: 'My register' });
    expect(fav.status).toBe(200);
    expect((fav.body as Array<{ report_key: string }>).map((f) => f.report_key)).toContain(src);
    for (let n = 0; n < 22; n += 1) {
      const r = await a.api.call('post', '/exports/library/recent', { report_key: `src_recent_${String(n).padStart(2, '0')}`, label: `Recent ${n}` });
      expect(r.status).toBe(200);
    }
    const after = await a.api.call('get', '/exports/library');
    expect((after.body.recent as Array<unknown>).length).toBe(20);
    const un = await a.api.call('post', '/exports/library/favourite', { report_key: src, favourite: false });
    expect((un.body as Array<unknown>).length).toBe(0);
  });
});
