import { describe, expect, it } from 'vitest';
import { PDF_MAX_PAGES, PdfReadError, looksLikePdf, pageTextBlock, readPdfPages, renderPdfPages } from '../src/ai/ai-pdf';
import { makePdf } from './pdf-fixture';

describe('ai-pdf (the PDF reader of the AI document feature)', () => {
  it('reads the text of every page and finds the scanned ones', async () => {
    const r = await readPdfPages(makePdf(['Tower height is forty metres on site alpha.', null, 'Antenna count is six on site alpha.']));
    expect(r.total).toBe(3);
    expect(r.pages.map((p) => p.num)).toEqual([1, 2, 3]);
    expect(r.pages[0]!.text).toContain('forty metres');
    expect(r.scanned).toEqual([2]);
  });
  it('renders a scanned page as an image', async () => {
    const imgs = await renderPdfPages(makePdf([null]), [1]);
    expect(imgs.length).toBe(1);
    expect(imgs[0]!.page).toBe(1);
    expect(imgs[0]!.data_base64.length).toBeGreaterThan(100);
  });
  it('rejects a non-PDF, a damaged file and a file over the page cap', async () => {
    expect(looksLikePdf(Buffer.from('hello'))).toBe(false);
    await expect(readPdfPages(Buffer.from('hello'))).rejects.toBeInstanceOf(PdfReadError);
    await expect(readPdfPages(Buffer.from('%PDF-1.4\ngarbage'))).rejects.toBeInstanceOf(PdfReadError);
    await expect(readPdfPages(makePdf(Array.from({ length: PDF_MAX_PAGES + 1 }, () => 'a page with enough text to count')))).rejects.toMatchObject({ code: 'too_many_pages' });
  });
  it('tags each page in the text block', () => {
    const b = pageTextBlock([{ num: 1, text: 'one' }, { num: 2, text: 'two' }]);
    expect(b.cut).toBe(false);
    expect(b.text).toContain('[Page 1]');
    expect(b.text).toContain('two');
  });
});
