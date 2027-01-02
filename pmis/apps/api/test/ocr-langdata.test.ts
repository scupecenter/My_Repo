import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { OCR_LANGS, configureOcrLangPath, ocrLangPathDefault, ocrWorkerOptions } from '../src/documents/ocr-extract';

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
    configureOcrLangPath(undefined);
    try {
      expect(ocrWorkerOptions()).toEqual({ langPath: ocrLangPathDefault(), cacheMethod: 'none', gzip: true });
      configureOcrLangPath(' /opt/ocr ');
      expect(ocrWorkerOptions().langPath).toBe('/opt/ocr');
      process.env.SHAM_OCR_LANG_PATH = ' /opt/ocr ';
      // Package 30: zero env in the activation/data path; the packaged data always wins.
      expect(ocrWorkerOptions().langPath).toBe(ocrLangPathDefault());
    } finally {
      configureOcrLangPath(undefined);
    }
  });
});
