import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PdfService } from '../src/pdf/pdf.service';
import { MasterExportService } from '../src/exports/master-export.service';
import { startApp, superDbDash } from './helpers';
import { actor } from './wf-helpers';
import type { Actor } from './wf-helpers';

/**
 * Load test (production readiness review, item 1): 100 signed-in users at the same time on 1000 synthetic sites, a mix of the read screens people
 * open all day; the acceptance criterion is owner-answers-2026-11-04.md "pages under 2 s" (95th percentile) with no failed request.
 *
 * Repeatable, and off by default (it takes minutes): `LOAD_TEST=1 npm run test:load`. Knobs: LOAD_USERS (100), LOAD_THINK_MS (10000, 0 = back to back, a stress run), LOAD_POOL (database connections of the API, 10), LOAD_ROUNDS (20 passes of the mix per user),
 * LOAD_OUT (a file for the Markdown result table; default: print only).
 * Reports mix (m177, opt-in): LOAD_REPORTS=1 adds report outputs to the same run; LOAD_REPORT_PCT (5) is the share of rounds that ask for one (a list export, and the weekly pack as PDF when Chromium is installed).
 * Smoke variant (mechanics, not timings): LOAD_TEST=1 LOAD_REPORTS=1 LOAD_USERS=5 LOAD_ROUNDS=2 LOAD_SITES=50 LOAD_THINK_MS=0 LOAD_REPORT_PCT=100. See docs/ops/load-test.md for how to read the result and what it does not prove.
 * The users and the app share one process here, so the numbers include the client side: they are a floor for the server, not a substitute for a run
 * against the production-like host (docs/ops/load-test.md, "Where to run it").
 */
const ON = process.env.LOAD_TEST === '1';
const USERS = Number(process.env.LOAD_USERS ?? 100);
const ROUNDS = Number(process.env.LOAD_ROUNDS ?? 20);
const SITES = Number(process.env.LOAD_SITES ?? 1000);
// The API opens at most this many database connections (Prisma `connection_limit`; its own default is 2 x CPUs + 1, 3 on a 1 vCPU box, which starves 100 users).
// Think time between two requests of one user (a person reads the page before the next click); each user starts at a random point inside it.
const THINK_MS = Number(process.env.LOAD_THINK_MS ?? 10_000);
const POOL = Number(process.env.LOAD_POOL ?? 10);
// Share of sites with the late-prone dates (100 = the original synthetic pattern, about a quarter of the tasks late; 20 = about 5% late, closer to a real project).
// The /dashboard cache TTL in ms for the run (30000 = the API default; 0 = off, to see the cost without it).
const CACHE_MS = process.env.LOAD_CACHE_MS ?? '30000';
const LATE_PCT = Number(process.env.LOAD_LATE_PCT ?? 100);
const REPORTS = process.env.LOAD_REPORTS === '1';
const REPORT_PCT = Number(process.env.LOAD_REPORT_PCT ?? 5);
// Baselines (m177 decision 2), confirmed or adjusted after the first measured run: they are not SLAs.
const PDF_TIMEOUT_MS = 30_000;
const MIX = ['/dashboard', '/dashboard/site-map', '/project-status?group_by=region', '/sites?limit=50', '/search?q=PF', '/me/profile'] as const;

let app: NestExpressApplication;
let db: PgClient;
const users: Actor[] = [];
const sleep = (ms: number): Promise<void> => new Promise((ok) => setTimeout(ok, ms));
const pdfTemps = (): string[] => readdirSync(tmpdir()).filter((n) => n.startsWith('pmis-pdf-'));

/** One report output: ask for it, poll the caller's exports until it is done, download it. Returns the milliseconds from request to a downloadable file, or the failure. */
async function oneReport(u: Actor, body: Record<string, unknown>): Promise<{ ms: number; status: number; failed?: string }> {
  const t0 = performance.now();
  const start = await u.api.call('post', '/exports/master', body);
  if (start.status !== 202) return { ms: performance.now() - t0, status: start.status, failed: `start ${start.status}` };
  const id = start.body.id as string;
  for (let i = 0; i < 600; i++) {
    const list = await u.api.call('get', '/exports/master');
    const e = list.body?.items?.find((x: { id: string }) => x.id === id);
    if (e?.status === 'done') {
      const dl = await u.api.call('get', `/exports/master/${id}/download`);
      return { ms: performance.now() - t0, status: dl.status, ...(dl.status === 200 ? {} : { failed: `download ${dl.status}` }) };
    }
    if (e?.status === 'failed') return { ms: performance.now() - t0, status: 500, failed: 'export failed' };
    await sleep(250);
  }
  return { ms: performance.now() - t0, status: 504, failed: 'export did not finish' };
}

const pct = (xs: number[], p: number): number => xs[Math.min(xs.length - 1, Math.floor((p / 100) * xs.length))]!;

describe.skipIf(!ON)('load test: 100 users, 1000 sites', () => {
  beforeAll(async () => {
    process.env.DASHBOARD_CACHE_TTL_MS = CACHE_MS;
    const url = new URL(process.env.TEST_DATABASE_URL_DASHPERF as string);
    url.searchParams.set('connection_limit', String(POOL));
    app = await startApp({ databaseUrl: url.toString() });
    db = await superDbDash(true);
    await db.query(readFileSync(join(__dirname, 'dash-seed.sql'), 'utf8'));
    await db.query(`SELECT dash_seed_sites(${SITES}, 'PF', ${LATE_PCT})`);
    await db.query('ANALYZE');
    const grants: [string, string][] = [['dashboard', 'view'], ['issues', 'view'], ['sites', 'view'], ...(REPORTS ? [['sites', 'export'] as [string, string], ['dashboard', 'export'] as [string, string], ['gecol', 'view'] as [string, string]] : [])];
    for (let i = 0; i < USERS; i++) users.push(await actor(app, db, { regions: i % 5 === 0 ? null : [1 + (i % 7), 1 + ((i + 3) % 7)], grants }));
  }, 600_000);
  afterAll(async () => {
    await db?.end();
    await app?.close();
  });

  it('every user runs the mix at the same time: p95 under 2 s and no failed request', async () => {
    const lat: Record<string, number[]> = {};
    const bad: string[] = [];
    const listMs: number[] = [];
    const pdfMs: number[] = [];
    const badReports: string[] = [];
    const tempsBefore = pdfTemps().length;
    // the PDF queue wait of every render: the time inside renderHtml (queue wait plus render) minus the render alone, measured once with no other render running
    const pdfSvc = REPORTS ? app.get(PdfService) : null;
    const pdfOk = pdfSvc?.available() ?? false;
    const inRender: number[] = [];
    let solo = 0;
    const original = pdfSvc ? pdfSvc.renderHtml.bind(pdfSvc) : null;
    if (pdfSvc && original && pdfOk) {
      const t = performance.now();
      await original('<p>probe</p>');
      solo = performance.now() - t;
      pdfSvc.renderHtml = async (...a: Parameters<PdfService['renderHtml']>) => {
        const t0 = performance.now();
        try { return await original(...a); } finally { inRender.push(performance.now() - t0); }
      };
    }
    const started = performance.now();
    await Promise.all(users.map(async (u, i) => {
      await new Promise((ok) => setTimeout(ok, Math.random() * THINK_MS));
      for (let r = 0; r < ROUNDS; r++) {
        if (r > 0) await new Promise((ok) => setTimeout(ok, THINK_MS * (0.5 + Math.random())));
        if (REPORTS && Math.random() * 100 < REPORT_PCT) {
          const pdf = pdfOk && Math.random() < 0.5;
          const out = await oneReport(u, pdf ? { pack: 'weekly', format: 'pdf' } : { view: { source: 'sites', filters: {}, columns: ['site_code'] } });
          (pdf ? pdfMs : listMs).push(out.ms);
          if (out.failed) badReports.push(`${pdf ? 'pdf' : 'list'}: ${out.failed}`);
          continue;
        }
        const path = MIX[(i + r) % MIX.length]!;
        const t0 = performance.now();
        const res = await u.api.call('get', path);
        (lat[path] ??= []).push(performance.now() - t0);
        if (res.status !== 200) bad.push(`${path} -> ${res.status}`);
      }
    }));
    const wall = (performance.now() - started) / 1000;
    const all = Object.values(lat).flat().sort((a, b) => a - b);
    const rows = Object.entries(lat).map(([path, xs]) => {
      xs.sort((a, b) => a - b);
      return `| \`${path}\` | ${xs.length} | ${Math.round(pct(xs, 50))} | ${Math.round(pct(xs, 95))} | ${Math.round(pct(xs, 99))} | ${Math.round(xs[xs.length - 1]!)} |`;
    });
    if (REPORTS) {
      await app.get(MasterExportService).idle();
      if (pdfSvc && original) pdfSvc.renderHtml = original;
    }
    const reportRows: string[] = [];
    if (REPORTS) {
      const row = (name: string, xs: number[]): string => {
        const v = [...xs].sort((a, b) => a - b);
        return v.length ? `| ${name} | ${v.length} | ${Math.round(pct(v, 50))} | ${Math.round(pct(v, 95))} | - | ${Math.round(v[v.length - 1]!)} |` : `| ${name} | 0 | skipped | skipped | - | - |`;
      };
      const wait = inRender.map((x) => Math.max(0, x - solo));
      reportRows.push(row('report: list export (request to download)', listMs), row(pdfOk ? 'report: weekly pack PDF (request to download)' : 'report: weekly pack PDF (Chromium absent, skipped)', pdfMs), row('PDF queue wait (estimate: time in render minus a solo render)', wait));
    }
    const md = [
      `Load test: ${USERS} users at the same time, ${SITES} sites, pool ${POOL}, ${ROUNDS} requests each, think time ${THINK_MS / 1000} s (${all.length} in all), ${wall.toFixed(1)} s wall time, ${(all.length / wall).toFixed(1)} requests/s, ${bad.length} failed.`,
      '',
      '| Request | Count | p50 ms | p95 ms | p99 ms | Max ms |',
      '|---|---|---|---|---|---|',
      ...rows,
      ...reportRows,
      `| **All** | ${all.length} | ${Math.round(pct(all, 50))} | ${Math.round(pct(all, 95))} | ${Math.round(pct(all, 99))} | ${Math.round(all[all.length - 1]!)} |`,
      '',
    ].join('\n');
    console.log(md);
    if (process.env.LOAD_OUT) writeFileSync(process.env.LOAD_OUT, md);
    expect(bad.slice(0, 5)).toEqual([]);
    expect(pct(all, 95)).toBeLessThan(2000);
    if (REPORTS) {
      expect(badReports.slice(0, 5)).toEqual([]);
      const wait = inRender.map((x) => Math.max(0, x - solo)).sort((a, b) => a - b);
      if (wait.length) expect(pct(wait, 95)).toBeLessThan(PDF_TIMEOUT_MS);
      expect(pdfTemps().length).toBeLessThanOrEqual(tempsBefore);
    }
  }, 900_000);
});
