import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDbDash } from './helpers';
import { plainAdmin } from './wf-helpers';
import type { Actor } from './wf-helpers';

/**
 * Large-data measurement (docs/ops/perf-budgets.md): thousands of projects and
 * sites, median-of-runs timings for the read screens people open all day.
 *
 * Opt-in only (seeding takes minutes): LARGE_DATA_PERF=1. Architecture item 20:
 * correctness (row counts, HTTP 200) and the median budget (default 2000 ms,
 * LARGE_DATA_BUDGET_MS) are asserted at thousands scale; timings are also
 * reported (console + optional LARGE_DATA_OUT JSON, judged blocking by
 * tools/perf/check-perf-budgets.mjs --large-data). Run it against a throwaway
 * test database only, never production.
 *
 * Knobs: LARGE_DATA_SITES (5000), LARGE_DATA_PROJECTS (2000), LARGE_DATA_BUDGET_MS (2000; 0 = report-only first run on new hardware),
 * LARGE_DATA_RUNS (3, median), LARGE_DATA_OUT (JSON report path).
 * The existing dashboard-perf suite keeps its hard 2s budget at 1000 sites;
 * this file extends measurement to thousands without inventing a budget
 * before a baseline exists.
 */
const ON = process.env.LARGE_DATA_PERF === '1';
const SITES = Number(process.env.LARGE_DATA_SITES ?? 5000);
const PROJECTS = Number(process.env.LARGE_DATA_PROJECTS ?? 2000);
const RUNS = Number(process.env.LARGE_DATA_RUNS ?? 3);
const BUDGET_MS = Number(process.env.LARGE_DATA_BUDGET_MS ?? 2000);
const PATHS = ['/dashboard', '/dashboard/site-map', '/project-status?group_by=region', '/sites?limit=50', '/search?q=LD'] as const;

let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;

const median = (xs: number[]): number => {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)]!;
};

describe.skipIf(!ON)('large data: thousands of projects and sites (blocking median budget)', () => {
  beforeAll(async () => {
    app = await startApp({ databaseUrl: process.env.TEST_DATABASE_URL_DASHPERF as string });
    db = await superDbDash(true);
    await db.query(readFileSync(join(__dirname, 'dash-seed.sql'), 'utf8'));
    await db.query(`SELECT dash_seed_sites(${SITES}, 'LD')`);
    // Synthetic projects in bulk; triggers off while loading, like dash-seed.
    await db.query('BEGIN');
    try {
      await db.query("SET LOCAL session_replication_role = replica");
      await db.query(
        `INSERT INTO projects (code, name_en, status, project_type, region_id)
         SELECT 'LD-P-' || lpad(g::text, 5, '0'), 'Large data project ' || g, 'active', 'delivery', 1 + (g % 7)
         FROM generate_series(1, $1) AS g
         ON CONFLICT (code) DO NOTHING`,
        [PROJECTS],
      );
      await db.query('COMMIT');
    } catch (e) {
      await db.query('ROLLBACK');
      throw e;
    }
    await db.query('ANALYZE');
    admin = await plainAdmin(app, db, true);
  }, 900_000);

  afterAll(async () => {
    await db?.end();
    await app?.close();
  });

  it('seeds thousands of projects and sites and reports median timings', async () => {
    const counts = await db.query(
      `SELECT (SELECT count(*)::int FROM sites WHERE site_code LIKE 'LD-%') AS sites,
              (SELECT count(*)::int FROM projects WHERE code LIKE 'LD-P-%') AS projects`,
    );
    expect(counts.rows[0].sites).toBe(SITES);
    expect(counts.rows[0].projects).toBe(PROJECTS);

    const report: { path: string; runsMs: number[]; medianMs: number }[] = [];
    for (const path of PATHS) {
      const times: number[] = [];
      for (let i = 0; i < RUNS; i++) {
        const t0 = performance.now();
        const res = await admin.api.call('get', path);
        times.push(performance.now() - t0);
        expect(res.status, `${path}: ${JSON.stringify(res.body).slice(0, 300)}`).toBe(200);
      }
      report.push({ path, runsMs: times.map((t) => Math.round(t)), medianMs: Math.round(median(times)) });
      console.info(`[large-data] ${path} median ${Math.round(median(times))} ms of ${RUNS} (${times.map((t) => t.toFixed(0)).join(', ')})`);
    }
    if (process.env.LARGE_DATA_OUT) {
      writeFileSync(
        process.env.LARGE_DATA_OUT,
        JSON.stringify({ sites: SITES, projects: PROJECTS, runs: RUNS, report }, null, 2),
      );
    }
    // Architecture item 20: blocking budget at thousands scale (mirrors
    // tools/perf/perf-budgets.json largeData). Report-only only when explicitly
    // LARGE_DATA_BUDGET_MS=0 for a first run on new hardware.
    if (BUDGET_MS > 0) {
      for (const r of report) expect(r.medianMs, `${r.path} median ${r.medianMs}ms over budget ${BUDGET_MS}ms at ${SITES} sites/${PROJECTS} projects`).toBeLessThanOrEqual(BUDGET_MS);
    }
  }, 900_000);
});
