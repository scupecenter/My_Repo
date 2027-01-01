import { Logger } from "@nestjs/common";
import { PDFParse } from "pdf-parse";
import { pdfPageRenders } from "../documents/ocr-extract";
import { EXTRACT_TIMEOUT_MS, withTimeout } from "../documents/text-extract";
import { loadSharp } from "../common/thumbs";

/**
 * PDF reading for the AI document reader (feature doc_pdf, migration 9733). It reuses the two readers the document index
 * already has: pdf-parse for the text of each page (documents/text-extract.ts) and its page renderer (pdfPageRenders in
 * documents/ocr-extract.ts) for pages that carry no text, which go to the same vision path as a photo. Nothing is stored:
 * the bytes live in memory for the one call.
 */
export const PDF_MAX_PAGES = 50;
/** A page with fewer visible characters than this is treated as a scan and sent as an image. */
const PDF_SCAN_MAX_CHARS = 20;
/** Longest extracted text sent to the model (characters); a longer file is cut and the prompt says so. */
const PDF_TEXT_MAX_CHARS = 120_000;
/** Largest total of page images (base64 characters) one call carries. */
const PDF_IMAGES_MAX_BASE64 = 24_000_000;
/** The scanned page images are re-encoded to JPEG at this width and quality to keep the call small. */
const IMAGE_WIDTH = 1600;
const IMAGE_QUALITY = 70;

const log = new Logger("AiPdf");

export class PdfReadError extends Error {
  constructor(public readonly code: "not_pdf" | "too_many_pages" | "unreadable" | "images_too_large", message: string) {
    super(message);
  }
}

export interface PdfPage {
  num: number;
  text: string;
}
export interface PdfPages {
  total: number;
  pages: PdfPage[];
  /** Page numbers with no usable text (to be read as images). */
  scanned: number[];
}

/** True when the bytes start like a PDF (the %PDF- marker within the first kilobyte). */
export function looksLikePdf(bytes: Buffer): boolean {
  return bytes.subarray(0, 1024).toString("latin1").includes("%PDF-");
}

const visibleChars = (t: string): number => t.replace(/-- \d+ of \d+ --/g, "").replace(/\s+/g, "").length;

/** The text of each page and which pages are scans. Throws PdfReadError for a file that is not a PDF, is damaged or locked, or has more than PDF_MAX_PAGES pages. */
export async function readPdfPages(bytes: Buffer): Promise<PdfPages> {
  if (!looksLikePdf(bytes)) throw new PdfReadError("not_pdf", "The file is not a PDF.");
  const parser = new PDFParse({ data: new Uint8Array(bytes) });
  try {
    // one page more than the cap is enough to learn that the file is over it
    const r = await withTimeout(parser.getText({ first: PDF_MAX_PAGES + 1 }), EXTRACT_TIMEOUT_MS);
    if (r.total > PDF_MAX_PAGES) throw new PdfReadError("too_many_pages", `The PDF has more than ${PDF_MAX_PAGES} pages.`);
    const pages = r.pages.map((p) => ({ num: p.num, text: p.text.replace(/-- \d+ of \d+ --/g, " ").replace(/[ \t]+/g, " ").trim() }));
    if (!pages.length) throw new PdfReadError("unreadable", "The PDF has no pages.");
    return { total: r.total, pages, scanned: pages.filter((p) => visibleChars(p.text) < PDF_SCAN_MAX_CHARS).map((p) => p.num) };
  } catch (e) {
    if (e instanceof PdfReadError) throw e;
    throw new PdfReadError("unreadable", "The PDF could not be read (it may be damaged or password protected).");
  } finally {
    await parser.destroy().catch((err: unknown) => log.warn(`pdf parser destroy failed: ${err instanceof Error ? err.name : "unknown"}`));
  }
}

export interface PageImage {
  page: number;
  mime: "image/jpeg" | "image/png";
  data_base64: string;
}

/** The given pages (1-based) as JPEG images for the vision path, in page order. */
export async function renderPdfPages(bytes: Buffer, pages: number[]): Promise<PageImage[]> {
  if (!pages.length) return [];
  const sorted = [...pages].sort((a, b) => a - b);
  let shots: Buffer[];
  try {
    shots = await withTimeout(pdfPageRenders(bytes, PDF_MAX_PAGES, sorted), EXTRACT_TIMEOUT_MS * 2);
  } catch {
    throw new PdfReadError("unreadable", "A scanned page of the PDF could not be read.");
  }
  const sharp = await loadSharp();
  const out: PageImage[] = [];
  let total = 0;
  for (let i = 0; i < shots.length; i++) {
    // the gallery's lazy sharp loader: where sharp cannot load, the page goes as the renderer's PNG (the size cap below still applies)
    const jpeg = sharp ? await sharp(shots[i]!).resize({ width: IMAGE_WIDTH, withoutEnlargement: true }).flatten({ background: "#ffffff" }).jpeg({ quality: IMAGE_QUALITY }).toBuffer() : null;
    const b64 = (jpeg ?? shots[i]!).toString("base64");
    total += b64.length;
    if (total > PDF_IMAGES_MAX_BASE64) throw new PdfReadError("images_too_large", "The scanned pages are too large to read in one call; send fewer pages.");
    out.push({ page: sorted[i]!, mime: jpeg ? "image/jpeg" : "image/png", data_base64: b64 });
  }
  return out;
}

/** The page-tagged text block of a prompt, cut at PDF_TEXT_MAX_CHARS; `cut` tells the prompt that text was left out. */
export function pageTextBlock(pages: PdfPage[]): { text: string; cut: boolean } {
  let used = 0;
  let cut = false;
  const parts: string[] = [];
  for (const p of pages) {
    if (!p.text) continue;
    const room = PDF_TEXT_MAX_CHARS - used;
    if (room <= 0) { cut = true; break; }
    const t = p.text.length > room ? p.text.slice(0, room) : p.text;
    if (t.length < p.text.length) cut = true;
    parts.push(`[Page ${p.num}]\n${t}`);
    used += t.length;
  }
  return { text: parts.join("\n\n"), cut };
}
