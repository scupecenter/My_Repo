import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { reportHtml } from '../src/reports/report-html';
import { dashboardPdfHtml } from '../src/dashboard/dashboard.service';
import { escapeHtml, PdfService } from '../src/pdf/pdf.service';
import { loggedIn, makeAdmin, startApp, superDb } from './helpers';

/** Contract 0.15.599: the PDF engine (Chromium on the server) and the report PDF route. */
let app: NestExpressApplication;
let db: PgClient;
const engine = new PdfService().available();

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
afterAll(async () => {
  await db.end();
});

describe('report html', () => {
  it('escapes cell text and carries the as-of stamp, the totals and both languages', () => {
    const html = reportHtml({
      key: 'k', title_en: 'T <b>', title_ar: 'ع', as_of: '2026-11-28T10:00:00.000Z', freshness: 'live', params: { region_id: null, from: null, to: null, company_id: null, group_by: 'state' },
      columns: [{ code: 'a', label_en: 'A', label_ar: 'أ', kind: 'text' }], rows: [{ a: '<script>x</script>' }], truncated: false,
      groups: [{ key: 's', label: 's', count: 1, sums: {} }], totals: { count: 1, sums: {} }, chart: { type: 'bar', series: [] },
      brand: { logo: false, header_en: '', header_ar: '' },
    } as never);
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;');
    expect(html).toContain('2026-11-28T10:00:00.000Z');
    expect(html).toContain('Total / المجموع');
    expect(escapeHtml(`"'&`)).toBe('&quot;&#39;&amp;');
  });
});

describe('report pdf route', () => {
  it('answers a PDF when the engine is installed, otherwise 503; an unknown report is 404', async () => {
    const api = await loggedIn(app, await makeAdmin(db));
    const r = await api.call('post', '/reports/ready/procurement_status/pdf', {});
    expect(r.status).toBe(engine ? 200 : 503);
    expect((await api.call('post', '/reports/ready/nope/pdf', {})).status).toBe(404);
  });
  it('the engine renders a real A4 PDF from html', async () => {
    if (!engine) return;
    const buf = await new PdfService().renderHtml('<h1>Test</h1>', { title: 'T' });
    expect(buf.subarray(0, 4).toString()).toBe('%PDF');
    expect(buf.length).toBeGreaterThan(1000);
  });
});

describe('dashboard pdf export html', () => {
  it('renders the export rows as an escaped table with the reference date', () => {
    const html = dashboardPdfHtml([['section', 'item', 'metric', 'value'], ['sites', '<script>x</script>', 'count', 18]], '2026-12-12');
    expect(html).toContain('2026-12-12');
    expect(html).toContain('<td>18</td>');
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;');
  });
});
