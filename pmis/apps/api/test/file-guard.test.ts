import { describe, expect, it } from 'vitest';
import { guardHtmlTemplateFile, guardHtmlText, guardIdentityImage, guardPngSignature } from '../src/documents/file-guard';
import { loadConfig } from '../src/config/config';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==', 'base64');
const MAX = 262144;

/** File protection items 1-2 (2026-12-16): login background through the logo guard, signature magic bytes, HTML template type/encoding, ClamAV on by default. */
describe('identity image guard (logo and login background share it)', () => {
  it('accepts a real PNG and decides the MIME from the bytes', () => {
    expect(guardIdentityImage(PNG, MAX, 'background')).toMatchObject({ ok: true, value: { mime: 'image/png', ext: 'png' } });
  });
  it('refuses HTML/script bytes dressed as an image, and a scripted SVG', () => {
    expect(guardIdentityImage(Buffer.from('<html><script>alert(1)</script></html>'), MAX, 'background').ok).toBe(false);
    expect(guardIdentityImage(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'), MAX, 'background').ok).toBe(false);
    expect(guardIdentityImage(Buffer.from('MZ\x90\x00 program'), MAX, 'background').ok).toBe(false);
  });
  it('accepts a clean SVG, refuses an oversize image', () => {
    expect(guardIdentityImage(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><rect width="1" height="1"/></svg>'), MAX, 'background'))
      .toMatchObject({ ok: true, value: { mime: 'image/svg+xml' } });
    expect(guardIdentityImage(Buffer.concat([PNG, Buffer.alloc(MAX)]), MAX, 'background').ok).toBe(false);
  });
});

describe('form signature magic bytes', () => {
  it('accepts a real PNG data URL', () => {
    expect(guardPngSignature(`data:image/png;base64,${PNG.toString('base64')}`).ok).toBe(true);
  });
  it('refuses non-PNG bytes claiming to be PNG, and non-canonical base64', () => {
    const html = Buffer.from('<html><script>alert(1)</script></html>').toString('base64');
    expect(guardPngSignature(`data:image/png;base64,${html}`).ok).toBe(false);
    const jpg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]).toString('base64');
    expect(guardPngSignature(`data:image/png;base64,${jpg}`).ok).toBe(false);
    expect(guardPngSignature(`data:image/png;base64,${PNG.toString('base64').replace(/=+$/, '')}`).ok).toBe(false);
    expect(guardPngSignature('data:image/jpeg;base64,AAAA').ok).toBe(false);
  });
});

describe('HTML template type and encoding', () => {
  it('accepts UTF-8 HTML with no charset or a UTF-8 charset', () => {
    expect(guardHtmlTemplateFile(Buffer.from('<!DOCTYPE html><html><body><p>{{name}}</p></body></html>'), 'form.html').ok).toBe(true);
    expect(guardHtmlTemplateFile(Buffer.from('<html><head><meta charset="utf-8"></head><body>x</body></html>'), 'form.htm').ok).toBe(true);
    expect(guardHtmlText('<div class="form">{{field}}</div>').ok).toBe(true);
  });
  it('refuses a foreign/conflicting charset, invalid UTF-8, UTF-16, a wrong name and non-HTML bytes', () => {
    expect(guardHtmlTemplateFile(Buffer.from('<html><head><meta charset="windows-1256"></head><body>x</body></html>'), 'form.html').ok).toBe(false);
    expect(guardHtmlText('<html><head><meta charset="utf-8"><meta charset="iso-8859-1"></head><body>x</body></html>').ok).toBe(false);
    expect(guardHtmlTemplateFile(Buffer.from([0x3c, 0x68, 0x74, 0x6d, 0x6c, 0x3e, 0xe9, 0x3c]), 'form.html').ok).toBe(false);
    expect(guardHtmlTemplateFile(Buffer.from('<html></html>', 'utf16le'), 'form.html').ok).toBe(false);
    expect(guardHtmlTemplateFile(Buffer.from('<html></html>'), 'form.txt').ok).toBe(false);
    expect(guardHtmlTemplateFile(PNG, 'form.html').ok).toBe(false);
    expect(guardHtmlText('%PDF-1.7 not html').ok).toBe(false);
  });
});

describe('ClamAV on by default at install (item 1)', () => {
  const base = {
    DATABASE_URL: 'postgresql://u:p@localhost:5432/db', LOG_HMAC_KEY: 'x'.repeat(32),
    TOTP_ENC_KEY: 'aa'.repeat(32), SHAM_CONTEXT_KEY: 'bb'.repeat(32), FILE_ENC_KEY: 'cc'.repeat(32),
  } as NodeJS.ProcessEnv;
  it('defaults to clamd, fail_closed; only an explicit off turns it off', () => {
    expect(loadConfig({ ...base }).scan).toMatchObject({ mode: 'clamd', onFailure: 'fail_closed', port: 3310 });
    expect(loadConfig({ ...base, MALWARE_SCAN: 'off' }).scan.mode).toBe('off');
  });
});
