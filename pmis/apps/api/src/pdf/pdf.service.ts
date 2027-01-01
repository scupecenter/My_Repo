import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Injectable, Logger } from '@nestjs/common';
import { ProblemException } from '../common/problem';

export interface PdfOptions {
  orientation?: 'portrait' | 'landscape';
  /** Shown in the footer next to the page number. */
  title?: string;
  /** Page footer with the title and the page number (default true). */
  footer?: boolean;
}

const CANDIDATES = ['/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable'];
const TIMEOUT_MS = 30_000;
const MAX_PARALLEL = 2;
export const PDF_UNAVAILABLE_DETAIL = 'The PDF engine (Chromium on the server) is not installed. A System Admin can install it with tools/install/install-chromium.sh.';

export const escapeHtml = (v: unknown): string => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string);

/**
 * PDF engine option B (Report Center, spec docs/plans/2026-11-28-report-center.md): Chromium on the server turns an HTML page into an A4 PDF. No library is added:
 * the browser that is installed on the host is started headless for one file and exits. The page runs with no network (its content policy allows only inline
 * style, and host names do not resolve), no script, a throw-away profile folder that is removed afterwards, a 30 second limit, and at most two renders at once.
 * The binary is PDF_CHROMIUM_PATH or the first of the usual paths. The Chromium sandbox stays on by default;
 * only an explicit PDF_CHROMIUM_NO_SANDBOX=1 turns it off (for a host that runs the API as root, where Chromium
 * refuses to start sandboxed), and that choice is logged as a warning on the first render.
 */

/** True only for the explicit opt-in value '1'; unset, '0' and every other value keep the sandbox on. */
export const pdfChromiumNoSandbox = (env: NodeJS.ProcessEnv = process.env): boolean => env.PDF_CHROMIUM_NO_SANDBOX === '1';

export const PDF_NO_SANDBOX_WARNING =
  'PDF_CHROMIUM_NO_SANDBOX=1: Chromium renders PDFs without its sandbox. Keep this only on a host that runs the API as root; remove it everywhere else.';

@Injectable()
export class PdfService {
  private running = 0;
  private warnedNoSandbox = false;
  private waiting: (() => void)[] = [];

  /** The browser binary, or null when none is installed. */
  binary(): string | null {
    const own = process.env.PDF_CHROMIUM_PATH?.trim();
    if (own) return existsSync(own) ? own : null;
    return CANDIDATES.find((p) => existsSync(p)) ?? null;
  }

  available(): boolean {
    return this.binary() !== null;
  }

  /** `html` is a complete document body fragment or page; it is wrapped with the page rules, the content policy and the footer. */
  async renderHtml(html: string, opts: PdfOptions = {}): Promise<Buffer> {
    const bin = this.binary();
    if (!bin) throw new ProblemException(503, 'internal_error', { detail: PDF_UNAVAILABLE_DETAIL });
    await this.slot();
    const dir = await mkdtemp(join(tmpdir(), 'pmis-pdf-'));
    try {
      const src = join(dir, 'in.html');
      const out = join(dir, 'out.pdf');
      await writeFile(src, this.wrap(html, opts), 'utf8');
      const args = [
        '--headless=new', '--disable-gpu', '--disable-extensions', '--disable-dev-shm-usage', '--no-first-run', '--hide-scrollbars',
        '--disable-features=Translate,MediaRouter', '--host-resolver-rules=MAP * ~NOTFOUND', '--no-pdf-header-footer', '--run-all-compositor-stages-before-draw',
        `--user-data-dir=${join(dir, 'profile')}`, `--print-to-pdf=${out}`, ...(this.noSandboxArgs()), `file://${src}`,
      ];
      await new Promise<void>((resolve, reject) => {
        execFile(bin, args, { timeout: TIMEOUT_MS, killSignal: 'SIGKILL', env: { PATH: process.env.PATH ?? '', HOME: dir } }, (err) => (err ? reject(err) : resolve()));
      }).catch(() => {
        throw new ProblemException(502, 'internal_error', { detail: 'The PDF engine could not render this report.' });
      });
      const buf = await readFile(out).catch(() => null);
      if (!buf || buf.subarray(0, 4).toString() !== '%PDF') throw new ProblemException(502, 'internal_error', { detail: 'The PDF engine could not render this report.' });
      return buf;
    } finally {
      await rm(dir, { recursive: true, force: true });
      this.release();
    }
  }

  /** A PNG picture of the same page (the report sheet), made by the same engine and with the same limits. `height` is the picture height in pixels (600 to 8000). */
  async renderPng(html: string, opts: PdfOptions & { height?: number } = {}): Promise<Buffer> {
    const bin = this.binary();
    if (!bin) throw new ProblemException(503, 'internal_error', { detail: PDF_UNAVAILABLE_DETAIL });
    await this.slot();
    const dir = await mkdtemp(join(tmpdir(), 'pmis-png-'));
    try {
      const src = join(dir, 'in.html');
      const out = join(dir, 'out.png');
      await writeFile(src, this.wrap(html, { ...opts, footer: false }), 'utf8');
      const h = Math.min(8000, Math.max(600, Math.round(opts.height ?? 1200)));
      const args = [
        '--headless=new', '--disable-gpu', '--disable-extensions', '--disable-dev-shm-usage', '--no-first-run', '--hide-scrollbars',
        '--disable-features=Translate,MediaRouter', '--host-resolver-rules=MAP * ~NOTFOUND', '--run-all-compositor-stages-before-draw',
        `--window-size=1240,${h}`, `--user-data-dir=${join(dir, 'profile')}`, `--screenshot=${out}`, ...(process.env.PDF_CHROMIUM_NO_SANDBOX === '1' ? ['--no-sandbox'] : []), `file://${src}`,
      ];
      await new Promise<void>((resolve, reject) => {
        execFile(bin, args, { timeout: TIMEOUT_MS, killSignal: 'SIGKILL', env: { PATH: process.env.PATH ?? '', HOME: dir } }, (err) => (err ? reject(err) : resolve()));
      }).catch(() => {
        throw new ProblemException(502, 'internal_error', { detail: 'The picture engine could not render this report.' });
      });
      const buf = await readFile(out).catch(() => null);
      if (!buf || buf.subarray(1, 4).toString() !== 'PNG') throw new ProblemException(502, 'internal_error', { detail: 'The picture engine could not render this report.' });
      return buf;
    } finally {
      await rm(dir, { recursive: true, force: true });
      this.release();
    }
  }

  private readonly logger = new Logger('PdfService');

  private noSandboxArgs(): string[] {
    if (!pdfChromiumNoSandbox()) return [];
    if (!this.warnedNoSandbox) {
      this.warnedNoSandbox = true;
      this.logger.warn(PDF_NO_SANDBOX_WARNING);
    }
    return ['--no-sandbox'];
  }

  /** A PNG picture of the same page (the report sheet), made by the same engine and with the same limits. `height` is the picture height in pixels (600 to 8000). */
  async renderPng(html: string, opts: PdfOptions & { height?: number } = {}): Promise<Buffer> {
    const bin = this.binary();
    if (!bin) throw new ProblemException(503, 'internal_error', { detail: PDF_UNAVAILABLE_DETAIL });
    await this.slot();
    const dir = await mkdtemp(join(tmpdir(), 'pmis-png-'));
    try {
      const src = join(dir, 'in.html');
      const out = join(dir, 'out.png');
      await writeFile(src, this.wrap(html, { ...opts, footer: false }), 'utf8');
      const h = Math.min(8000, Math.max(600, Math.round(opts.height ?? 1200)));
      const args = [
        '--headless=new', '--disable-gpu', '--disable-extensions', '--disable-dev-shm-usage', '--no-first-run', '--hide-scrollbars',
        '--disable-features=Translate,MediaRouter', '--host-resolver-rules=MAP * ~NOTFOUND', '--run-all-compositor-stages-before-draw',
        `--window-size=1240,${h}`, `--user-data-dir=${join(dir, 'profile')}`, `--screenshot=${out}`, ...this.noSandboxArgs(), `file://${src}`,
      ];
      await new Promise<void>((resolve, reject) => {
        execFile(bin, args, { timeout: TIMEOUT_MS, killSignal: 'SIGKILL', env: { PATH: process.env.PATH ?? '', HOME: dir } }, (err) => (err ? reject(err) : resolve()));
      }).catch(() => {
        throw new ProblemException(502, 'internal_error', { detail: 'The picture engine could not render this report.' });
      });
      const buf = await readFile(out).catch((err: unknown) => { this.logger.warn('[p1] pdf.service.ts operation failed:', err instanceof Error ? err.name : 'unknown'); return null; });
      if (!buf || buf.subarray(1, 4).toString() !== 'PNG') throw new ProblemException(502, 'internal_error', { detail: 'The picture engine could not render this report.' });
      return buf;
    } finally {
      await rm(dir, { recursive: true, force: true });
      this.release();
    }
  }

  private wrap(body: string, opts: PdfOptions): string {
    const size = opts.orientation === 'landscape' ? 'A4 landscape' : 'A4';
    const footer = opts.footer === false ? '' : `@bottom-center { content: ${JSON.stringify(`${opts.title ?? ''}  |  `)} counter(page) " / " counter(pages); font: 9px sans-serif; color: #555; }`;
    return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:">`
      + `<style>@page { size: ${size}; margin: 14mm 12mm 16mm; ${footer} } body { font: 11px/1.4 "Noto Sans Arabic", "Noto Sans", "DejaVu Sans", sans-serif; color: #111; }`
      + ` table { width: 100%; border-collapse: collapse; } th, td { border-bottom: 1px solid #ccc; padding: 3px 5px; text-align: start; } th { background: #f1f1f1; } h1 { font-size: 16px; margin: 0 0 4px; }</style></head><body>${body}</body></html>`;
  }

  private slot(): Promise<void> {
    if (this.running < MAX_PARALLEL) { this.running++; return Promise.resolve(); }
    return new Promise((resolve) => this.waiting.push(() => { this.running++; resolve(); }));
  }

  private release(): void {
    this.running--;
    this.waiting.shift()?.();
  }
}
