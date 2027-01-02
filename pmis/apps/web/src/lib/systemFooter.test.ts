import { describe, expect, it } from 'vitest';
import { SYSTEM_FOOTER_LINK_KEYS } from '@/api/clientSetup';
import { SYSTEM_IDENTIFIER } from './engines';
import { defaultSystemFooter, footerKeyFromRoute, footerLinkHref, safeFooterUrl, systemFooterNotice, systemFooterYear } from './systemFooter';

describe('systemFooter', () => {
  it('reads © {current year} {internal code identifier} from the one source, with eight links', () => {
    expect(SYSTEM_IDENTIFIER).toBe('Sham');
    expect(systemFooterYear(new Date('2026-12-15T00:00:00Z'))).toBe(2026);
    expect(systemFooterNotice(new Date('2026-12-31T00:00:00Z'))).toBe(`© 2026 ${SYSTEM_IDENTIFIER}`);
    expect(systemFooterNotice(new Date('2027-01-01T00:00:00Z'))).toBe(`© 2027 ${SYSTEM_IDENTIFIER}`);
    expect(defaultSystemFooter().identifier).toBe(SYSTEM_IDENTIFIER);
    expect(SYSTEM_FOOTER_LINK_KEYS).toHaveLength(8);
    expect(Object.keys(defaultSystemFooter().links)).toHaveLength(8);
  });
  it('uses built-in pages by default and only https external links', () => {
    expect(footerLinkHref('terms', undefined)).toBe('/legal/terms');
    expect(footerLinkHref('do_not_share', undefined)).toBe('/legal/do-not-share');
    expect(footerLinkHref('privacy', { visible: true, url: 'https://example.com/privacy', title_en: '', title_ar: '', body_en: '', body_ar: '' })).toBe('https://example.com/privacy');
    expect(safeFooterUrl('http://example.com')).toBe('');
    expect(safeFooterUrl('javascript:alert(1)')).toBe('');
    expect(footerKeyFromRoute('do-not-share')).toBe('do_not_share');
    expect(footerKeyFromRoute('unknown')).toBeNull();
  });
});
