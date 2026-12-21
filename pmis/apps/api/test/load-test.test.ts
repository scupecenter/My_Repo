import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PdfService } from '../src/pdf/pdf.service';
import { startApp, superDbDash } from './helpers';
import { actor } from './wf-helpers';
import type { Actor } from './wf-helpers';

/**
 * Load test (production readiness review, item 1): 100 signed-in users at the same time on 1000 synthetic sites, a mix of the read screens people
 * open all day; the acceptance criterion is owner-answers-2026-11-04.md "pages under 2 s" (95th percentile) with no failed request.
 *
 * Repeatable, and off by default (it takes minutes): `LOAD_TEST=1 npm run test:load`. Knobs: LOAD_USERS (100), LOAD_THINK_MS (10000, 0 = back to back, a stress run), LOAD_POOL (database connections of the API, 10), LOAD_ROUNDS (20 passes of the mix per user),
 * LOAD_OUT (a file for the Markdown result table; default: print only). See docs/ops/load-test.md for how to read the result and what it does not prove.
 * The users and the app share one process here, so the numbers include the client side: they are a floor for the server, not a substitute for a run
 * against the production-like host (docs/ops/load-test.md, "Where to run it").
 */
const ON = process.env.LOAD_TEST === '1';
// m177: LOAD_SMOKE=1 is the tiny variant for CI (a few users, one short pass, reports on): it proves the mechanics and the pass rules, never timings.
const SMOKE = process.env.LOAD_SMOKE === '1';
// m177: LOAD_REPORTS=1 adds report outputs to the mix (see REPORTS below); the smoke variant always has them.
const REPORTS_ON = SMOKE || process.env.LOAD_REPORTS === '1';
const USERS = Number(process.env.LOAD_USERS ?? (SMOKE ? 5 : 100));
const ROUNDS = Number(process.env.LOAD_ROUNDS ?? (SMOKE ? 4 : 20));
const SITES = Number(process.env.LOAD_SITES ?? (SMOKE ? 60 : 5000)); // item 20: thousands by default, LOAD_SITES raises/lowers it
// Share of rounds (percent) where a user asks for one report output instead of a read screen. The smoke variant uses a high share so a short run still meets each report.
const REPORT_PCT = Number(process.env.LOAD_REPORT_PCT ?? (SMOKE ? 50 : 5));
// First-run baselines (owner-delegated decision 2026-12-01, Instinct as tech lead): PDF render p95 and PDF queue wait p95 under 30 s. Not SLAs: confirmed or adjusted after the first measured run.
const PDF_P95_MS = Number(process.env.LOAD_PDF_P95_MS ?? 30_000);
const PDF_WAIT_P95_MS = Number(process.env.LOAD_PDF_WAIT_P95_MS ?? 30_000);
const REPORT_POLL_MS = 250;
const REPORT_TIMEOUT_MS = 120_000;
// The API opens at most this many database connections (Prisma `connection_limit`; its own default is 2 x CPUs + 1, 3 on a 1 vCPU box, which starves 100 users).
// Think time between two requests of one user (a person reads the page before the next click); each user starts at a random point inside it.
const THINK_MS = Number(process.env.LOAD_THINK_MS ?? (SMOKE ? 0 : 10_000));
const POOL = Number(process.env.LOAD_POOL ?? 10);
// Share of sites with the late-prone dates (100 = the original synthetic pattern, about a quarter of the tasks late; 20 = about 5% late, closer to a real project).
// The /dashboard cache TTL in ms for the run (30000 = the API default; 0 = off, to see the cost without it).
const CACHE_MS = process.env.LOAD_CACHE_MS ?? '30000';
const LATE_PCT = Number(process.env.LOAD_LATE_PCT ?? 100);
const MIX = ['/dashboard', '/dashboard/site-map', '/project-status?group_by=region', '/sites?limit=50', '/search?q=PF', '/me/profile'] as const;

/**
 * m177: the report outputs of the mix. One entry per report output; a future Report Center report is one more entry here (name, the request, whether it needs the PDF
 * engine). Every output is the same asynchronous job: POST /exports/master (202 with the job id), poll the caller's list until done, download the file.
 */
interface ReportOutput { name: string; body: Record<string, unknown>; pdf: boolean }
const REPORTS: ReportOutput[] = [
  { name: 'export: Master (xlsx)', body: {}, pdf: false },
  { name: 'weekly pack (xlsx)', body: { pack: 'weekly', format: 'xlsx' }, pdf: false },
  { name: 'weekly pack (pdf)', body: { pack: 'weekly', format: 'pdf' }, pdf: true },
];

let app: NestExpressApplication;
let db: PgClient;
const users: Actor[] = [];

const pct = (xs: number[], p: number): number => xs[Math.min(xs.length - 1, Math.floor((p / 100) * xs.length))]!;
const pdfDirs = (): string[] => readdirSync(tmpdir()).filter((n) => n.startsWith('pmis-pdf-'));
const sleep = (ms: number): Promise<void> => new Promise((ok) => setTimeout(ok, ms));

describe.skipIf(!ON)('load test: 100 users, thousands of sites (LOAD_SITES, default 5000)', () => {
  beforeAll(async () => {
    process.env.DASHBOARD_CACHE_TTL_MS = CACHE_MS;
    const url = new URL(process.env.TEST_DATABASE_URL_DASHPERF as string);
    url.searchParams.set('connection_limit', String(POOL));
    app = await startApp({ databaseUrl: url.toString() });
    db = await superDbDash(true);
    await db.query(readFileSync(join(__dirname, 'dash-seed.sql'), 'utf8'));
    await db.query(`SELECT dash_seed_sites(${SITES}, 'PF', ${LATE_PCT})`);
    await db.query('ANALYZE');
    const grants: [string, string][] = [['dashboard', 'view'], ['issues', 'view'], ['sites', 'view'],
      ...(REPORTS_ON ? ([['dashboard', 'export'], ['sites', 'export']] as [string, string][]) : [])];
    for (let i = 0; i < USERS; i++) users.push(await actor(app, db, { regions: i % 5 === 0 ? null : [1 + (i % 7), 1 + ((i + 3) % 7)], grants }));
  }, 600_000);
  afterAll(async () => {
    await db?.end();
    await app?.close();
  });

  it('every user runs the mix at the same time: p95 under 2 s and no failed request', async () => {
    const lat: Record<string, number[]> = {};
    const bad: string[] = [];
    // m177: report metrics, kept apart from the 2 s page target
    const gen: Record<string, number[]> = {};      // time from the request to the file downloaded
    const waits: number[] = [];                    // PDF slot queue wait: time from asking for the render slot to its start
    const reportBad: string[] = [];
    const pdf = app.get(PdfService);
    const pdfOk = pdf.available();
    const before = new Set(pdfDirs());
    if (REPORTS_ON) {
      const slot = (pdf as unknown as { slot: () => Promise<void> }).slot.bind(pdf);
      (pdf as unknown as { slot: () => Promise<void> }).slot = async () => { const t = performance.now(); await slot(); waits.push(performance.now() - t); };
    }
    const report = async (u: Actor, out: ReportOutput): Promise<void> => {
      const t0 = performance.now();
      const start = await u.api.call('post', '/exports/master', out.body, { 'Idempotency-Key': `load-${out.name}-${Math.random().toString(36).slice(2)}` });
      if (start.status !== 202) { reportBad.push(`${out.name}: start -> ${start.status}`); return; }
      const id = start.body.id as string;
      for (;;) {
        if (performance.now() - t0 > REPORT_TIMEOUT_MS) { reportBad.push(`${out.name}: not done in ${REPORT_TIMEOUT_MS / 1000} s`); return; }
        await sleep(REPORT_POLL_MS);
        const list = await u.api.call('get', '/exports/master');
        if (list.status !== 200) { reportBad.push(`${out.name}: list -> ${list.status}`); return; }
        const e = (list.body.items as { id: string; status: string }[]).find((x) => x.id === id);
        if (e?.status === 'failed') { reportBad.push(`${out.name}: job failed`); return; }
        if (e?.status === 'done') break;
      }
      const dl = await u.api.call('get', `/exports/master/${id}/download`).buffer(true).parse((r, cb) => { const c: Buffer[] = []; r.on('data', (d: Buffer) => c.push(d)); r.on('end', () => cb(null, Buffer.concat(c))); });
      if (dl.status !== 200) { reportBad.push(`${out.name}: download -> ${dl.status}`); return; }
      (gen[out.name] ??= []).push(performance.now() - t0);
    };
    const started = performance.now();
    await Promise.all(users.map(async (u, i) => {
      await new Promise((ok) => setTimeout(ok, Math.random() * THINK_MS));
      for (let r = 0; r < ROUNDS; r++) {
        if (r > 0) await new Promise((ok) => setTimeout(ok, THINK_MS * (0.5 + Math.random())));
        if (REPORTS_ON && ((i + r) * 37) % 100 < REPORT_PCT) {
          // the report outputs in turn; a PDF output is skipped (not passed) when the host has no Chromium
          const pool = REPORTS.filter((o) => pdfOk || !o.pdf);
          await report(u, pool[(i + r) % pool.length]!);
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
    const md = [
      `Load test: ${USERS} users at the same time, ${SITES} sites, pool ${POOL}, ${ROUNDS} requests each, think time ${THINK_MS / 1000} s (${all.length} in all), ${wall.toFixed(1)} s wall time, ${(all.length / wall).toFixed(1)} requests/s, ${bad.length} failed.`,
      '',
      '| Request | Count | p50 ms | p95 ms | p99 ms | Max ms |',
      '|---|---|---|---|---|---|',
      ...rows,
      `| **All** | ${all.length} | ${Math.round(pct(all, 50))} | ${Math.round(pct(all, 95))} | ${Math.round(pct(all, 99))} | ${Math.round(all[all.length - 1]!)} |`,
      '',
    ].join('\n');
    if (REPORTS_ON) {
      const g = Object.entries(gen).map(([n, xs]) => { xs.sort((a, b) => a - b); return `| ${n} | ${xs.length} | ${Math.round(pct(xs, 50))} | ${Math.round(pct(xs, 95))} | ${Math.round(xs[xs.length - 1]!)} |`; });
      const w = [...waits].sort((a, b) => a - b);
      const leftover = pdfDirs().filter((n) => !before.has(n));
      const md2 = [md, `Reports: ${REPORT_PCT}% of rounds, ${reportBad.length} failed, PDF engine ${pdfOk ? 'present' : 'ABSENT (PDF rows skipped, not passed)'}, leftover pmis-pdf-* dirs: ${leftover.length}.`, '',
        '| Report output | Count | p50 ms | p95 ms | Max ms |', '|---|---|---|---|---|', ...g,
        pdfOk ? `| PDF queue wait (request to render start) | ${w.length} | ${w.length ? Math.round(pct(w, 50)) : 0} | ${w.length ? Math.round(pct(w, 95)) : 0} | ${w.length ? Math.round(w[w.length - 1]!) : 0} |` : '| PDF rows | skipped (no Chromium) | | | |', ''].join('\n');
      process.stdout.write(md2 + '\n');
      if (process.env.LOAD_OUT) writeFileSync(process.env.LOAD_OUT, md2);
      expect(reportBad.slice(0, 5)).toEqual([]);
      expect(leftover).toEqual([]);
      if (pdfOk && !SMOKE) {
        const pg = (gen['weekly pack (pdf)'] ?? []).sort((a, b) => a - b);
        if (pg.length) expect(pct(pg, 95)).toBeLessThan(PDF_P95_MS);
        if (w.length) expect(pct(w, 95)).toBeLessThan(PDF_WAIT_P95_MS);
      }
    } else {
      process.stdout.write(md + '\n');
      if (process.env.LOAD_OUT) writeFileSync(process.env.LOAD_OUT, md);
    }
    expect(bad.slice(0, 5)).toEqual([]);
    // the smoke variant has too few samples for a percentile; the read target is asserted on the full run only
    if (!SMOKE) expect(pct(all, 95)).toBeLessThan(2000);
  }, 900_000);
});
