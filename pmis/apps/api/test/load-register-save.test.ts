import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { PROC, createRec, patch, post, team, type Team } from './reg-helpers';

/**
 * Trigger load, real-server run (FINAL-T2, the step that follows the measure and cap of docs/ops/trigger-load.md).
 * Many people save register records at the same time: each virtual user creates a record, changes its data, and submits it (a state change), and the
 * run reads the time of every trigger of one more save with EXPLAIN (ANALYZE) once the table is loaded. Pass: no failed save, p95 of a save under 2 s,
 * and the trigger time of one save under docs/ops/trigger-budget.json max_save_trigger_ms.
 *
 * Off by default: `LOAD_TEST=1 npm run test:load:saves`. Knobs: LOAD_USERS (100), LOAD_ROUNDS (records per user, 5), LOAD_THINK_MS (2000, 0 = back to back),
 * LOAD_TEAMS (7, one team per region; the users share them), LOAD_OUT (file for the Markdown table).
 * Same limits as docs/ops/load-test.md: users and app share one process here, so this is a floor; run it again against the production-like host
 * (docs/ops/trigger-load.md, "Real-server run") with a restored copy of the data, never against live data.
 */
const ON = process.env.LOAD_TEST === '1';
const USERS = Number(process.env.LOAD_USERS ?? 100);
const ROUNDS = Number(process.env.LOAD_ROUNDS ?? 5);
const THINK_MS = Number(process.env.LOAD_THINK_MS ?? 2000);
const TEAMS = Number(process.env.LOAD_TEAMS ?? 7);
const ROOT = join(__dirname, '../../..');
const maxMs = JSON.parse(readFileSync(join(ROOT, 'docs/ops/trigger-budget.json'), 'utf8')).register_records.max_save_trigger_ms as number;

let app: NestExpressApplication;
let db: PgClient;
const teams: Team[] = [];
const pct = (xs: number[], p: number): number => xs[Math.min(xs.length - 1, Math.floor((p / 100) * xs.length))]!;

describe.skipIf(!ON)('load test: concurrent register saves', () => {
  beforeAll(async () => {
    app = await startApp();
    db = await superDb();
    for (let i = 0; i < TEAMS; i++) teams.push(await team(app, db, 'procurement', 'procurement', 1 + (i % 7)));
  }, 600_000);
  afterAll(async () => {
    await db?.end();
    await app?.close();
  });

  it('create, change and submit from many users at the same time: p95 under 2 s, no failed save, triggers under the cap', async () => {
    const lat: Record<string, number[]> = { create: [], change: [], submit: [] };
    const bad: string[] = [];
    const timed = async <T extends { status: number }>(kind: string, ok: number, fn: () => PromiseLike<T>): Promise<T> => {
      const t0 = performance.now();
      const res = await fn();
      lat[kind]!.push(performance.now() - t0);
      if (res.status !== ok) bad.push(`${kind} -> ${res.status}`);
      return res;
    };
    const started = performance.now();
    await Promise.all(Array.from({ length: USERS }, async (_, i) => {
      const t = teams[i % teams.length]!;
      await new Promise((ok) => setTimeout(ok, Math.random() * THINK_MS));
      for (let r = 0; r < ROUNDS; r++) {
        if (r > 0) await new Promise((ok) => setTimeout(ok, THINK_MS * (0.5 + Math.random())));
        const c = await timed('create', 201, () => t.entry.api.call('post', `/registers/${t.key}/records`, { site_id: t.site.id, data: { ...PROC, pr_no: `PR-LD-${i}-${r}` }, record_type: 'pr' }));
        if (c.status !== 201) continue;
        const body = c.body as { id: string; version: number };
        const u = await timed('change', 200, () => patch(t.entry.api, t.key, body.id, body.version, { data: { ...PROC, pr_no: `PR-LD-${i}-${r}`, pr_date: '2026-01-06' } }));
        if (u.status !== 200) continue;
        await timed('submit', 200, () => post(t.entry.api, t.key, body.id, 'submit', (u.body as { version: number }).version));
      }
    }));
    const wall = (performance.now() - started) / 1000;
    const all = Object.values(lat).flat().sort((a, b) => a - b);

    // the trigger time of one more save on the loaded table
    const rec = await createRec(teams[0]!, { ...PROC, pr_no: 'PR-LD-PROBE' }, { record_type: 'pr' });
    await db.query('BEGIN');
    let trg = { n: 0, ms: 0, slowest: '' };
    try {
      const r = await db.query(`EXPLAIN (ANALYZE, FORMAT JSON) UPDATE register_records SET data = data || '{"order_status":"Closed"}'::jsonb WHERE id = $1`, [rec.id]);
      const ts = ((r.rows[0]['QUERY PLAN'] as { Triggers?: { 'Trigger Name': string; Time: number }[] }[])[0]!.Triggers ?? []);
      trg = { n: ts.length, ms: ts.reduce((a, x) => a + x.Time, 0), slowest: [...ts].sort((a, b) => b.Time - a.Time).slice(0, 5).map((x) => `${x['Trigger Name']} ${x.Time.toFixed(1)}`).join(', ') };
    } finally {
      await db.query('ROLLBACK');
    }
    const inv = (await import(pathToFileURL(join(ROOT, 'scripts/trigger-inventory.mjs')).href)).summary('register_records') as { data_save: number };

    const rows = Object.entries(lat).map(([k, xs]) => {
      xs.sort((a, b) => a - b);
      return `| ${k} | ${xs.length} | ${Math.round(pct(xs, 50))} | ${Math.round(pct(xs, 95))} | ${Math.round(pct(xs, 99))} | ${Math.round(xs[xs.length - 1] ?? 0)} |`;
    });
    const md = [
      `Register save load: ${USERS} users, ${TEAMS} teams, ${ROUNDS} records each (create, change, submit), think time ${THINK_MS / 1000} s, ${all.length} saves, ${wall.toFixed(1)} s wall time, ${bad.length} failed.`,
      '',
      '| Save | Count | p50 ms | p95 ms | p99 ms | Max ms |',
      '|---|---|---|---|---|---|',
      ...rows,
      `| **All** | ${all.length} | ${Math.round(pct(all, 50))} | ${Math.round(pct(all, 95))} | ${Math.round(pct(all, 99))} | ${Math.round(all[all.length - 1] ?? 0)} |`,
      '',
      `One more data save on the loaded table: ${trg.n} triggers fired (${inv.data_save} by the migration replay), ${trg.ms.toFixed(1)} ms in triggers (cap ${maxMs} ms). Slowest: ${trg.slowest}.`,
      '',
    ].join('\n');
    console.log(md);
    if (process.env.LOAD_OUT) writeFileSync(process.env.LOAD_OUT, md);
    expect(bad.slice(0, 5)).toEqual([]);
    expect(pct(all, 95)).toBeLessThan(2000);
    expect(trg.ms).toBeLessThan(maxMs);
  }, 1_800_000);
});
