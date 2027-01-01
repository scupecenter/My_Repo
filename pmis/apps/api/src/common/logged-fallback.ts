import { Logger } from '@nestjs/common';

const logger = new Logger('LoggedFallback');

/**
 * P1 (swallowed errors): a fallback the caller deliberately keeps — a settings
 * read that defaults, a notification that must not fail the record, a job tick
 * that must not kill the scheduler — is not a reason to lose the error. The
 * fallback value is returned exactly as before; the failure is logged with its
 * call-site context and the error name only (never the message, which can
 * carry provider or secret material). Best-effort cleanup, response-body
 * parsing, optional imports, fail-closed auth verification and shutdown
 * awaits use the same handler: the fallback is unchanged, the failure is
 * visible.
 */
export function loggedFallback<T>(context: string, fallback: T): (error: unknown) => T {
  return (error: unknown): T => {
    const name = error instanceof Error ? error.name : typeof error;
    logger.warn(`${context} failed (${name}); using fallback`);
    return fallback;
  };
}
