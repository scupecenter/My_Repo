import { describe, expect, it } from 'vitest';
import { isSafeLink, safeLinkSchema } from '../src/common/safe-link';
import { navigationLink } from '../src/gis/gis.rules';

// TEST2-20 (FE08) server side: stored links are https or an internal path, nothing else.
describe('isSafeLink', () => {
  it.each([
    '',
    'https://example.org/evidence/1',
    'https://meet.example.org/j/123?pwd=abc',
    '/sites/abc',
    '/reports/1?tab=evidence',
  ])('accepts %s', (v) => {
    expect(isSafeLink(v)).toBe(true);
  });

  it.each([
    'javascript:alert(1)',
    'JaVaScRiPt:alert(1)',
    'java\tscript:alert(1)',
    ' data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==',
    'data:text/html,<script>alert(1)</script>',
    'vbscript:msgbox(1)',
    'file:///etc/passwd',
    'blob:https://example.org/123',
    'http://example.org/insecure',
    '//evil.example.org/path',
    '/\\evil.example.org',
    'https:\\\\evil.example.org',
    'example.org/no-scheme',
    'https://',
    'https://exa mple.org/',
  ])('refuses %s', (v) => {
    expect(isSafeLink(v)).toBe(false);
  });

  it('the zod schema trims, caps length and refuses dangerous schemes', () => {
    const s = safeLinkSchema(500);
    expect(s.parse('  https://example.org/a  ')).toBe('https://example.org/a');
    expect(s.safeParse('javascript:alert(1)').success).toBe(false);
    expect(s.safeParse(`https://example.org/${'a'.repeat(600)}`).success).toBe(false);
  });
});

describe('navigationLink (GIS route template)', () => {
  const stops = [{ lat: 32.9, lon: 13.2 }];
  it('builds the link from an https template', () => {
    expect(navigationLink('https://maps.example.org/dir/{points}', stops)).toBe('https://maps.example.org/dir/32.9,13.2');
  });
  it.each(['javascript:alert({points})', 'data:text/html,{points}', '//evil.example.org/{points}', 'http://maps.example.org/{points}'])(
    'refuses a non-https template: %s',
    (t) => {
      expect(navigationLink(t, stops)).toBe('');
    },
  );
});
