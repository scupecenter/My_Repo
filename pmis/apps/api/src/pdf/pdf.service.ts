import { execFile } from 'node:child_process';
import { accessSync, constants, existsSync } from 'node:fs';
import { execFile, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Injectable, Logger } from '@nestjs/common';
import { ProblemException } from '../common/problem';

/** Fixed child PATH: the browser subprocess never inherits the operator environment. */
const CHILD_PATH = '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin';

export interface PdfOptions {
  orientation?: 'portrait' | 'landscape';
  /** Shown in the footer next to the page number. */
  title?: string;
  /** Page footer with the title and the page number (default true). */
  footer?: boolean;
}

const CANDIDATES = ['/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable'];
// An admin-entered path is honoured only as one of the standard server locations below, and the
// resolved binary is rebuilt from these constants: a screen value can choose among known Chromium
// installs, never name an arbitrary program for the server to run.
const BINARY_DIRS = ['/usr/bin', '/usr/local/bin', '/snap/bin', '/opt/google/chrome', '/opt/chrome', '/opt/chromium'];
const BINARY_NAMES = ['chromium', 'chromium-browser', 'google-chrome', 'google-chrome-stable', 'chrome', 'chrome-headless-shell', 'headless_shell'];
const TIMEOUT_MS = 30_000;
const MAX_PARALLEL = 2;
const PDF_UNAVAILABLE_DETAIL = 'The PDF engine (Chromium on the server) was not found. A System Admin can enter its path, test it and activate it in Settings > PMO export.';
const PDF_DISABLED_DETAIL = 'The PDF engine is switched off. A System Admin can activate it in Settings > PMO export.';

/**
 * DIRECT-ACT-48: the PDF engine activation an admin sets from the screen (setting pmo_exports,
 * migration 99975). No server environment: enabled is the activate/deactivate switch, path is the
 * admin-entered Chromium binary in a standard server location (null or empty auto-detects the usual paths), and
 * noSandbox is the explicit admin switch that turns the Chromium sandbox off.
 */
export interface PdfEngineConfig {
  enabled?: boolean;
  path?: string | null;
  noSandbox?: boolean;
}

/** The binary a config resolves to, or null: an admin-entered standard location must exist; otherwise the usual paths. */
export const pdfChromiumBinary = (config: PdfEngineConfig = {}, exists: (p: string) => boolean = existsSync): string | null => {
  const own = config.path?.trim();
  if (own) {
    const dir = BINARY_DIRS.find((d) => own.startsWith(`${d}/`));
    const name = dir ? BINARY_NAMES.find((n) => own === `${dir}/${n}`) : undefined;
    if (!dir || !name) return null;
    const resolved = `${dir}/${name}`;
    return exists(resolved) ? resolved : null;
  }
  return CANDIDATES.find((p) => exists(p)) ?? null;
};

/** True only for the explicit admin switch; unset and false keep the sandbox on. */
export const pdfChromiumNoSandbox = (config: PdfEngineConfig = {}): boolean => config.noSandbox === true;

/** The engine fields of the one central setting (pmo_exports, migration 99975), as the doors return them. */
export interface PdfEngineSettings {
  pdf_engine_enabled?: boolean | null;
  pdf_chromium_path?: string | null;
  pdf_no_sandbox?: boolean | null;

/** The one mapping from the central pmo_exports setting to the engine config every PDF consumer passes. */
export const pdfEngineConfigFromSettings = (settings: PdfEngineSettings | null | undefined): PdfEngineConfig => ({
  enabled: settings?.pdf_engine_enabled ?? true,
  path: settings?.pdf_chromium_path ?? null,
  noSandbox: settings?.pdf_no_sandbox ?? false,
});

/** ok: the configured binary is executable. missing: none is (a missing admin-entered path never falls back). disabled: switched off in Settings > PMO export. */
export type PdfHealthWord = 'ok' | 'missing' | 'disabled';

export const pdfHealthWord = (
  config: PdfEngineConfig = {},
  canExecute: (p: string) => boolean = (p) => { try { accessSync(p, constants.X_OK); return true; } catch { return false; } },
): PdfHealthWord => {
  if (config.enabled === false) return 'disabled';
  return pdfChromiumBinary(config, canExecute) ? 'ok' : 'missing';
const PROBE_TIMEOUT_MS = 20_000;
/** One probe result per binary path for the life of the process: a binary that is found but cannot print a page (no sandbox rights, missing libraries) counts as not installed. */
const probed = new Map<string, boolean>();

function printArgs(dir: string, src: string, out: string, noSandbox: string[]): string[] {
  return [
    '--headless=new', '--disable-gpu', '--disable-extensions', '--disable-dev-shm-usage', '--no-first-run', '--hide-scrollbars',
    '--disable-features=Translate,MediaRouter', '--host-resolver-rules=MAP * ~NOTFOUND', '--no-pdf-header-footer', '--run-all-compositor-stages-before-draw',
    `--user-data-dir=${join(dir, 'profile')}`, `--print-to-pdf=${out}`, ...noSandbox, `file://${src}`,
  ];

/** Prints a one-line page with the binary; true only when a PDF comes out. */
function probeBinary(bin: string): boolean {
  const dir = mkdtempSync(join(tmpdir(), 'pmis-pdfprobe-'));
  try {
    const src = join(dir, 'in.html');
    const out = join(dir, 'out.pdf');
    writeFileSync(src, '<!doctype html><html><body>probe</body></html>', 'utf8');
    const r = spawnSync(bin, printArgs(dir, src, out, pdfChromiumNoSandbox() ? ['--no-sandbox'] : []), { timeout: PROBE_TIMEOUT_MS, killSignal: 'SIGKILL', env: { PATH: process.env.PATH ?? '', HOME: dir }, stdio: 'ignore' });
    if (r.error || r.status !== 0) return false;
    try { return readFileSync(out).subarray(0, 4).toString() === '%PDF'; } catch { return false; }
  } catch {
    return false;
  } finally {
    rmSync(dir, { recursive: true, force: true });


function probeBinary(bin: string, noSandbox: string[]): boolean {
    const r = spawnSync(bin, printArgs(dir, src, out, noSandbox), { timeout: PROBE_TIMEOUT_MS, killSignal: 'SIGKILL', env: { PATH: process.env.PATH ?? '', HOME: dir }, stdio: 'ignore' });
export const PDF_UNAVAILABLE_DETAIL = 'The PDF engine (Chromium on the server) is not installed. A System Admin can install it with tools/install/install-chromium.sh.';

export const escapeHtml = (v: unknown): string => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string);

/**
 * PDF engine option B (Report Center, spec docs/plans/2026-11-28-report-center.md): Chromium on the server turns an HTML page into an A4 PDF. No library is added:
 * the browser that is installed on the host is started headless for one file and exits. The page runs with no network (its content policy allows only inline
 * style, and host names do not resolve), no script, a throw-away profile folder that is removed afterwards, a 30 second limit, and at most two renders at once.
 * The binary is the admin-entered path from Settings > PMO export or the first of the usual paths;
 * no server environment is read. The Chromium sandbox stays on by default; only the explicit admin
 * switch in the same settings turns it off (for a host that runs the API as root, where Chromium
 * refuses to start sandboxed), and that choice is logged as a warning on the first render.
 */

const PDF_NO_SANDBOX_WARNING =
  'The PDF engine sandbox is switched off in Settings > PMO export: Chromium renders PDFs without its sandbox. Keep this only on a host that runs the API as root; switch it back on everywhere else.';
/** True only for the explicit opt-in value '1'; unset, '0' and every other value keep the sandbox on. */
export const pdfChromiumNoSandbox = (env: NodeJS.ProcessEnv = process.env): boolean => env.PDF_CHROMIUM_NO_SANDBOX === '1';

export const PDF_NO_SANDBOX_WARNING =
  'PDF_CHROMIUM_NO_SANDBOX=1: Chromium renders PDFs without its sandbox. Keep this only on a host that runs the API as root; remove it everywhere else.';

@Injectable()
export class PdfService {
  private running = 0;
  private warnedNoSandbox = false;
  private waiting: (() => void)[] = [];

  /** The browser binary for a config, or null when none is found. */
  binary(config: PdfEngineConfig = {}): string | null {
    return pdfChromiumBinary(config);
  /** The browser binary, or null when none is installed or the one found cannot print a page (probed once per process). */
  binary(): string | null {
    const own = process.env.PDF_CHROMIUM_PATH?.trim();
    const found = own ? (existsSync(own) ? own : null) : (CANDIDATES.find((p) => existsSync(p)) ?? null);
    if (!found) return null;
    let ok = probed.get(found);
    if (ok === undefined) { ok = probeBinary(found); probed.set(found, ok); }
    return ok ? found : null;
    if (ok === undefined) { ok = probeBinary(found, this.noSandboxArgs()); probed.set(found, ok); }
  }

  available(config: PdfEngineConfig = {}): boolean {
    return config.enabled !== false && this.binary(config) !== null;
  }

  /** `html` is a complete document body fragment or page; it is wrapped with the page rules, the content policy and the footer. */
  async renderHtml(html: string, opts: PdfOptions = {}, config: PdfEngineConfig = {}): Promise<Buffer> {
    if (config.enabled === false) throw new ProblemException(503, 'internal_error', { detail: PDF_DISABLED_DETAIL });
    const bin = this.binary(config);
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
        `--user-data-dir=${join(dir, 'profile')}`, `--print-to-pdf=${out}`, ...(this.noSandboxArgs(config)), `file://${src}`,
      ];
      const args = printArgs(dir, src, out, this.noSandboxArgs());
      await new Promise<void>((resolve, reject) => {
        execFile(bin, args, { timeout: TIMEOUT_MS, killSignal: 'SIGKILL', env: { PATH: CHILD_PATH, HOME: dir } }, (err) => (err ? reject(err) : resolve()));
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

  /** A PNG picture of the same page, made by the same engine and with the same limits. `height` is the picture height in pixels (600 to 8000). */
  async renderPng(html: string, opts: PdfOptions & { height?: number } = {}, config: PdfEngineConfig = {}): Promise<Buffer> {
    if (config.enabled === false) throw new ProblemException(503, 'internal_error', { detail: PDF_DISABLED_DETAIL });
    const bin = this.binary(config);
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
        `--window-size=1240,${h}`, `--user-data-dir=${join(dir, 'profile')}`, `--screenshot=${out}`, ...(this.noSandboxArgs(config)), `file://${src}`,
      ];
      await new Promise<void>((resolve, reject) => {
        execFile(bin, args, { timeout: TIMEOUT_MS, killSignal: 'SIGKILL', env: { PATH: CHILD_PATH, HOME: dir } }, (err) => (err ? reject(err) : resolve()));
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

  /** A PNG picture of the same page (the report sheet), made by the same engine and with the same limits. `height` is the picture height in pixels (600 to 8000). */
  async renderPng(html: string, opts: PdfOptions & { height?: number } = {}): Promise<Buffer> {
    const bin = this.binary();
        `--window-size=1240,${h}`, `--user-data-dir=${join(dir, 'profile')}`, `--screenshot=${out}`, ...(this.noSandboxArgs()), `file://${src}`,
        execFile(bin, args, { timeout: TIMEOUT_MS, killSignal: 'SIGKILL', env: { PATH: process.env.PATH ?? '', HOME: dir } }, (err) => (err ? reject(err) : resolve()));
      const buf = await readFile(out).catch((err: unknown) => { this.logger.warn(`[p1] swallowed error in pdf.service.ts: ${err instanceof Error ? err.name : 'unknown'}`); return null; });

  private readonly logger = new Logger('PdfService');

  private noSandboxArgs(config: PdfEngineConfig): string[] {
    if (!pdfChromiumNoSandbox(config)) return [];
    if (!this.warnedNoSandbox) {
      this.warnedNoSandbox = true;
      this.logger.warn(PDF_NO_SANDBOX_WARNING);
    }
    return ['--no-sandbox'];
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
