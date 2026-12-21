import { reportClientError } from './errorReporting';

/**
 * Structured errors (ARCH46-35). A failure is never swallowed silently:
 * it becomes a StructuredError with a stable code, severity, retryability
 * and redacted context; it is reported through the client-error door
 * (logging/alerting) and either retried safely or rethrown to the caller.
 * Settings are explicit options with safe defaults; disabling reporting
 * (report: false) still rethrows, so a failure can never vanish.
 */
export type ErrorSeverity = 'info' | 'warning' | 'error' | 'critical';

export interface StructuredErrorOptions {
  code?: string;
  severity?: ErrorSeverity;
  retryable?: boolean;
  context?: Record<string, unknown>;
}

const SECRET_KEY = /token|password|secret|authorization|cookie|api[-_]?key/i;

export function redactContext(context: Record<string, unknown> = {}): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(context)) out[k] = SECRET_KEY.test(k) ? '[redacted]' : v;
  return out;
}

export class StructuredError extends Error {
  readonly code: string;
  readonly severity: ErrorSeverity;
  readonly retryable: boolean;
  readonly context: Record<string, unknown>;
  readonly cause?: unknown;

  constructor(message: string, options: StructuredErrorOptions & { cause?: unknown } = {}) {
    super(message);
    this.name = 'StructuredError';
    this.code = options.code ?? 'UNEXPECTED';
    this.severity = options.severity ?? 'error';
    this.retryable = options.retryable ?? false;
    this.context = redactContext(options.context);
    this.cause = options.cause;
  }
}

export function toStructuredError(error: unknown, options: StructuredErrorOptions = {}): StructuredError {
  if (error instanceof StructuredError) return error;
  const message = error instanceof Error ? error.message : String(error);
  return new StructuredError(message, { ...options, cause: error });
}

/** Report (log/alert) a structured error; reporting itself never throws. */
export function reportStructuredError(error: unknown, options: StructuredErrorOptions = {}): StructuredError {
  const structured = toStructuredError(error, options);
  try {
    reportClientError({
      message: `[${structured.code}] ${structured.message}`,
      stack: structured.cause instanceof Error ? structured.cause.stack : structured.stack,
    });
  } catch {
    // The reporter is fire-and-forget; the structured error is still
    // returned to the caller, who must handle or rethrow it.
  }
  return structured;
}

export interface SafeRetryOptions extends StructuredErrorOptions {
  attempts?: number;
  delayMs?: number;
  report?: boolean;
  sleep?: (ms: number) => Promise<void>;
}

/**
 * Safe retry: retries only retryable failures with exponential backoff,
 * reports every failure, and rethrows the structured error when attempts
 * are exhausted. It never resolves to a silent fallback value.
 */
export async function withSafeRetry<T>(fn: () => Promise<T>, options: SafeRetryOptions = {}): Promise<T> {
  const attempts = Math.max(1, options.attempts ?? 3);
  const delayMs = options.delayMs ?? 250;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  let last: StructuredError | undefined;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      return await fn();
    } catch (error) {
      last = toStructuredError(error, { retryable: true, ...options });
      if (options.report !== false) reportStructuredError(last);
      if (!last.retryable || attempt === attempts) throw last;
      await sleep(delayMs * 2 ** (attempt - 1));
    }
  }
  throw last ?? new StructuredError('retry exhausted without an error', options);
}
