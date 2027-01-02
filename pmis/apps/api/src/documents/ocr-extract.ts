import { resolve } from 'node:path';
import { PDFParse } from 'pdf-parse';
import { createWorker } from 'tesseract.js';

/**
 * OCR of a scanned image for the document search index (the second half of N-090, migration 0892). It runs only off the
 * request path, inside the background indexing pass, and only when the OCR/ClamAV connector is enabled in Settings with a passed Test fingerprint.
 * The found text goes through document_ocr_put into document_texts, so global search finds scanned documents.
 * Product documents are English and Arabic, so both languages are loaded; a worker is heavy, so one is created per batch
 * and shared by the batch's files.
 */
export const OCR_MAX_BYTES = 15 * 1024 * 1024;
/** A scanned PDF is read for its first pages only, so one huge scan cannot hold the batch. */
const OCR_PDF_MAX_PAGES = 20;

export const OCR_LANGS = ['eng', 'ara'];

/**
 * Where the worker finds its language data. The eng and ara traineddata (tessdata_best_int, Apache-2.0) are vendored in
 * the repository under apps/api/assets/ocr and ship with the package, so the worker never downloads anything at run
 * time: it is always given a local langPath and a cacheMethod of none, which also stops it from writing a cache.
 * The operator OCR_LANG_PATH infrastructure value, parsed by loadConfig and installed at bootstrap,
 * may point at another local directory holding eng.traineddata.gz and ara.traineddata.gz.
 * When the data cannot be loaded the worker factory rejects and the batch logs a System Log error instead of crashing.
 * No environment path is read (package 30: activation and data come from
 * the package + Settings only). When the data cannot be loaded the worker
 * factory rejects and the batch logs a System Log error instead of crashing.
 */
export function ocrLangPathDefault(): string {
  // src/documents and dist/documents both sit two levels below apps/api
  return resolve(__dirname, '..', '..', 'assets', 'ocr');
}

let configuredLangPath: string | undefined;

/** Bootstrap installs the operator OCR language-data directory (loadConfig); unset keeps the vendored assets. */
export function configureOcrLangPath(path: string | undefined): void {
  configuredLangPath = path && path.trim() !== '' ? path.trim() : undefined;
}

export function ocrWorkerOptions(): { langPath: string; cacheMethod: 'none'; gzip: boolean } {
  return { langPath: configuredLangPath || ocrLangPathDefault(), cacheMethod: 'none', gzip: true };
  return { langPath: ocrLangPathDefault(), cacheMethod: 'none', gzip: true };
}

export type OcrWorker = { recognize: (bytes: Buffer) => Promise<string>; terminate: () => Promise<void> };

async function ocrWorkerCreate(languages: string[] = OCR_LANGS): Promise<OcrWorker> {
  const langs = languages.filter((l) => OCR_LANGS.includes(l));
  if (langs.length === 0) throw new Error('OCR needs at least one packaged language (ara/eng)');
  const worker = await createWorker(langs, undefined, ocrWorkerOptions());
  return {
    recognize: async (bytes: Buffer): Promise<string> => {
      const { data } = await worker.recognize(bytes);
      return (data.text ?? '').replace(/\s+/g, ' ').trim();
    },
    terminate: async (): Promise<void> => { await worker.terminate().catch(() => undefined); },
  };
}

/** The worker factory, replaceable in tests (a real worker loads the language data and is far too heavy for a suite). */
let ocrWorkerFactoryImpl: (languages?: string[]) => Promise<OcrWorker> = ocrWorkerCreate;
export const ocrWorkerFactory = (languages?: string[]): Promise<OcrWorker> => ocrWorkerFactoryImpl(languages);
export function ocrWorkerFactorySet(f: (languages?: string[]) => Promise<OcrWorker>): void { ocrWorkerFactoryImpl = f; }
export function ocrWorkerFactoryReset(): void { ocrWorkerFactoryImpl = ocrWorkerCreate; }

/**
 * Renders the first pages of a scanned PDF to PNG images for the OCR worker. Uses pdf-parse (already the text reader of
 * the index), which renders with pdfjs and its bundled canvas: no new dependency. A PDF that cannot be rendered throws;
 * the caller marks the attempt empty.
 */
export async function pdfPageRenders(bytes: Buffer, maxPages = OCR_PDF_MAX_PAGES, pages?: number[]): Promise<Buffer[]> {
  const parser = new PDFParse({ data: new Uint8Array(bytes) });
  try {
    // `pages` (1-based page numbers) renders just those pages, in page order; the AI document reader uses it for the scanned pages of a PDF.
    const shots = await parser.getScreenshot(pages ? { scale: 2, partial: pages } : { scale: 2, first: maxPages });
    return shots.pages.map((p) => Buffer.from(p.data));
  } finally {
    await parser.destroy().catch(() => undefined);
  }
}
