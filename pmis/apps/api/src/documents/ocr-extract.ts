import { readEnvWithFallback } from '../config/env-fallback';
import { resolve } from 'node:path';
import { PDFParse } from 'pdf-parse';
import { createWorker } from 'tesseract.js';

/**
 * OCR of a scanned image for the document search index (the second half of N-090, migration 0892). It runs only off the
 * request path, inside the background indexing pass, and only when the System Admin switch documents.ocr_enabled is on.
 * The found text goes through document_ocr_put into document_texts, so global search finds scanned documents.
 * Product documents are English and Arabic, so both languages are loaded; a worker is heavy, so one is created per batch
 * and shared by the batch's files.
 */
export const OCR_MAX_BYTES = 15 * 1024 * 1024;
/** The longest wait for one recognize() call; a call that takes longer is given up (the file is marked empty and the worker is replaced). */
export const OCR_TIMEOUT_MS = 60_000;
/** A scanned PDF is read for its first pages only, so one huge scan cannot hold the batch. */
export const OCR_PDF_MAX_PAGES = 20;

export const OCR_LANGS = ['eng', 'ara'];

/** The language list of the OCR options (migration 1471), for example "ara+eng", as the list the worker takes. Only the languages whose data ships with the package. */
export function ocrLangsFrom(setting: string | null | undefined): string[] {
  const wanted = (setting ?? '').split('+').filter((l) => OCR_LANGS.includes(l));
  return wanted.length > 0 ? [...new Set(wanted)] : OCR_LANGS;
}

/** What the pass reads: a PDF, or a raster image (not svg, gif or webp), by content type or by file name. */
export type OcrKind = 'pdf' | 'image';
export function ocrKindOf(name: string, mime: string): OcrKind | null {
  const n = name.toLowerCase();
  if (mime === 'application/pdf' || n.endsWith('.pdf')) return 'pdf';
  if (mime.startsWith('image/') && mime !== 'image/svg+xml' && mime !== 'image/gif' && mime !== 'image/webp') return 'image';
  if (['.png', '.jpg', '.jpeg', '.tif', '.tiff', '.bmp'].some((e) => n.endsWith(e))) return 'image';
  return null;
}

/**
 * Where the worker finds its language data. The eng and ara traineddata (tessdata_best_int, Apache-2.0) are vendored in
 * the repository under apps/api/assets/ocr and ship with the package, so the worker never downloads anything at run
 * time: it is always given a local langPath and a cacheMethod of none, which also stops it from writing a cache.
 * SHAM_OCR_LANG_PATH may point at another local directory holding eng.traineddata.gz and ara.traineddata.gz.
 * When the data cannot be loaded the worker factory rejects and the batch logs a System Log error instead of crashing.
 */
export function ocrLangPathDefault(): string {
  // src/documents and dist/documents both sit two levels below apps/api
  return resolve(__dirname, '..', '..', 'assets', 'ocr');
}

export function ocrWorkerOptions(): { langPath: string; cacheMethod: 'none'; gzip: boolean } {
  const langPath = readEnvWithFallback('SHAM_OCR_LANG_PATH', 'PMIS_OCR_LANG_PATH')?.trim() || ocrLangPathDefault();
  return { langPath, cacheMethod: 'none', gzip: true };
}

export type OcrWorker = { recognize: (bytes: Buffer) => Promise<string>; terminate: () => Promise<void> };

/** Gives up on a promise after ms: the caller gets a rejection named OcrTimeout (the worker is then replaced, because it may still be busy). */
export function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  let t: NodeJS.Timeout | undefined;
  const limit = new Promise<never>((_, reject) => { t = setTimeout(() => reject(Object.assign(new Error('OCR timeout'), { name: 'OcrTimeout' })), ms); });
  return Promise.race([p, limit]).finally(() => { if (t) clearTimeout(t); });
}

export async function ocrWorkerCreate(langs: string[] = OCR_LANGS): Promise<OcrWorker> {
  const worker = await createWorker(langs, undefined, ocrWorkerOptions());
  return {
    recognize: async (bytes: Buffer): Promise<string> => {
      const { data } = await withTimeout(worker.recognize(bytes), OCR_TIMEOUT_MS);
      return (data.text ?? '').replace(/\s+/g, ' ').trim();
    },
    terminate: async (): Promise<void> => { await worker.terminate().catch(() => undefined); },
  };
}

/** The worker factory, replaceable in tests (a real worker loads the language data and is far too heavy for a suite). */
export let ocrWorkerFactory: (langs?: string[]) => Promise<OcrWorker> = ocrWorkerCreate;
export function ocrWorkerFactorySet(f: (langs?: string[]) => Promise<OcrWorker>): void { ocrWorkerFactory = f; }
export function ocrWorkerFactoryReset(): void { ocrWorkerFactory = ocrWorkerCreate; }

/**
 * Renders the first pages of a scanned PDF to PNG images for the OCR worker. Uses pdf-parse (already the text reader of
 * the index), which renders with pdfjs and its bundled canvas: no new dependency. A PDF that cannot be rendered throws;
 * the caller marks the attempt empty.
 */
export async function pdfPageRenders(bytes: Buffer, maxPages = OCR_PDF_MAX_PAGES): Promise<Buffer[]> {
  const parser = new PDFParse({ data: new Uint8Array(bytes) });
  try {
    const shots = await parser.getScreenshot({ scale: 2, first: maxPages });
    return shots.pages.map((p) => Buffer.from(p.data));
  } finally {
    await parser.destroy().catch(() => undefined);
  }
}
