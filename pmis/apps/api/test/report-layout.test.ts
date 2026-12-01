import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { reportHtml } from '../src/reports/report-html';
import { applyLayout } from '../src/reports/report-layout';
import { loggedIn, makeAdmin, startApp, superDb } from './helpers';

/** Contract 0.15.608: calculated columns and colour rules of a report run (R4). */
let app: NestExpressApplication;
let db: PgClient;
beforeAll(async () => { app = await startApp(); db = await superDb(); });
afterAll(async () => { await db.end(); });

const base = () => ({
  key: 'k', title_en: 'T', title_ar: 'ع', as_of: '2026-11-28T10:00:00.000Z', freshness: 'live', params: { region_id: null, from: null, to: null, company_id: null, group_by: 'state' },
  columns: [{ code: 'a', label_en: 'A', label_ar: 'أ', kind: 'text' }, { code: 'q', label_en: 'Q', label_ar: 'ك', kind: 'number' }, { code: 'd', label_en: 'D', label_ar: 'م', kind: 'number' }],
  rows: [{ a: 'x', q: 10, d: 5 }, { a: 'y', q: 0, d: 3 }, { a: 'z', q: 8, d: null }], truncated: false,
  groups: [{ key: 's', label: 's', count: 3, sums: { q: 18, d: 8 } }], totals: { count: 3, sums: { q: 18, d: 8 } }, chart: { type: 'bar', series: [] },
}) as never;

describe('report layout', () => {
  it('adds calculated columns to rows, groups and totals; a divide by zero or a missing number is empty; unknown operands are ignored', () => {
    const out = applyLayout(base(), [{ label_en: 'Done %', op: 'pct', a: 'd', b: 'q' }, { label_en: 'Bad', op: 'add', a: 'nope', b: 'q' }]);
    expect(out.columns.map((c) => c.code)).toEqual(['a', 'q', 'd', 'calc_1']);
    expect(out.rows.map((r) => r.calc_1)).toEqual([50, null, null]);
    expect(out.totals.sums.calc_1).toBe(44.44);
    expect(out.groups[0]!.sums.calc_1).toBe(44.44);
  });
  it('paints a cell by the first matching rule of its column and ignores a column the report lacks', () => {
    const out = applyLayout(base(), [], [{ column: 'q', op: 'gte', value: 10, colour: 'green' }, { column: 'q', op: 'gte', value: 5, colour: 'amber' }, { column: 'q', op: 'lt', value: 1, colour: 'red' }, { column: 'zz', op: 'gt', value: 0, colour: 'red' }]);
    expect(out.cell_colours).toEqual([{ row: 0, column: 'q', colour: 'green' }, { row: 1, column: 'q', colour: 'red' }, { row: 2, column: 'q', colour: 'amber' }]);
    expect(applyLayout(base())).toEqual(base());
  });
  it('the PDF html carries the cell colours', () => {
    const html = reportHtml(applyLayout(base(), [], [{ column: 'q', op: 'gte', value: 10, colour: 'green' }]));
    expect(html).toContain('background:#dff5e1');
  });
  it('the run route accepts calc and colours, and refuses a bad one', async () => {
    const api = await loggedIn(app, await makeAdmin(db));
    const ok = await api.call('post', '/reports/procurement_status/run', { calc: [{ label_en: 'X', op: 'add', a: 'q', b: 'q' }], colours: [{ column: 'state', op: 'eq', value: 1, colour: 'red' }] });
    expect(ok.status).toBe(200);
    expect((await api.call('post', '/reports/procurement_status/run', { calc: [{ label_en: 'X', op: 'pow', a: 'q', b: 'q' }] })).status).toBe(422);
    expect((await api.call('post', '/reports/procurement_status/run', { colours: Array.from({ length: 11 }, () => ({ column: 'state', op: 'eq', value: 1, colour: 'red' })) })).status).toBe(422);
  });
});
