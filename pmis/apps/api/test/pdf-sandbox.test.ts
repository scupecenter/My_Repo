import { describe, expect, it } from 'vitest';
import { PdfService, pdfChromiumBinary, pdfChromiumNoSandbox, pdfEngineConfigFromSettings, pdfHealthWord } from '../src/pdf/pdf.service';

// DIRECT-ACT-48: the PDF engine activation comes from Settings > PMO export (migration 99975),
// never from the server environment. The sandbox is on by default; only the explicit admin
// switch turns it off. An admin-entered path wins and must exist; empty auto-detects.
describe('pdfChromiumNoSandbox', () => {
  it('keeps the sandbox when the switch is unset or off', () => {
    expect(pdfChromiumNoSandbox()).toBe(false);
    expect(pdfChromiumNoSandbox({})).toBe(false);
    expect(pdfChromiumNoSandbox({ noSandbox: false })).toBe(false);
  });

  it('turns the sandbox off only for the explicit admin switch', () => {
    expect(pdfChromiumNoSandbox({ noSandbox: true })).toBe(true);
  });
});

describe('pdfChromiumBinary', () => {
  const exists = (paths: string[]) => (p: string) => paths.includes(p);

  it('auto-detects the usual server paths when no path is entered', () => {
    expect(pdfChromiumBinary({}, exists(['/usr/bin/google-chrome']))).toBe('/usr/bin/google-chrome');
    expect(pdfChromiumBinary({ path: null }, exists([]))).toBeNull();
    expect(pdfChromiumBinary({ path: '  ' }, exists(['/usr/bin/chromium']))).toBe('/usr/bin/chromium');
  });

  it('uses the admin-entered path and refuses a missing one instead of falling back', () => {
    expect(pdfChromiumBinary({ path: '/opt/chrome/chrome' }, exists(['/opt/chrome/chrome', '/usr/bin/chromium']))).toBe('/opt/chrome/chrome');
    expect(pdfChromiumBinary({ path: '/opt/chrome/missing' }, exists(['/usr/bin/chromium']))).toBeNull();
  });

  it('refuses a path outside the standard Chromium locations, even when it exists', () => {
    expect(pdfChromiumBinary({ path: '/tmp/chrome' }, exists(['/tmp/chrome']))).toBeNull();
    expect(pdfChromiumBinary({ path: '/usr/bin/evil' }, exists(['/usr/bin/evil']))).toBeNull();
    expect(pdfChromiumBinary({ path: '/usr/bin/../bin/chromium' }, exists(['/usr/bin/../bin/chromium']))).toBeNull();
    expect(pdfChromiumBinary({ path: 'chromium' }, exists(['chromium']))).toBeNull();
  });
});

describe('pdfEngineConfigFromSettings (the one central pmo_exports activation)', () => {
  it('maps the screen fields every PDF consumer passes, with the activation defaults', () => {
    expect(pdfEngineConfigFromSettings({ pdf_engine_enabled: false, pdf_chromium_path: '/opt/chrome/chrome', pdf_no_sandbox: true }))
      .toEqual({ enabled: false, path: '/opt/chrome/chrome', noSandbox: true });
    expect(pdfEngineConfigFromSettings({})).toEqual({ enabled: true, path: null, noSandbox: false });
    expect(pdfEngineConfigFromSettings(null)).toEqual({ enabled: true, path: null, noSandbox: false });
    expect(pdfEngineConfigFromSettings({ pdf_chromium_path: null })).toEqual({ enabled: true, path: null, noSandbox: false });
  });
});

describe('pdfHealthWord', () => {
  const executable = (paths: string[]) => (p: string) => paths.includes(p);

  it('answers disabled for a switched-off engine, whatever binary exists', () => {
    expect(pdfHealthWord({ enabled: false, path: '/opt/chrome/chrome' }, executable(['/opt/chrome/chrome']))).toBe('disabled');
  });

  it('uses the admin-entered path and never falls back to the usual paths', () => {
    expect(pdfHealthWord({ path: '/opt/chrome/chrome' }, executable(['/opt/chrome/chrome']))).toBe('ok');
    expect(pdfHealthWord({ path: '/opt/chrome/missing' }, executable(['/usr/bin/chromium']))).toBe('missing');
  });

  it('auto-detects the usual paths when no path is entered', () => {
    expect(pdfHealthWord({}, executable(['/usr/bin/google-chrome']))).toBe('ok');
    expect(pdfHealthWord({ path: null }, executable([]))).toBe('missing');
  });
});

describe('a switched-off PDF engine stays fail-closed for the print consumer', () => {
  it('renderHtml and renderPng answer 503 when disabled, before any binary is looked for', async () => {
    const pdf = new PdfService();
    const statusOf = async (p: Promise<Buffer>): Promise<number | undefined> =>
      p.then(() => undefined, (e: unknown) => (e as { getStatus?: () => number }).getStatus?.());
    expect(await statusOf(pdf.renderHtml('<p>print layout</p>', {}, { enabled: false }))).toBe(503);
    expect(await statusOf(pdf.renderPng('<p>print layout</p>', {}, { enabled: false }))).toBe(503);
  });
});
