import { afterEach, describe, expect, it } from 'vitest';
import { pdfEngineEnabled, PdfService } from '../src/pdf/pdf.service';

/** PDF_ENGINE=off (the installer's operator switch) disables rendering even with a binary present. */
describe('pdf engine switch', () => {
  const before = process.env.PDF_ENGINE;
  afterEach(() => { if (before === undefined) delete process.env.PDF_ENGINE; else process.env.PDF_ENGINE = before; });

  it('only the exact value off disables the engine', () => {
    expect(pdfEngineEnabled({})).toBe(true);
    expect(pdfEngineEnabled({ PDF_ENGINE: 'on' })).toBe(true);
    expect(pdfEngineEnabled({ PDF_ENGINE: 'off' })).toBe(false);
  });

  it('off reports state off, no binary, and render refuses 503 naming the switch', async () => {
    process.env.PDF_ENGINE = 'off';
    const svc = new PdfService();
    expect(svc.status()).toEqual({ state: 'off', binary: null });
    expect(svc.available()).toBe(false);
    await expect(svc.renderHtml('<h1>x</h1>')).rejects.toMatchObject({ status: 503 });
    await expect(svc.renderPng('<h1>x</h1>')).rejects.toMatchObject({ status: 503 });
  });
});
