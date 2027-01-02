import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  attachmentRegisterSchema,
  contractSchemaSaveSchema,
  corpusRegisterSchema,
  labelUpsertSchema,
  scoreEvaluateSchema,
} from '../src/engines/engines.schema';

/**
 * Engine package H (migrations 9930-9934 and 9938): static contract checks. The five migrations and
 * their db/sql mirrors are byte-identical, every engine registers its settings group, the
 * shared package carries the same enum values as the database checks, and the request schemas
 * reject what the database doors reject.
 */
const root = join(__dirname, '..', '..', '..');
const migs = [
  '9930_search_engine',
  '9931_scoring_engine',
  '9932_contract_engine',
  '9933_label_engine',
  '9934_attachment_engine',
  '9938_engine_settings_registry',
];

describe('engine package H contracts', () => {
  it('keeps every migration mirror byte-identical', () => {
    for (const m of migs) {
      const a = readFileSync(join(root, 'apps/api/prisma/migrations', m, 'migration.sql'), 'utf8');
      const b = readFileSync(join(root, 'db/sql', `${m}.sql`), 'utf8');
      expect(a).toBe(b);
      expect(a.endsWith('\n')).toBe(true);
      expect(a).not.toContain('DROP TABLE');
      expect(a).not.toContain('TRUNCATE TABLE');
    }
  });

  it('registers one settings group per engine in the System Values catalogue', () => {
    const all = migs.map((m) => readFileSync(join(root, 'db/sql', `${m}.sql`), 'utf8')).join('\n');
    for (const group of ['search_engine', 'scoring_engine', 'contract_engine', 'label_engine', 'attachment_engine']) {
      expect(all).toContain(`"group": "${group}"`);
      expect(all).toContain(`'${group}.enabled'`);
    }
  });


  it('registers every engine settings key in the central registry (9938)', () => {
    const sql = readFileSync(join(root, 'db/sql/9938_engine_settings_registry.sql'), 'utf8');
    expect(sql).toContain('INSERT INTO public.settings_registry');
    expect(sql).toContain('ON CONFLICT (key) DO NOTHING');
    for (const key of [
      'search_engine.enabled', 'search_engine.fuzzy_enabled', 'search_engine.max_results',
      'search_engine.min_query_length', 'scoring_engine.enabled', 'scoring_engine.min_coverage_pct',
      'scoring_engine.history_retention_days', 'contract_engine.enabled',
      'contract_engine.strict_unknown_fields', 'label_engine.enabled', 'label_engine.require_arabic',
      'attachment_engine.enabled', 'attachment_engine.quarantine_until_scan',
      'attachment_engine.default_retention_days', 'label_engine.drafts',
      'scoring_engine.schema_generation', 'search.unified_completion',
      'platform.integration_test_matrix',
    ]) {
      expect(sql).toContain(`('${key}',`);
    }
    // The fourteen catalogue keys keep their System Values owner door; the object
    // keys edit through the one registry write door.
    expect(sql.split("'admin_save_system_values'").length - 1).toBe(14);
    expect(sql.split("'admin_save_setting'").length - 1).toBe(4);
    // Every engine master switch is off by default.
    for (const group of ['search_engine', 'scoring_engine', 'contract_engine', 'label_engine', 'attachment_engine']) {
      expect(sql).toContain(`('${group}.enabled', '${group}', 'bool', 'false'::jsonb`);
    }
  });

  it('seeds the handoff corpora and profiles other packages populate', () => {
    const search = readFileSync(join(root, 'db/sql/9930_search_engine.sql'), 'utf8');
    for (const key of ['global.sites', 'list.documents', 'chat.messages', 'settings.keys', 'mobile.global']) {
      expect(search).toContain(`'${key}'`);
    }
    const attachments = readFileSync(join(root, 'db/sql/9934_attachment_engine.sql'), 'utf8');
    for (const key of ['documents', 'media', 'qc_evidence', 'message', 'signature', 'mobile_capture']) {
      expect(attachments).toContain(`('${key}'`);
    }
  });

  it('keeps shared-package enums identical to the database checks', () => {
    const pkg = readFileSync(join(root, 'packages/contracts/src/index.ts'), 'utf8');
    expect(pkg).toContain("'green', 'amber', 'red', 'grey'");
    for (const s of ['quarantined', 'ready', 'rejected', 'expired', 'legal_hold']) {
      expect(pkg).toContain(`'${s}'`);
    }
    for (const s of ['global', 'list', 'chat', 'settings', 'mobile']) {
      expect(pkg).toContain(`'${s}'`);
    }
  });

  it('validates request shapes the same way the doors do', () => {
    expect(
      corpusRegisterSchema.safeParse({
        key: 'chat.messages',
        label_en: 'Chat',
        label_ar: 'محادثة',
        module: 'connect',
        scope_kind: 'chat',
        reason: 'register corpus',
      }).success,
    ).toBe(true);
    expect(
      corpusRegisterSchema.safeParse({
        key: 'Bad Key',
        label_en: 'Chat',
        label_ar: 'محادثة',
        module: 'connect',
        scope_kind: 'chat',
        reason: 'register corpus',
      }).success,
    ).toBe(false);
    expect(
      scoreEvaluateSchema.safeParse({
        profile_key: 'company',
        subject_type: 'company',
        subject_id: 'c1',
        inputs: [{ code: 'schedule', value: 10, sample: 3 }],
      }).success,
    ).toBe(true);
    expect(
      contractSchemaSaveSchema.safeParse({
        key: 'engine.rag_band',
        title: 'RAG band',
        definition: { fields: [{ name: 'rag', type: 'string', required: true, enum: ['green'] }] },
        reason: 'declare schema',
      }).success,
    ).toBe(true);
    expect(
      labelUpsertSchema.safeParse({
        key: 'engines.title',
        namespace: 'engines',
        en: 'Engines',
        ar: 'المحركات',
        reason: 'seed label',
      }).success,
    ).toBe(true);
    expect(
      attachmentRegisterSchema.safeParse({
        profile_key: 'qc_evidence',
        owner_type: 'snag',
        owner_id: 's1',
        storage_key: 'files/a.jpg',
        original_name: 'a.jpg',
        mime_type: 'image/jpeg',
        size_bytes: 10,
      }).success,
    ).toBe(true);
  });
});
