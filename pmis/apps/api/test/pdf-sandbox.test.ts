import { describe, expect, it } from 'vitest';
import { pdfChromiumNoSandbox } from '../src/pdf/pdf.service';

// The Chromium sandbox is on by default; only the explicit opt-in value '1' turns it off
// (a host that runs the API as root). Every other value keeps the sandbox.
describe('pdfChromiumNoSandbox', () => {
  it('keeps the sandbox when the setting is unset or 0', () => {
    expect(pdfChromiumNoSandbox({})).toBe(false);
    expect(pdfChromiumNoSandbox({ PDF_CHROMIUM_NO_SANDBOX: '0' })).toBe(false);
    expect(pdfChromiumNoSandbox({ PDF_CHROMIUM_NO_SANDBOX: '' })).toBe(false);
  });

  it('keeps the sandbox for values that are not the explicit opt-in', () => {
    expect(pdfChromiumNoSandbox({ PDF_CHROMIUM_NO_SANDBOX: 'true' })).toBe(false);
    expect(pdfChromiumNoSandbox({ PDF_CHROMIUM_NO_SANDBOX: 'yes' })).toBe(false);
    expect(pdfChromiumNoSandbox({ PDF_CHROMIUM_NO_SANDBOX: '01' })).toBe(false);
  });

  it('turns the sandbox off only for the explicit opt-in', () => {
    expect(pdfChromiumNoSandbox({ PDF_CHROMIUM_NO_SANDBOX: '1' })).toBe(true);
  });
});
