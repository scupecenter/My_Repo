import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loggedIn, makeAdmin, startApp, superDb } from './helpers';
import {
  ADVANCED_DEFAULTS, applyCalculatedFields, applyLayout, calculatedFieldProblem, diffRuns,
  layoutDescriptor, packProblem, performanceFlags, type RunLike,
} from '../src/reports/report-advanced.rules';

/** Contract 0.15.11710: visual calculated fields, layout consistency, comparison, packs, performance. */
const run = (rows: Record<string, unknown>[]): RunLike => ({
  key: 'x', as_of: '2026-12-13T00:00:00.000Z', truncated: false,
  params: { group_by: 'state' },
  columns: [
    { code: 'site_code', label_en: 'Site', label_ar: 'الموقع', kind: 'text' },
    { code: 'state', label_en: 'State', label_ar: 'الحالة', kind: 'text' },
    { code: 'done', label_en: 'Done', label_ar: 'منجز', kind: 'number' },
    { code: 'total', label_en: 'Total', label_ar: 'المجموع', kind: 'number' },
  ],
  rows,
  groups: [{ key: 'open', label: 'open', count: rows.length, sums: { done: 3, total: 4 } }],
  totals: { count: rows.length, sums: { done: 3, total: 4 } },
  chart: { type: 'bar', series: [{ label: 'open', value: rows.length }] },
});

describe('report advanced rules (11710)', () => {
  it('evaluates a visual-builder field and refuses non-numeric or duplicate fields', () => {
    const fields = [{
      code: 'calc_pct', label_en: 'Done %', label_ar: 'نسبة الإنجاز', op: 'pct' as const,
      left: { kind: 'column' as const, code: 'done' }, right: { kind: 'column' as const, code: 'total' }, decimals: 1,
    }];
    const out = applyCalculatedFields(run([{ site_code: 'A', state: 'open', done: 3, total: 4 }, { site_code: 'B', state: 'open', done: 1, total: 0 }]), fields);
    expect(out.rows.map((r) => r.calc_pct)).toEqual([75, null]);
    expect(out.columns.at(-1)).toMatchObject({ code: 'calc_pct', kind: 'number' });
    expect(out.totals.sums.calc_pct).toBe(75);
    expect(calculatedFieldProblem(fields, run([]).columns, 20)).toBeNull();
    expect(calculatedFieldProblem([{ ...fields[0]!, left: { kind: 'column', code: 'state' } }], run([]).columns, 20)).toContain('not a numeric');
    expect(calculatedFieldProblem([fields[0]!, fields[0]!], run([]).columns, 20)).toContain('Duplicate');
  });

  it('one layout descriptor for screen, print, export and schedule', () => {
    const layout = { view: 'grouped' as const, orientation: 'portrait' as const, paper: 'A4' as const, show_totals: true, show_as_of: true, repeat_header: true,
      columns: [{ code: 'total', visible: true }, { code: 'site_code', visible: true }, { code: 'state', visible: false }] };
    const out = applyLayout(run([]), layout);
    expect(out.columns.map((c) => c.code)).toEqual(['total', 'site_code', 'done']);
    expect(new Set(Object.values(out.consistency)).size).toBe(1);
    expect(out.layout.hash).toBe(layoutDescriptor(layout, run([]).columns).hash);
    expect(layoutDescriptor({ ...layout, orientation: 'landscape' }, run([]).columns).hash).not.toBe(out.layout.hash);
  });

  it('diffs two runs by key with totals and group deltas', () => {
    const before = run([{ site_code: 'A', state: 'open', done: 1, total: 2 }, { site_code: 'B', state: 'open', done: 2, total: 2 }]);
    const after = run([{ site_code: 'A', state: 'open', done: 2, total: 2 }, { site_code: 'C', state: 'open', done: 1, total: 1 }]);
    after.totals = { count: 2, sums: { done: 3, total: 3 } };
    const d = diffRuns(before, after);
    expect(d.added.map((r) => r.site_code)).toEqual(['C']);
    expect(d.removed.map((r) => r.site_code)).toEqual(['B']);
    expect(d.changed).toEqual([{ key: 'A', changes: [{ column: 'done', before: 1, after: 2 }] }]);
    expect(d.totals_delta).toEqual({ count: 0, sums: { done: 0, total: -1 } });
  });

  it('validates packs and flags slow, failing and unused reports', () => {
    expect(packProblem([{ key: 'a', title_en: 'A', title_ar: 'أ', report_key: 'x', required: true }], 20)).toBeNull();
    expect(packProblem([{ key: 'a', title_en: 'A', title_ar: 'أ', report_key: null, required: false }], 20)).toContain('needs a report');
    expect(performanceFlags({ runs: 5, p95_ms: 9000, failures: 1, last_run_at: '2020-01-01T00:00:00Z' }, ADVANCED_DEFAULTS))
      .toEqual(['slow', 'failing', 'unused']);
    expect(ADVANCED_DEFAULTS.calculated_enabled).toBe(false);
    expect(ADVANCED_DEFAULTS.packs_enabled).toBe(false);
  });
});

let app: NestExpressApplication;
let db: PgClient;
beforeAll(async () => { app = await startApp(); db = await superDb(); });
afterAll(async () => { await db.end(); await app.close(); });

describe('report advanced API (11710)', () => {
  it('settings are full, gated, and a run carries the layout descriptor', async () => {
    const api = await loggedIn(app, await makeAdmin(db));
    const s = await api.call('get', '/reports/advanced/settings');
    expect(s.status).toBe(200);
    expect(s.body).toMatchObject({ calculated_enabled: false, packs_enabled: false, compare_enabled: true });
    const r = await api.call('post', '/reports/ready/procurement_status/run', { layout: { view: 'table', orientation: 'portrait' } });
    expect(r.status).toBe(200);
    expect(r.body.layout.orientation).toBe('portrait');
    expect(new Set(Object.values(r.body.consistency)).size).toBe(1);
    // Calculated fields stay off until an admin enables them.
    const calc = [{ code: 'calc_x', label_en: 'X', label_ar: 'س', op: 'add', left: { kind: 'const', value: 1 }, right: { kind: 'const', value: 2 } }];
    expect((await api.call('post', '/reports/ready/procurement_status/run', { calculated_fields: calc })).status).toBe(422);
    const { version, can_edit: _can, updated_at: _at, ...cfg } = s.body;
    void _can; void _at;
    const put = await api.call('put', '/reports/advanced/settings', { ...cfg, calculated_enabled: true, packs_enabled: true, reason: 'enable advanced reports' });
    expect(put.status).toBe(200);
    expect(put.body.calculated_enabled).toBe(true);
    const r2 = await api.call('post', '/reports/ready/procurement_status/run', { calculated_fields: calc });
    expect(r2.status).toBe(200);
    expect(r2.body.columns.map((c: { code: string }) => c.code)).toContain('calc_x');
    if (r2.body.rows.length) expect(r2.body.rows[0].calc_x).toBe(3);
  });

  it('compares, saves and runs a pack, and reports performance', async () => {
    const api = await loggedIn(app, await makeAdmin(db));
    const s0 = await api.call('get', '/reports/advanced/settings');
    if (!s0.body.packs_enabled) {
      const { version: _v, can_edit: _c, updated_at: _a, ...cfg0 } = s0.body;
      void _v; void _c; void _a;
      expect((await api.call('put', '/reports/advanced/settings', { ...cfg0, packs_enabled: true, reason: 'enable packs for test' })).status).toBe(200);
    }
    const cmp = await api.call('post', '/reports/ready/procurement_status/compare', { left: {}, right: {} });
    expect(cmp.status).toBe(200);
    expect(cmp.body.totals_delta.count).toBe(0);
    expect(cmp.body.added).toEqual([]);
    const pack = await api.call('put', '/reports/packs', {
      name: 'Board pack custom', name_ar: 'حزمة مخصصة',
      sections: [
        { key: 'summary', title_en: 'Summary', title_ar: 'الملخص', report_key: null, narrative: 'Decisions asked', required: true },
        { key: 'proc', title_en: 'Procurement', title_ar: 'المشتريات', report_key: 'procurement_status', required: true, params: { layout: { view: 'grouped', orientation: 'landscape' } } },
      ],
    });
    expect(pack.status).toBe(200);
    const ran = await api.call('post', `/reports/packs/${pack.body.id}/run`, {});
    expect(ran.status).toBe(200);
    expect(ran.body.complete).toBe(true);
    expect(ran.body.sections[1].run.layout.hash).toBe(ran.body.schedule_payload.sections[1].layout_hash);
    expect((await api.call('delete', `/reports/packs/${pack.body.id}`)).status).toBe(204);
    const perf = await api.call('get', '/reports/performance?days=30');
    expect(perf.status).toBe(200);
    expect(perf.body.items.map((i: { report_key: string }) => i.report_key)).toContain('procurement_status');
  });
});
