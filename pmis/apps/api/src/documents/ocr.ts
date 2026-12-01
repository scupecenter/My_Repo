import { execFile } from 'node:child_process';
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

/**
 * ENG-14: OCR of scanned documents. This module only reads text out of bytes; it is not wired to any job or setting yet (the wiring waits for the owner's
 * approval of the process item). It runs the two external programs with execFile (no shell, fixed arguments), a timeout and an output cap, in a private
 * temporary directory that is always removed. It never throws: a failure is a status, as in text-extract.ts.
 */
export type OcrConfig = {
  /** Tesseract language list, for example "ara+eng". */
  langs: string;
  /** Pages read from a PDF (the first N). */
  maxPages: number;
  /** Largest file read (bytes). */
  maxBytes: number;
  /** Longest wait for one program call (ms). */
  timeoutMs: number;
  /** Resolution a PDF page is drawn at before reading. */
  dpi: number;
};

export const OCR_DEFAULTS: OcrConfig = { langs: 'ara+eng', maxPages: 20, maxBytes: 25 * 1024 * 1024, timeoutMs: 60_000, dpi: 200 };
export type OcrStatus = 'ocr' | 'empty' | 'unsupported' | 'too_large' | 'failed';
export type OcrResult = { status: OcrStatus; text: string; pages: number };
export type OcrExec = (cmd: string, args: string[], opts: { timeoutMs: number }) => Promise<{ stdout: string }>;

const run = promisify(execFile);
const realExec: OcrExec = async (cmd, args, { timeoutMs }) => {
  const r = await run(cmd, args, { timeout: timeoutMs, maxBuffer: 16 * 1024 * 1024, windowsHide: true });
  return { stdout: String(r.stdout) };
};

const IMAGE_EXT = ['.png', '.jpg', '.jpeg', '.tif', '.tiff', '.bmp'];
const LANGS_RE = /^[a-z][a-z_]{1,15}(\+[a-z][a-z_]{1,15}){0,3}$/;

export type OcrKind = 'pdf' | 'image';
export function ocrKindOf(name: string, mime: string): OcrKind | null {
  const n = name.toLowerCase();
  if (mime === 'application/pdf' || n.endsWith('.pdf')) return 'pdf';
  if (mime.startsWith('image/') && mime !== 'image/svg+xml' && mime !== 'image/gif' && mime !== 'image/webp') return 'image';
  if (IMAGE_EXT.some((e) => n.endsWith(e))) return 'image';
  return null;
}

/** Same normalisation as the text indexer, so search and index agree. */
const norm = (t: string): string => t.replace(/\s+/g, ' ').trim();

/** Clamp a stored setting to a safe value; an unknown language list falls back to the default. */
export function ocrConfigFrom(raw: Partial<OcrConfig> | null | undefined): OcrConfig {
  const c = raw ?? {};
  const int = (v: unknown, lo: number, hi: number, d: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, Math.trunc(v))) : d);
  return {
    langs: typeof c.langs === 'string' && LANGS_RE.test(c.langs) ? c.langs : OCR_DEFAULTS.langs,
    maxPages: int(c.maxPages, 1, 100, OCR_DEFAULTS.maxPages),
    maxBytes: int(c.maxBytes, 1024, 100 * 1024 * 1024, OCR_DEFAULTS.maxBytes),
    timeoutMs: int(c.timeoutMs, 5_000, 300_000, OCR_DEFAULTS.timeoutMs),
    dpi: int(c.dpi, 100, 300, OCR_DEFAULTS.dpi),
  };
}

/** Text of one scanned PDF or image. Never throws. */
export async function ocrBytes(bytes: Buffer, name: string, mime: string, config: Partial<OcrConfig> = {}, exec: OcrExec = realExec): Promise<OcrResult> {
  const cfg = ocrConfigFrom(config);
  const kind = ocrKindOf(name, mime);
  if (!kind) return { status: 'unsupported', text: '', pages: 0 };
  if (bytes.length > cfg.maxBytes) return { status: 'too_large', text: '', pages: 0 };
  let dir = '';
  try {
    dir = await mkdtemp(join(tmpdir(), 'pmis-ocr-'));
    const inPath = join(dir, kind === 'pdf' ? 'in.pdf' : 'in.img');
    await writeFile(inPath, bytes, { mode: 0o600 });
    let images: string[];
    if (kind === 'pdf') {
      await exec('pdftoppm', ['-r', String(cfg.dpi), '-f', '1', '-l', String(cfg.maxPages), '-png', inPath, join(dir, 'p')], { timeoutMs: cfg.timeoutMs });
      images = (await readdir(dir)).filter((f) => /^p-\d+\.png$/.test(f)).sort().map((f) => join(dir, f));
    } else {
      images = [inPath];
    }
    if (images.length === 0) return { status: 'empty', text: '', pages: 0 };
    const parts: string[] = [];
    for (const img of images) {
      const r = await exec('tesseract', [img, 'stdout', '-l', cfg.langs, '--psm', '3'], { timeoutMs: cfg.timeoutMs });
      parts.push(r.stdout);
    }
    const text = norm(parts.join(' '));
    return text ? { status: 'ocr', text, pages: images.length } : { status: 'empty', text: '', pages: images.length };
  } catch {
    return { status: 'failed', text: '', pages: 0 };
  } finally {
    if (dir) await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}
