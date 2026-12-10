import { describe, expect, it } from 'vitest';
import { sniff } from '../src/documents/sniff';

const svg = (inner: string) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg">${inner}</svg>`);

describe('SVG script check decodes character references', () => {
  it('accepts a clean SVG', () => {
    expect(sniff(svg('<rect width="10" height="10"/>'))).toMatchObject({ ok: true, ext: 'svg', mime: 'image/svg+xml' });
  });
  it('rejects a decimal-entity javascript: URL', () => {
    expect(sniff(svg('<a href="&#106;avascript:alert(1)"><text>x</text></a>'))).toMatchObject({ ok: false, reason: 'script' });
  });
  it('rejects a hex-entity javascript: URL', () => {
    expect(sniff(svg('<a href="&#x6a;avascript:alert(1)"><text>x</text></a>'))).toMatchObject({ ok: false, reason: 'script' });
  });
  it('rejects a tab entity inside the scheme, which URL parsing strips', () => {
    expect(sniff(svg('<a href="java&#9;script:alert(1)"><text>x</text></a>'))).toMatchObject({ ok: false, reason: 'script' });
  });
  it('rejects an entity-encoded event handler separator', () => {
    expect(sniff(svg('<rect width="1" height="1"&#32;onload="alert(1)"/>'))).toMatchObject({ ok: false, reason: 'script' });
  });
  it('rejects a script placed after the first 64 KB', () => {
    const padded = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg"><!--${'x'.repeat(70 * 1024)}--><script>alert(1)</script></svg>`);
    expect(sniff(padded)).toMatchObject({ ok: false, reason: 'script' });
  });
  it('decides the type from the bytes, not a claimed image type', () => {
    expect(sniff(Buffer.from('<html><script>alert(1)</script></html>'))).toMatchObject({ ok: false });
    expect(sniff(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toMatchObject({ ok: true, ext: 'png', mime: 'image/png' });
  });
});
