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
export const OCR_TIMEOUT_MS = 90_000;
/** A scanned PDF is read for its first pages only, so one huge scan cannot hold the batch. */
export const OCR_PDF_MAX_PAGES = 20;

export type OcrWorker = { recognize: (bytes: Buffer) => Promise<string>; terminate: () => Promise<void> };

export async function ocrWorkerCreate(): Promise<OcrWorker> {
  const worker = await createWorker(['eng', 'ara']);
  return {
    recognize: async (bytes: Buffer): Promise<string> => {
      const { data } = await worker.recognize(bytes);
      return (data.text ?? '').replace(/\s+/g, ' ').trim();
    },
    terminate: async (): Promise<void> => { await worker.terminate().catch(() => undefined); },
  };
}

/** The worker factory, replaceable in tests (a real worker loads the language data and is far too heavy for a suite). */
export let ocrWorkerFactory: () => Promise<OcrWorker> = ocrWorkerCreate;
export function ocrWorkerFactorySet(f: () => Promise<OcrWorker>): void { ocrWorkerFactory = f; }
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
