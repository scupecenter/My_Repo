import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';
import { PdfService } from '../src/pdf/pdf.service';

/**
 * P8: the PDF engine renders Arabic with a real Arabic font. Chromium draws a missing glyph as an empty box, so the proof is in the file: an embedded font whose name
 * says Arabic, and Arabic letters in the extracted text. Needs Chromium (tools/install/install-chromium.sh) and poppler-utils (pdffonts, pdftotext). Skipped when the
 * engine is not installed, unless REQUIRE_PDF_ENGINE=1 (the CI job pdf-engine), where a missing engine or tool fails.
 */
const run = promisify(execFile);
const required = process.env.REQUIRE_PDF_ENGINE === '1';
const engine = new PdfService().available();
const HTML = '<h1>تقرير حالة المشتريات</h1><p>Report / تقرير 2026</p><table><tr><th>الموقع</th><th>Site</th></tr><tr><td>موقع تجريبي ١٢٣</td><td>S-001</td></tr></table>';

describe('PDF engine, Arabic', () => {
  it('is installed when the CI job requires it', () => {
    if (required) expect(engine).toBe(true);
  });
  it('renders an Arabic page with an embedded Arabic font and Arabic text', async () => {
    if (!engine) return;
    const buf = await new PdfService().renderHtml(HTML, { title: 'تقرير' });
    expect(buf.subarray(0, 4).toString()).toBe('%PDF');
    const dir = await mkdtemp(join(tmpdir(), 'pdf-ar-'));
    try {
      const file = join(dir, 'a.pdf');
      await writeFile(file, buf);
      let fonts = '', text = '';
      try {
        fonts = (await run('pdffonts', [file])).stdout;
        text = (await run('pdftotext', [file, '-'])).stdout;
      } catch (e) {
        if (required) throw e;
        return; // poppler-utils is not installed here
      }
      expect(fonts).toMatch(/Arabic/i);
      expect(fonts).not.toMatch(/Type 3/);
      expect(text).toMatch(/[\u0600-\u06FF\uFB50-\uFDFF\uFE70-\uFEFF]/);
      expect(text).toContain('S-001');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
