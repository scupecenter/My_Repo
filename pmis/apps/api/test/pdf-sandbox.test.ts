import { describe, expect, it } from 'vitest';
import { pdfChromiumBinary, pdfChromiumNoSandbox } from '../src/pdf/pdf.service';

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
});
