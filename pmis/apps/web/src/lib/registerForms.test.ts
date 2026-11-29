import { describe, expect, it } from 'vitest';
import type { RegisterDefinition, RegisterField } from '@/api/types';
import { forType, sectionsFor, typeRequired } from './registerForms';

const field = (code: string, section: string | null, section_ar?: string | null): RegisterField =>
  ({ code, label_en: code, label_ar: null, type: 'text', required: false, read_only: false, in_list: false, is_custom: false, ...(section ? { section } : {}), ...(section_ar ? { section_ar } : {}) }) as RegisterField;

const def = (fields: RegisterField[]): RegisterDefinition =>
  ({ register_key: 'permits_hse', name_en: 'Permits', name_ar: null, fields }) as unknown as RegisterDefinition;

describe('sectionsFor Arabic section titles (0422)', () => {
  it('carries section_ar as title_ar and keeps the id from the English name', () => {
    const s = sectionsFor(def([field('a', 'PTW checks', 'فحوصات تصريح العمل'), field('b', 'PTW checks', 'فحوصات تصريح العمل')]), {});
    expect(s).toHaveLength(1);
    expect(s[0].id).toBe('ptw');
    expect(s[0].title).toBe('PTW checks');
    expect(s[0].title_ar).toBe('فحوصات تصريح العمل');
    expect(s[0].fields.map((f) => f.code)).toEqual(['a', 'b']);
  });
  it('leaves title_ar unset when the server sends none (renderers fall back to English)', () => {
    const s = sectionsFor(def([field('a', 'Validity')]), {});
    expect(s[0].title).toBe('Validity');
    expect(s[0].title_ar).toBeUndefined();
  });
  it('fields without a section stay in details with no title_ar', () => {
    const s = sectionsFor(def([field('a', null)]), {});
    expect(s[0].id).toBe('details');
    expect(s[0].title_ar).toBeUndefined();
  });
});

describe('RAID record types (0910): optional, and only their own sections show', () => {
  const f = (code: string, section: string): RegisterField => field(code, section);
  const risks = { register_key: 'risks', name_en: 'Risks', name_ar: null, record_types: ['assumption'], fields: [f('risk_statement', 'Risk'), f('probability', 'Assessment'), f('status', 'Tracking'), f('assumption_basis', 'Assumption')] } as unknown as RegisterDefinition;
  const issues = { register_key: 'issues', name_en: 'Issues', name_ar: null, record_types: ['dependency'], fields: [f('pending_issue', 'Issue'), f('dependency_kind', 'Dependency')] } as unknown as RegisterDefinition;
  const codes = (d: RegisterDefinition) => d.fields.map((x) => x.code);
  it('does not require a type', () => { expect(typeRequired('risks')).toBe(false); expect(typeRequired('issues')).toBe(false); expect(typeRequired('contractors')).toBe(true); });
  it('an untyped risk or issue shows its own fields and none of the type fields', () => {
    expect(codes(forType(risks, ''))).toEqual(['risk_statement', 'probability', 'status']);
    expect(codes(forType(issues, ''))).toEqual(['pending_issue']);
  });
  it('an assumption shows the statement and the Assumption section, no scoring; a dependency adds the Dependency section', () => {
    expect(codes(forType(risks, 'assumption'))).toEqual(['risk_statement', 'assumption_basis']);
    expect(codes(forType(issues, 'dependency'))).toEqual(['pending_issue', 'dependency_kind']);
  });
});
