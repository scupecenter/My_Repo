import type { NestExpressApplication } from '@nestjs/platform-express';
import { Client as PgClient } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { type Actor, plainAdmin } from './wf-helpers';
import {
  BUILT_IN_TEMPLATES,
  applyTemplate,
  renderPrintPreview,
} from '../src/reports/report-layout-templates';

/**
 * Migration 10322 (C1-15): layout templates and print preview. The pure
 * template/preview logic is covered without a database; the HTTP surface
 * runs against the test database (advisory lock 770322 serialises this file
 * against the other report suites).
 */
describe('applyTemplate', () => {
  it('applies a template and honours column order and hiding', () => {
    const r = applyTemplate(BUILT_IN_TEMPLATES[0], ['a', 'b', 'c'], { column_order: ['c', 'a'], hidden_columns: ['b'] });
    expect(r.kind).toBe('narrow_table');
    expect(r.columns).toEqual(['c', 'a']);
    expect(r.show_totals).toBe(true);
    const cards = applyTemplate(BUILT_IN_TEMPLATES[1], ['name', 'status', 'x']);
    expect(cards.card_fields).toEqual(['name', 'status']);
  });
  it('escapes every preview value, so a stored-XSS payload renders inert (Strix 2026-12-18)', () => {
    const preview = renderPrintPreview(BUILT_IN_TEMPLATES[0], {
      title: '<img src=x onerror=alert(1)>', header: "';alert(2);//", footer: '<script>alert(3)</script>',
      logo_text: 'x" onerror="alert(4)', columns: ['<b>site</b>'],
      rows: [{ '<b>site</b>': '<svg onload=alert(5)>' }], totals: { '<b>site</b>': 7 },
    }, 10);
    expect(preview.html).not.toContain('<img src=x');
    expect(preview.html).not.toContain('<script>alert(3)');
    expect(preview.html).not.toContain('<svg onload');
    expect(preview.html).toContain('&lt;img src=x onerror=alert(1)&gt;');
  });
  it('knows the three built-ins', () => {
    expect(BUILT_IN_TEMPLATES.map((t) => t.key)).toEqual(['narrow_table', 'cards', 'chart']);
    expect(BUILT_IN_TEMPLATES.find((t) => t.is_default)?.key).toBe('narrow_table');
  });
});

describe('renderPrintPreview', () => {
  const input = {
    title: 'Monthly progress', header: 'As of 2026-12-01', footer: 'Confidential',
    columns: ['site', 'progress'], rows: [{ site: 'A', progress: 80 }, { site: 'B', progress: 40 }],
    totals: { progress: 120 },
  };
  it('renders A4 HTML with header, totals and page numbers', () => {
    const p = renderPrintPreview(BUILT_IN_TEMPLATES[0], input, 500);
    expect(p.warnings).toEqual([]);
    expect(p.pages_estimate).toBe(1);
    expect(p.html).toContain('data-page-size="A4"');
    expect(p.html).toContain('Monthly progress');
    expect(p.html).toContain('Page 1 of 1');
    expect(p.html).toContain('120');
  });
  it('warns when the table is too wide for A4 and when rows exceed the limit', () => {
    const wide = renderPrintPreview(BUILT_IN_TEMPLATES[0], { ...input, columns: ['a', 'b', 'c', 'd', 'e', 'f', 'g'] }, 500);
    expect(wide.warnings).toHaveLength(1);
    expect(wide.warnings[0]).toMatch(/7 columns but A4 portrait fits 6/);
    const many = renderPrintPreview(BUILT_IN_TEMPLATES[0], { ...input, rows: Array.from({ length: 12 }, (_, i) => ({ site: `S${i}`, progress: i })) }, 10);
    expect(many.warnings).toHaveLength(1);
    expect(many.warnings[0]).toMatch(/first 10 of 12 rows/);
    expect(many.rows).toBe(10);
  });
  it('renders cards instead of a table for the cards template', () => {
    const p = renderPrintPreview(BUILT_IN_TEMPLATES[1], input, 500);
    expect(p.html).toContain('class="card"');
    expect(p.html).not.toContain('<table>');
  });
});

let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
});
beforeEach(async () => {
  await db.query('SELECT pg_advisory_lock(770322)');
});
afterEach(async () => {
  await db.query('SELECT pg_advisory_unlock(770322)');
});
afterAll(async () => {
  await db.end();
  await app.close();
});

const PATH = '/reports/layouts';

describe('report layout routes (10322)', () => {
  it('reads the settings defaults and lists the built-in templates', async () => {
    const cfg = await admin.api.call('get', `${PATH}/settings`);
    expect(cfg.status).toBe(200);
    expect(cfg.body.default_template).toBe('narrow_table');
    expect(cfg.body.print_rows_limit).toBe(500);
    const list = await admin.api.call('get', `${PATH}/templates`);
    expect(list.status).toBe(200);
    expect(list.body.templates.map((t: { key: string }) => t.key)).toEqual(['narrow_table', 'cards', 'chart']);
  });

  it('applies a template to a report and reads the choice back', async () => {
    const apply = await admin.api.call('post', `${PATH}/c1-15-test-report/apply`, {
      body: { template_key: 'cards', reason: 'C1-15 test: cards layout.' },
    });
    expect(apply.status).toBe(200);
    expect(apply.body.template_key).toBe('cards');
    expect(apply.body.template.kind).toBe('cards');
    const got = await admin.api.call('get', `${PATH}/c1-15-test-report`);
    expect(got.body.template_key).toBe('cards');
    const preview = await admin.api.call('post', `${PATH}/print-preview`, {
      body: {
        template_key: 'cards', title: 'Test', columns: ['site', 'status'],
        rows: [{ site: 'A', status: 'open' }],
      },
    });
    expect(preview.status).toBe(200);
    expect(preview.body.html).toContain('class="card"');
    expect(preview.body.pages_estimate).toBe(1);
  });

  it('saves a personal template and archives it (never deletes)', async () => {
    const save = await admin.api.call('post', `${PATH}/templates/c1_15_custom`, {
      body: {
        name_en: 'Custom', name_ar: 'مخصص', kind: 'narrow_table',
        definition: { density: 'compact', show_totals: false, print: { page_size: 'A4', orientation: 'portrait', simplified: true } },
        scope: 'personal', reason: 'C1-15 test: custom template.',
      },
    });
    expect(save.status).toBe(200);
    expect(save.body.version).toBe(1);
    const arch = await admin.api.call('post', `${PATH}/templates/c1_15_custom/archive`, { body: { reason: 'C1-15 test cleanup.' } });
    expect(arch.status).toBe(200);
    expect(arch.body.archived).toBe(true);
    const list = await admin.api.call('get', `${PATH}/templates`);
    expect(list.body.templates.map((t: { key: string }) => t.key)).not.toContain('c1_15_custom');
  });
});
