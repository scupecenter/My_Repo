import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { OCR_LANGS, ocrLangPathDefault, ocrWorkerOptions } from '../src/documents/ocr-extract';

/** The OCR language data is vendored in the package: the worker never downloads it at run time. */
describe('OCR language data is vendored', () => {
  it('ships eng and ara traineddata as readable gzip files', () => {
    for (const l of OCR_LANGS) {
      const f = join(ocrLangPathDefault(), `${l}.traineddata.gz`);
      expect(existsSync(f)).toBe(true);
      expect(gunzipSync(readFileSync(f)).length).toBeGreaterThan(1_000_000);
    }
  });
  it('points the worker at the local folder with no cache and no download', () => {
    const saved = process.env.SHAM_OCR_LANG_PATH;
    delete process.env.SHAM_OCR_LANG_PATH;
    try {
      expect(ocrWorkerOptions()).toEqual({ langPath: ocrLangPathDefault(), cacheMethod: 'none', gzip: true });
      process.env.SHAM_OCR_LANG_PATH = ' /opt/ocr ';
      // Package 30: zero env in the activation/data path; the packaged data always wins.
      expect(ocrWorkerOptions().langPath).toBe(ocrLangPathDefault());
    } finally {
      if (saved === undefined) delete process.env.SHAM_OCR_LANG_PATH; else process.env.SHAM_OCR_LANG_PATH = saved;
    }
  });
});
