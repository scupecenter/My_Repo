import { describe, expect, it } from 'vitest';
import {
  bandFor,
  checkAttachment,
  contractArtifacts,
  entityName,
  evaluateScore,
  likePattern,
  normalizeSearchText,
  resolveLabel,
  validateContract,
} from './engines';

/** Engine package H: the shared definitions behave identically on web, mobile and Connect. */
describe('shared engine definitions', () => {
  it('normalises Arabic and Latin search text and escapes LIKE wildcards', () => {
    expect(normalizeSearchText('الإدارة ١٢٣')).toBe('الاداره 123');
    expect(normalizeSearchText('Café')).toBe('cafe');
    expect(likePattern('50%_x')).toBe('%50\\%\\_x%');
  });

  it('bands scores through the one RAG rule and re-weights missing factors', () => {
    expect(bandFor(90)).toEqual({ band: 'excellent', rag: 'green' });
    expect(bandFor(null)).toEqual({ band: null, rag: 'grey' });
    const r = evaluateScore(
      [
        { code: 'a', measure_key: 'a_pct', weight: 50, good: 100, bad: 0 },
        { code: 'b', measure_key: 'b_pct', weight: 50, good: 0, bad: 100 },
      ],
      [
        { code: 'a', value: 80, sample: 5 },
        { code: 'b', value: null },
      ],
    );
    expect(r.total).toBe(80);
    expect(r.coverage_pct).toBe(50);
  });

  it('validates contracts and generates OpenAPI, CHECK and enum artefacts from one declaration', () => {
    const schema = {
      fields: [
        { name: 'rag', type: 'string' as const, required: true, enum: ['green', 'amber', 'red', 'grey'] },
        { name: 'score', type: 'number' as const, min: 0, max: 100 },
      ],
    };
    expect(validateContract(schema, { rag: 'green', score: 42 }).valid).toBe(true);
    const bad = validateContract(schema, { rag: 'blue', extra: 1 });
    expect(bad.valid).toBe(false);
    expect(bad.errors.map((e) => e.code)).toContain('invalid_enum_value');
    expect(bad.errors.map((e) => e.code)).toContain('unknown_field');
    const art = contractArtifacts('engine.rag_band', schema);
    expect(art.openapi_fragment).toContain('enum: [green, amber, red, grey]');
    expect(art.db_check_sql).toContain("rag IN ('green', 'amber', 'red', 'grey')");
    expect(art.enums.rag).toEqual(['green', 'amber', 'red', 'grey']);
  });

  it('resolves labels with one fallback and bilingual entity names', () => {
    const cat = { 'engines.title': { key: 'engines.title', en: 'Engines', ar: 'المحركات' } };
    expect(resolveLabel(cat, 'engines.title', 'ar').text).toBe('المحركات');
    expect(resolveLabel(cat, 'missing.key', 'ar')).toMatchObject({ text: 'missing.key', found: false });
    expect(entityName('Site', 'موقع', 'ar')).toBe('موقع');
    expect(entityName('Site', '', 'ar')).toBe('Site');
  });

  it('checks attachment profiles before upload', () => {
    const profile = {
      key: 'qc_evidence',
      module: 'qc',
      owner_types: ['snag'],
      mime_types: ['image/jpeg'],
      extensions: ['jpg'],
      max_bytes: 1000,
      require_virus_scan: false,
      strip_exif: true,
      retention_days: 0,
      download_audit: true,
    };
    expect(
      checkAttachment(profile, { owner_type: 'snag', original_name: 'a.jpg', mime_type: 'image/jpeg', size_bytes: 10 }),
    ).toEqual([]);
    expect(
      checkAttachment(profile, { owner_type: 'snag', original_name: 'a.exe', mime_type: 'image/jpeg', size_bytes: 10 }),
    ).toHaveLength(1);
  });
});
