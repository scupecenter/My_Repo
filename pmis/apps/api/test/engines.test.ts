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
 * Engine package H (migrations 10710-10714): static contract checks. The five migrations and
 * their db/sql mirrors are byte-identical, every engine registers its settings group, the
 * shared package carries the same enum values as the database checks, and the request schemas
 * reject what the database doors reject.
 */
const root = join(__dirname, '..', '..', '..');
const migs = [
  '10710_search_engine',
  '10711_scoring_engine',
  '10712_contract_engine',
  '10713_label_engine',
  '10714_attachment_engine',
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

  it('seeds the handoff corpora and profiles other packages populate', () => {
    const search = readFileSync(join(root, 'db/sql/10710_search_engine.sql'), 'utf8');
    for (const key of ['global.sites', 'list.documents', 'chat.messages', 'settings.keys', 'mobile.global']) {
      expect(search).toContain(`'${key}'`);
    }
    const attachments = readFileSync(join(root, 'db/sql/10714_attachment_engine.sql'), 'utf8');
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
