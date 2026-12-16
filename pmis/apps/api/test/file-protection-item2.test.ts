import { describe, expect, it } from 'vitest';
import { declaredCharsets, guardHtmlTemplateFile, guardHtmlText, guardIdentityImage, guardPngSignature } from '../src/documents/file-guard';

/**
 * File protection item 2 (2026-12-16): the login-page background passes the same guard as the logo
 * (guardIdentityImage, wired in LoginPageService.putBackground and UiIdentityService.putLogo), a form
 * signature must really be the PNG its data URL claims (FieldFormsService.submit), and an HTML form
 * template must really be HTML in UTF-8 (LibraryMenuService.saveTemplateUpload / saveTemplate).
 * The integration suites (login-page, field-forms, w5-library) cover the wired surfaces; these pin
 * the guard verdicts themselves, including the payloads a client-sent MIME type or file name would hide.
 */
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==', 'base64');
const JPG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00]);
const WEBP = Buffer.concat([Buffer.from('RIFF'), Buffer.from([0x10, 0, 0, 0]), Buffer.from('WEBPVP8 ')]);
const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><rect width="1" height="1"/></svg>');
const SCRIPT_SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><rect width="1" height="1"/></svg>');
const HTML_BYTES = Buffer.from('<html><body><script>alert(1)</script></body></html>');

describe('guardIdentityImage: the login background and the logo share one guard', () => {
  it('accepts PNG/JPEG/WebP/clean SVG from the bytes and returns the canonical MIME to store', () => {
    expect(guardIdentityImage(PNG, 262144, 'background')).toEqual({ ok: true, value: { mime: 'image/png', ext: 'png' } });
    expect(guardIdentityImage(JPG, 262144, 'background')).toEqual({ ok: true, value: { mime: 'image/jpeg', ext: 'jpg' } });
    expect(guardIdentityImage(WEBP, 262144, 'background')).toEqual({ ok: true, value: { mime: 'image/webp', ext: 'webp' } });
    expect(guardIdentityImage(SVG, 262144, 'background')).toEqual({ ok: true, value: { mime: 'image/svg+xml', ext: 'svg' } });
  });

  it('refuses what a lying client MIME type would have stored and served publicly', () => {
    for (const bad of [HTML_BYTES, SCRIPT_SVG, Buffer.from('%PDF-1.7\n'), Buffer.from([0x4d, 0x5a, 0x90, 0x00]), Buffer.from('GIF89a'), Buffer.alloc(0)]) {
      expect(guardIdentityImage(bad, 262144, 'background').ok, bad.subarray(0, 12).toString('latin1')).toBe(false);
    }
    expect(guardIdentityImage(Buffer.concat([PNG, Buffer.alloc(262144)]), 262144, 'background').ok).toBe(false);
  });
});

describe('guardPngSignature: magic bytes behind the data URL', () => {
  const url = (b: Buffer) => `data:image/png;base64,${b.toString('base64')}`;

  it('accepts a real PNG (and the 8-byte signature the field-forms suite draws)', () => {
    expect(guardPngSignature(url(PNG)).ok).toBe(true);
    expect(guardPngSignature('data:image/png;base64,iVBORw0KGgo=').ok).toBe(true);
  });

  it('refuses a non-PNG payload wearing the PNG prefix, and non-canonical base64', () => {
    for (const bad of [
      url(HTML_BYTES), url(JPG), url(SCRIPT_SVG), url(Buffer.from([0x4d, 0x5a, 0x90, 0x00])),
      'data:image/png;base64,iVBORw0KGgo', // missing padding
      'data:image/png;base64,iVBORw0KGgo=\n', // smuggled whitespace
      'data:image/jpeg;base64,/9j/4AAQ', // another type entirely
      'data:image/png;base64,', // empty
    ]) expect(guardPngSignature(bad).ok, bad.slice(0, 40)).toBe(false);
  });
});

describe('guardHtmlTemplateFile / guardHtmlText: type and encoding', () => {
  it('accepts a UTF-8 HTML file, a fragment, and a UTF-8 declaration in either spelling', () => {
    expect(guardHtmlTemplateFile(Buffer.from('<!DOCTYPE html>\n<html><head><meta charset="utf-8"></head><body><p>نموذج</p></body></html>'), 'form.html').ok).toBe(true);
    expect(guardHtmlTemplateFile(Buffer.from('<p class="x">hello world, a form</p>'), 'form.htm').ok).toBe(true);
    expect(guardHtmlText('<html><head><meta http-equiv="Content-Type" content="text/html; charset=UTF-8"></head></html>').ok).toBe(true);
  });

  it('refuses a wrong name, plain text, another document type, and binary bytes', () => {
    expect(guardHtmlTemplateFile(Buffer.from('<p>x</p>'), 'form.txt').ok).toBe(false);
    expect(guardHtmlTemplateFile(Buffer.from('just some text, no markup'), 'form.html').ok).toBe(false);
    expect(guardHtmlTemplateFile(Buffer.from('{"html":"<p>x</p>"}'), 'form.html').ok).toBe(false);
    expect(guardHtmlTemplateFile(Buffer.from('%PDF-1.7\n%\xe2\xe3\xcf\xd3\n'), 'form.html').ok).toBe(false);
    expect(guardHtmlTemplateFile(PNG, 'form.html').ok).toBe(false);
    expect(guardHtmlTemplateFile(Buffer.alloc(0), 'form.html').ok).toBe(false);
  });

  it('refuses non-UTF-8 encodings instead of silently reinterpreting them', () => {
    // Latin-1 / Windows-1256 bytes: invalid UTF-8, a strict decode refuses them (no mojibake stored)
    expect(guardHtmlTemplateFile(Buffer.from('<p>caf\xe9 \xc7\xe1\xd3\xe1\xc7\xe3</p>', 'latin1'), 'form.html').ok).toBe(false);
    // UTF-16LE with BOM
    expect(guardHtmlTemplateFile(Buffer.from('\xff\xfe<\x00p\x00>\x00x\x00', 'latin1'), 'form.html').ok).toBe(false);
    // a declared foreign charset, direct, http-equiv or XML declaration
    expect(guardHtmlText('<html><head><meta charset="windows-1256"></head><body><p>x</p></body></html>').ok).toBe(false);
    expect(guardHtmlText('<html><head><meta http-equiv="Content-Type" content="text/html; charset=iso-8859-1"></head></html>').ok).toBe(false);
    expect(guardHtmlText('<?xml version="1.0" encoding="windows-1256"?><html><body><p>x</p></body></html>').ok).toBe(false);
    expect(declaredCharsets('<meta charset="utf-8"><meta charset="windows-1256">')).toEqual(['utf-8', 'windows-1256']);
  });

  it('lets markup through to the allow-list, so unsafe HTML keeps its unsafe_html verdict', () => {
    for (const html of ['<p>x</p><svg/onload=alert(1)>', '<a href="java&#115;cript:alert(1)">x</a>', '<style>body{}</style>', '<!-- c --><p>x</p>']) {
      expect(guardHtmlText(html).ok, html).toBe(true);
    }
  });
});
