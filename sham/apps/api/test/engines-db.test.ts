import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { G } from './reg-helpers';
import { actor, plainAdmin } from './wf-helpers';

/**
 * Engine package H (migrations 9930-9934) against a real database: a corpus is registered,
 * an entry indexed and found through Arabic-normalised full-text search inside its region and
 * not outside it; a score profile evaluates with banding and history; a contract schema
 * generates its artefacts and validates; labels resolve with fallback; an attachment registers
 * under its profile, downloads with audit and changes status only along the machine.
 * Region 19 (this suite's own; the seed covers 1 to 7).
 */
const REGION = 19;
let app: NestExpressApplication;
let db: PgClient;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  await db.query(`INSERT INTO regions (id, code, name_en) VALUES (19, 'TEST19', 'Test 19') ON CONFLICT (id) DO NOTHING`);
  // Engines are off by default: this suite turns the five switches on and removes them after.
  await db.query(`INSERT INTO settings (key, value, updated_at) VALUES
    ('search_engine.enabled', 'true'::jsonb, now()), ('scoring_engine.enabled', 'true'::jsonb, now()),
    ('contract_engine.enabled', 'true'::jsonb, now()), ('label_engine.enabled', 'true'::jsonb, now()),
    ('attachment_engine.enabled', 'true'::jsonb, now())
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`);
});

afterAll(async () => {
  await db.query(`DELETE FROM settings WHERE key IN ('search_engine.enabled', 'scoring_engine.enabled', 'contract_engine.enabled', 'label_engine.enabled', 'attachment_engine.enabled')`);
  await db.query(`DELETE FROM attachment_downloads WHERE attachment_id IN (SELECT id FROM attachments WHERE owner_id LIKE 'engh-%')`);
  await db.query(`DELETE FROM attachments WHERE owner_id LIKE 'engh-%'`);
  await db.query(`DELETE FROM score_history WHERE subject_id LIKE 'engh-%'`);
  await db.query(`DELETE FROM search_index_entries WHERE entity_id LIKE 'engh-%'`);
  await db.query(`DELETE FROM label_catalogue WHERE key LIKE 'engh.%'`);
  await db.query(`DELETE FROM contract_schema_versions WHERE key LIKE 'engh.%'`);
  await db.query(`DELETE FROM contract_schemas WHERE key LIKE 'engh.%'`);
  await db.query(`DELETE FROM user_role_assignments WHERE id IN (SELECT assignment_id FROM user_role_assignment_regions WHERE region_id = 19)`);
  await db.query(`DELETE FROM region_aliases WHERE region_id = 19`);
  await db.query(`DELETE FROM regions WHERE id = 19`);
  await db.end();
  await app.close();
});

describe('engine package H', () => {
  it('searches, scores, validates, resolves labels and attaches through the one door', async () => {
    const admin = await plainAdmin(app, db);
    const reader = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [REGION], modules: null });
    const outsider = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [1], modules: null });

    const status = await admin.api.call('get', '/engines/status');
    expect(status.status).toBe(200);
    expect(status.body.search.corpora).toBeGreaterThanOrEqual(12);

    // search: index one entry in region 19, find it normalised, never from another region
    const upsert = await admin.api.call('post', '/engines/search/index', {
      corpus_key: 'global.sites',
      entity_id: 'engh-site-1',
      title: 'موقع الإدارة الرئيسي',
      subtitle: 'Main administration site',
      href: '/sites/engh-site-1',
      region_id: REGION,
      body: 'telecom tower delivery',
    });
    expect(upsert.status).toBe(200);
    const found = await reader.api.call('get', '/engines/search?q=' + encodeURIComponent('الاداره'));
    expect(found.status).toBe(200);
    const titles = (found.body.groups as { items: { title: string }[] }[]).flatMap((g) => g.items.map((i) => i.title));
    expect(titles).toContain('موقع الإدارة الرئيسي');
    const hidden = await outsider.api.call('get', '/engines/search?q=' + encodeURIComponent('الاداره'));
    const hiddenTitles = (hidden.body.groups as { items: { title: string }[] }[]).flatMap((g) =>
      g.items.map((i) => i.title),
    );
    expect(hiddenTitles).not.toContain('موقع الإدارة الرئيسي');
    expect(
      (await reader.api.call('post', '/engines/search/corpora', {
        key: 'engh.x',
        label_en: 'X',
        label_ar: 'س',
        module: 'sites',
        scope_kind: 'list',
        reason: 'engh test corpus',
      })).status,
    ).toBe(403);

    // scoring: seeded company profile, mapped factors, band and history
    const evaluated = await admin.api.call('post', '/engines/scoring/evaluate', {
      profile_key: 'company',
      subject_type: 'company',
      subject_id: 'engh-company-1',
      region_id: REGION,
      inputs: [
        { code: 'schedule', value: 10, sample: 20 },
        { code: 'quality', value: 5, sample: 20 },
        { code: 'snags', value: 20, sample: 20 },
        { code: 'responsiveness', value: 90, sample: 20 },
      ],
    });
    expect(evaluated.status).toBe(200);
    expect(Number(evaluated.body.total)).toBeGreaterThan(70);
    expect(evaluated.body.rag).toBe('green');
    const history = await admin.api.call('get', '/engines/scoring/history?subject_id=engh-company-1');
    expect(history.body.items.length).toBeGreaterThanOrEqual(1);

    // contract: declare once, artefacts generated, runtime validation identical
    const saved = await admin.api.call('post', '/engines/contracts/schemas', {
      key: 'engh.sample',
      title: 'Sample',
      definition: {
        fields: [
          { name: 'rag', type: 'string', required: true, enum: ['green', 'amber', 'red', 'grey'] },
          { name: 'score', type: 'number', min: 0, max: 100 },
        ],
      },
      reason: 'engh test schema',
    });
    expect(saved.status).toBe(200);
    expect(saved.body.db_check_sql).toContain("rag IN ('green', 'amber', 'red', 'grey')");
    expect(saved.body.openapi_fragment).toContain('enum: [green, amber, red, grey]');
    const ok = await admin.api.call('post', '/engines/contracts/validate', {
      key: 'engh.sample',
      payload: { rag: 'green', score: 42 },
    });
    expect(ok.body.valid).toBe(true);
    const bad = await admin.api.call('post', '/engines/contracts/validate', {
      key: 'engh.sample',
      payload: { rag: 'blue', extra: 1 },
    });
    expect(bad.body.valid).toBe(false);

    // labels: upsert, resolve Arabic, missing key falls back to itself
    const label = await admin.api.call('post', '/engines/labels', {
      key: 'engh.hello',
      namespace: 'engh',
      en: 'Hello',
      ar: 'مرحبا',
      reason: 'engh test label',
    });
    expect(label.status).toBe(200);
    const resolved = await reader.api.call('get', '/engines/labels/resolve?key=engh.hello&locale=ar');
    expect(resolved.body.text).toBe('مرحبا');
    const missing = await reader.api.call('get', '/engines/labels/resolve?key=engh.absent&locale=ar');
    expect(missing.body).toMatchObject({ text: 'engh.absent', found: false });

    // attachments: profile validation, register, download audit, status machine
    const rejected = await admin.api.call('post', '/engines/attachments', {
      profile_key: 'qc_evidence',
      owner_type: 'snag',
      owner_id: 'engh-snag-1',
      region_id: REGION,
      storage_key: 'engh/bad.exe',
      original_name: 'bad.exe',
      mime_type: 'image/jpeg',
      size_bytes: 10,
    });
    expect(rejected.status).toBe(422);
    const attached = await admin.api.call('post', '/engines/attachments', {
      profile_key: 'qc_evidence',
      owner_type: 'snag',
      owner_id: 'engh-snag-1',
      region_id: REGION,
      storage_key: 'engh/evidence-1.jpg',
      original_name: 'evidence-1.jpg',
      mime_type: 'image/jpeg',
      size_bytes: 1024,
    });
    expect(attached.status).toBe(200);
    expect(attached.body.status).toBe('ready');
    const downloaded = await admin.api.call('post', `/engines/attachments/${attached.body.id}/download-audit`, {
      purpose: 'engh test download',
    });
    expect(downloaded.status).toBe(200);
    expect(downloaded.body.download_count).toBe(1);
    const held = await admin.api.call('post', `/engines/attachments/${attached.body.id}/status`, {
      status: 'legal_hold',
      reason: 'engh test hold',
    });
    expect(held.status).toBe(200);
    expect(held.body.status).toBe('legal_hold');
  });
});
