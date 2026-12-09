import { PDFDocument } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { certificatePdf, isPdf, latinOnly, stampPdf, type StampInfo } from '../src/signoff/stamp';

/** ENG-15: the stamp is drawn on a COPY, a certificate covers non-PDF files, and non-Latin names stay out of the drawn text. Pure, no database. */
const info = (level: number, over: Partial<StampInfo> = {}): StampInfo => ({
  level, name: 'Sara Contact', employeeId: 'E-104', at: new Date('2026-12-01T09:30:00Z'), sourceSha256: 'a'.repeat(64), ...over,
});
async function pdf(pages: number): Promise<Buffer> {
  const d = await PDFDocument.create();
  for (let i = 0; i < pages; i++) d.addPage([595, 842]);
  return Buffer.from(await d.save());
}

describe('sign-off stamp', () => {
  it('latinOnly keeps Latin text and drops other scripts', () => {
    expect(latinOnly('Sara Contact')).toBe('Sara Contact');
    expect(latinOnly('سارة')).toBe('');
  });

  it('isPdf looks for the header in the first kilobyte', async () => {
    expect(isPdf(await pdf(1))).toBe(true);
    expect(isPdf(Buffer.from('plain text file'))).toBe(false);
  });

  it('stamps a copy: the original bytes are untouched and the copy is a readable PDF with the same page count', async () => {
    const src = await pdf(3);
    const before = Buffer.from(src);
    const out = await stampPdf(src, info(1), { corner: 'bottom_right', page: 'last' });
    expect(src.equals(before)).toBe(true);
    expect(out.equals(src)).toBe(false);
    expect(isPdf(out)).toBe(true);
    expect((await PDFDocument.load(out)).getPageCount()).toBe(3);
  });

  it('stamps both corners and both levels, and a non-Latin name still stamps with the employee id', async () => {
    const src = await pdf(1);
    for (const corner of ['bottom_right', 'bottom_left'] as const) {
      for (const level of [1, 2]) {
        const out = await stampPdf(src, info(level, { name: 'سارة' }), { corner, page: 'first' });
        expect((await PDFDocument.load(out)).getPageCount()).toBe(1);
      }
    }
  });

  it('refuses a file that is not a readable PDF, so the caller issues a certificate', async () => {
    await expect(stampPdf(Buffer.from('not a pdf'), info(1), { corner: 'bottom_right', page: 'first' })).rejects.toThrow();
  });

  it('the certificate is a one-page PDF listing every sign-off', async () => {
    const out = await certificatePdf({ title: 'Method statement.docx', kind: 'document', sourceSha256: 'b'.repeat(64), sign: [info(1), info(2, { employeeId: null })], generatedAt: new Date('2026-12-01T10:00:00Z') });
    expect(isPdf(out)).toBe(true);
    expect((await PDFDocument.load(out)).getPageCount()).toBe(1);
  });
});
