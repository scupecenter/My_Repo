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

describe('image/script polyglots are refused (Strix)', () => {
  const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  it('rejects a PNG with a script appended after the image data', () => {
    expect(sniff(Buffer.concat([PNG_SIG, Buffer.from('IHDR....IDAT....IEND<script>alert(1)</script>')]))).toMatchObject({ ok: false, reason: 'script' });
  });
  it('rejects a PNG carrying a web page or an event handler', () => {
    expect(sniff(Buffer.concat([PNG_SIG, Buffer.from('<html><body onload=alert(1)>')]))).toMatchObject({ ok: false, reason: 'script' });
    expect(sniff(Buffer.concat([PNG_SIG, Buffer.from('tEXtComment\0<a href="javascript:alert(1)">x</a>')]))).toMatchObject({ ok: false, reason: 'script' });
  });
  it('rejects a JPEG/GIF polyglot the same way', () => {
    expect(sniff(Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from('<script>alert(1)</script>')]))).toMatchObject({ ok: false, reason: 'script' });
    expect(sniff(Buffer.from('GIF89a<script>alert(1)</script>'))).toMatchObject({ ok: false, reason: 'script' });
  });
  it('still accepts a clean PNG', () => {
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==', 'base64');
    expect(sniff(png)).toMatchObject({ ok: true, ext: 'png', mime: 'image/png' });
  });
});

describe('server-script uploads are refused as a file type, before any feature gate (TEST2-20261218-57)', () => {
  it('rejects PHP by content and by name, like .exe by magic', () => {
    expect(sniff(Buffer.from('<?php system($_GET["c"]);'), 'shell.php')).toMatchObject({ ok: false, reason: 'script' });
    expect(sniff(Buffer.from('<?php phpinfo();'), 'notes.txt')).toMatchObject({ ok: false, reason: 'script' });
    expect(sniff(Buffer.from('plain words'), 'shell.php')).toMatchObject({ ok: false, reason: 'script' });
    expect(sniff(Buffer.from('plain words'), 'run.sh')).toMatchObject({ ok: false, reason: 'script' });
    expect(sniff(Buffer.from('MZ....'), 'a.exe')).toMatchObject({ ok: false });
  });
  it('still accepts plain text and csv under a text name', () => {
    expect(sniff(Buffer.from('hello,world\n1,2\n'), 'data.csv')).toMatchObject({ ok: true, ext: 'txt' });
    expect(sniff(Buffer.from('meeting notes'), 'notes.txt')).toMatchObject({ ok: true, ext: 'txt' });
  });
});
