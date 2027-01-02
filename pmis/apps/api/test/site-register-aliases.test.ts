import { describe, expect, it } from 'vitest';
import {
  canonicalKind, canonicalSheet, canonicalTemplateId, isSiteRegisterKind, isSiteRegisterSheet,
  LEGACY_KIND, LEGACY_SHEET, LEGACY_TEMPLATE_ID, SITE_REGISTER_KIND, SITE_REGISTER_SHEET, SITE_REGISTER_TEMPLATE_ID,
} from '../src/common/site-register-aliases';

/**
 * Site Register rename (2027-01-02): a signed template issued before the rename carries the
 * retired id and sheet name; the upload accepts it and converts both. New files carry only
 * the Site Register names.
 */
describe('site register aliases', () => {
  it('converts the retired template id and sheet name', () => {
    expect(canonicalTemplateId(LEGACY_TEMPLATE_ID)).toBe(SITE_REGISTER_TEMPLATE_ID);
    expect(canonicalTemplateId(SITE_REGISTER_TEMPLATE_ID)).toBe(SITE_REGISTER_TEMPLATE_ID);
    expect(canonicalTemplateId('TPL-CIVIL')).toBe('TPL-CIVIL');
    expect(canonicalSheet(LEGACY_SHEET)).toBe(SITE_REGISTER_SHEET);
    expect(canonicalSheet('As-Built')).toBe('As-Built');
    expect(isSiteRegisterSheet(LEGACY_SHEET)).toBe(true);
    expect(isSiteRegisterSheet(SITE_REGISTER_SHEET)).toBe(true);
    expect(isSiteRegisterSheet('Data')).toBe(false);
  });

  it('reads the stored kind as the Site Register kind', () => {
    expect(isSiteRegisterKind(LEGACY_KIND)).toBe(true);
    expect(isSiteRegisterKind(SITE_REGISTER_KIND)).toBe(true);
    expect(isSiteRegisterKind('stream')).toBe(false);
    expect(canonicalKind(LEGACY_KIND)).toBe(SITE_REGISTER_KIND);
    expect(canonicalKind('stream')).toBe('stream');
  });
});
