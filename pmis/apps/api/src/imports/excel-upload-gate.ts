import { ProblemException } from '../common/problem';
import { ClamdScanner, ScannerUnavailable, type Scanner } from '../documents/clamav';
import { excelSecuritySettings, type ExcelSecuritySettings } from './excel-security';

/**
 * The Excel upload gate (item 7, Ahmed 2026-12-16): every Excel upload passes the existing virus
 * scanner (clamd, the same scanner document storage uses) and a per-person rate limit before the
 * guard, the worker probe or any parser touches it. Previously only stored documents were scanned;
 * a workbook that was parsed and staged without ever being stored bypassed the scanner entirely.
 *
 * Scanner behaviour follows the Excel security settings: required + fail_closed refuses when clamd
 * is unreachable (and, in production, when no scanner is configured at all); fail_open lets the file
 * through flagged `pending_rescan` for the existing nightly rescan. Outside production a scanner
 * that is switched off is reported as `scanner_off`, matching document storage today.
 */
export type ScanStatus = 'clean' | 'pending_rescan' | 'not_required' | 'scanner_off';

export interface ExcelGateVerdict {
  scan_status: ScanStatus;
  signature?: string;
  rate_remaining: number | null;
}

export class ExcelGateError extends Error {
  constructor(
    public readonly code: 'malware' | 'malware_scan_unavailable' | 'rate_limited',
    message: string,
    public readonly retryAfterSeconds?: number,
    /** The clamd signature name when code is malware (audit only; never the file content). */
    public readonly signature?: string,
  ) {
    super(message);
    this.name = 'ExcelGateError';
  }
}

/** Sliding-window counters per person and surface; bounded so the map itself cannot grow forever. */
const WINDOW_MS = 60_000;
const MAX_KEYS = 10_000;
const hits = new Map<string, number[]>();

export function resetExcelRateLimit(): void {
  hits.clear();
}

/** Records one upload against the per-person limit; returns the remaining allowance (null = no limit). */
export function checkExcelRateLimit(
  userId: string,
  source: string,
  settings: ExcelSecuritySettings = excelSecuritySettings(),
  now: number = Date.now(),
): number | null {
  return checkDirectionRateLimit('upload', userId, source, settings, now);
}

/** Records one Excel download against the per-person download limit of the Excel settings
 * (EXCEL-07); returns the remaining allowance (null = no limit). Uploads and downloads count
 * separately, so filling templates never eats the download allowance or the reverse. */
export function checkExcelDownloadRateLimit(
  userId: string,
  source: string,
  settings: ExcelSecuritySettings = excelSecuritySettings(),
  now: number = Date.now(),
): number | null {
  return checkDirectionRateLimit('download', userId, source, settings, now);
}

function checkDirectionRateLimit(
  direction: 'upload' | 'download',
  userId: string,
  source: string,
  settings: ExcelSecuritySettings,
  now: number,
): number | null {
  const limit = direction === 'upload' ? settings.rate_limit_per_minute : settings.download_rate_limit_per_minute;
  if (!settings.enabled || limit <= 0) return null;
  const key = direction === 'upload' ? `${source}:${userId}` : `download:${source}:${userId}`;
  const recent = (hits.get(key) ?? []).filter((t) => now - t < WINDOW_MS);
  if (recent.length >= limit) {
    const retry = Math.max(1, Math.ceil((WINDOW_MS - (now - recent[0]!)) / 1000));
    hits.set(key, recent);
    throw new ExcelGateError('rate_limited', `Too many Excel ${direction}s: at most ${limit} per minute (Settings > Data > Imports > Excel security). Try again in ${retry} seconds.`, retry);
  }
  recent.push(now);
  if (hits.size >= MAX_KEYS && !hits.has(key)) {
    for (const [k, v] of hits) if (v.every((t) => now - t >= WINDOW_MS)) hits.delete(k);
  }
  hits.set(key, recent);
  return limit - recent.length;
}

/** The existing clamd scanner, built from the same environment document storage reads. */
export function excelScannerFromEnv(env: NodeJS.ProcessEnv = process.env): Scanner | null {
  if ((env.MALWARE_SCAN ?? 'off') !== 'clamd') return null;
  const socket = env.CLAMD_SOCKET?.trim() ? env.CLAMD_SOCKET.trim() : undefined;
  return new ClamdScanner({
    socket,
    host: env.CLAMD_HOST?.trim() ? env.CLAMD_HOST.trim() : '127.0.0.1',
    port: Number(env.CLAMD_PORT) > 0 ? Number(env.CLAMD_PORT) : 3310,
    timeoutMs: Number(env.CLAMD_TIMEOUT_MS) > 0 ? Number(env.CLAMD_TIMEOUT_MS) : 120_000,
  });
}

/**
 * Rate limit first (cheap), then the virus scan. `scanner` is injectable for tests; by default the
 * clamd scanner from the environment is used, exactly as document storage builds it.
 */
export async function runExcelUploadGate(
  input: { userId: string; source: string; buffer: Buffer; skipRateLimit?: boolean },
  settings: ExcelSecuritySettings = excelSecuritySettings(),
  scanner: Scanner | null = excelScannerFromEnv(),
): Promise<ExcelGateVerdict> {
  // skipRateLimit is only for a surface that already counts this upload in the database limiter
  // (Master import, 0913): one upload, one counter, never two.
  const rateRemaining = input.skipRateLimit ? null : checkExcelRateLimit(input.userId, input.source, settings);
  if (!settings.enabled || !settings.virus_scan_required) {
    return { scan_status: 'not_required', rate_remaining: rateRemaining };
  }
  if (!scanner) {
    if (process.env.NODE_ENV === 'production' && settings.scan_failure === 'fail_closed') {
      throw new ExcelGateError('malware_scan_unavailable', 'The virus scanner is not configured, and the Excel security settings require it. Enable the scanner or change Settings > Data > Imports > Excel security.');
    }
    return { scan_status: settings.scan_failure === 'fail_open' ? 'pending_rescan' : 'scanner_off', rate_remaining: rateRemaining };
  }
  try {
    const verdict = await scanner.scan(input.buffer);
    if (verdict.infected) {
      throw new ExcelGateError('malware', 'The file was refused by the virus scan.', undefined, verdict.signature);
    }
    return { scan_status: 'clean', rate_remaining: rateRemaining };
  } catch (e) {
    if (e instanceof ExcelGateError) throw e;
    if (e instanceof ScannerUnavailable && settings.scan_failure === 'fail_open') {
      return { scan_status: 'pending_rescan', rate_remaining: rateRemaining };
    }
    throw new ExcelGateError('malware_scan_unavailable', 'The virus scanner is not available: try again later.');
  }
}

/**
 * The one refusal door of the gate (item 7): runs the gate and, on refusal, first lets the caller's
 * `reject` write its audit (System Log) row, then answers with the true HTTP semantics instead of the
 * caller's generic template refusal — 429 `rate_limited` with Retry-After, 503
 * `malware_scan_unavailable`, 422 `file_rejected` (reason `malware`, signature in the audit context).
 * Every Excel upload surface calls this before any guard, worker probe or parser touches the file.
 */
export async function gateExcelUploadOrReject(
  buffer: Buffer,
  gate: { userId: string; source: string; skipRateLimit?: boolean },
  reject: (code: string, detail: string, ctx?: Record<string, unknown>) => Promise<never>,
  onVerdict?: (verdict: ExcelGateVerdict) => void,
  deps: { settings?: ExcelSecuritySettings; scanner?: Scanner | null } = {},
): Promise<ExcelGateVerdict> {
  try {
    const verdict = await runExcelUploadGate(
      { userId: gate.userId, source: gate.source, buffer, skipRateLimit: gate.skipRateLimit },
      deps.settings ?? excelSecuritySettings(),
      deps.scanner === undefined ? excelScannerFromEnv() : deps.scanner,
    );
    onVerdict?.(verdict);
    return verdict;
  } catch (e) {
    if (!(e instanceof ExcelGateError)) throw e;
    const ctx = {
      scan_status: e.code,
      signature: e.signature ?? null,
      retry_after_seconds: e.retryAfterSeconds ?? null,
      source: gate.source,
    };
    try {
      await reject(e.code, e.message, ctx);
    } catch (audited) {
      if (!(audited instanceof ProblemException)) throw audited;
      // The audit row is written; now answer with the gate's own status/code.
    }
    if (e.code === 'rate_limited') {
      throw new ProblemException(429, 'rate_limited', {
        detail: e.message,
        extra: { reason: 'rate_limited' },
        headers: { 'Retry-After': String(e.retryAfterSeconds ?? 60) },
        commit: true,
      });
    }
    if (e.code === 'malware_scan_unavailable') {
      throw new ProblemException(503, 'malware_scan_unavailable', {
        detail: e.message, extra: { reason: 'malware_scan_unavailable' }, commit: true,
      });
    }
    throw new ProblemException(422, 'file_rejected', {
      detail: e.message,
      extra: { reason: 'malware' },
      errors: [{ path: '/file', code: 'malware', message: 'The file was refused by the virus scan.' }],
      commit: true,
    });
  }
}

/**
 * The download door of the gate (EXCEL-07): counts one Excel download (template or xlsx export)
 * against `download_rate_limit_per_minute` of the Excel settings and, past it, answers 429
 * `rate_limited` with Retry-After. The caller keeps its own permission checks; this only limits
 * the rate, and a refused download produces no file.
 */
export function enforceExcelDownloadRateLimit(
  userId: string,
  source: string,
  settings: ExcelSecuritySettings = excelSecuritySettings(),
): number | null {
  try {
    return checkExcelDownloadRateLimit(userId, source, settings);
  } catch (e) {
    if (e instanceof ExcelGateError && e.code === 'rate_limited') {
      throw new ProblemException(429, 'rate_limited', {
        detail: e.message,
        extra: { reason: 'rate_limited' },
        headers: { 'Retry-After': String(e.retryAfterSeconds ?? 60) },
        commit: true,
      });
    }
    throw e;
  }
}
