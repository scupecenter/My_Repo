import { describe, expect, it } from 'vitest';
import { withSignatureBlock } from '../src/library/render';

/** FR-14: the signature block added to the copy that is read. Pure, no database. */
const sig = (over: Record<string, unknown> = {}) => ({ signer_name: 'A. Engineer', role_label: 'Site engineer', method: 'type', image: null, signed_at: '2026-11-30T08:00:00Z', ...over }) as never;

describe('withSignatureBlock', () => {
  it('returns the file unchanged when nobody signed', () => {
    expect(withSignatureBlock('<html><body>x</body></html>', [])).toBe('<html><body>x</body></html>');
  });
  it('adds the block before the closing body tag with name, role and time', () => {
    const out = withSignatureBlock('<html><body>x</body></html>', [sig()]);
    expect(out).toMatch(/<section data-signatures="1".*<\/section><\/body><\/html>$/);
    expect(out).toContain('Site engineer');
    expect(out).toContain('2026-11-30 08:00 UTC');
  });
  it('escapes names and refuses an image that is not a PNG data URL', () => {
    const out = withSignatureBlock('<p>x</p>', [sig({ signer_name: '<script>alert(1)</script>', method: 'draw', image: 'data:image/svg+xml;base64,AAAA' })]);
    expect(out).not.toContain('<script>');
    expect(out).toContain('&lt;script&gt;');
    expect(out).not.toContain('<img');
  });
  it('shows a drawn PNG', () => {
    expect(withSignatureBlock('<p>x</p>', [sig({ method: 'draw', image: 'data:image/png;base64,iVBORw0KGgo=' })])).toContain('<img src="data:image/png;base64,iVBORw0KGgo="');
  });
});
