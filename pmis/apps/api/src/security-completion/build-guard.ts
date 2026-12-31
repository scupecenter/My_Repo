/**
 * Build-trigger guard (99985): the mobile release build doors (dispatch, the
 * one-time-token inventory exchange, release registration — carrier #4066)
 * get a rate limit and an audit row for every attempt, including refusals.
 * The database already makes the token single-use and short-lived; what was
 * missing is a ceiling on trying and a record of failed tries. This module
 * is the pure part: route classification and limits. The window itself
 * lives in PostgreSQL (CORE-16, rl_hit via RateLimiter). The
 * interceptor wires it to HTTP and to the audit door.
 */
export type BuildDoor = 'dispatch' | 'exchange' | 'release';

export interface BuildLimits {
  /** Dispatches per actor per hour (also enforced in mobile_build_token_create). */
  dispatchPerHour: number;
  /** Exchange attempts per source per 15 minutes. */
  exchangePer15Min: number;
  /** Release registrations per source per hour. */
  releasePerHour: number;
}

export const BUILD_LIMITS_DEFAULT: BuildLimits = {
  dispatchPerHour: 10,
  exchangePer15Min: 20,
  releasePerHour: 20,
};

const WINDOW_MS: Record<BuildDoor, number> = {
  dispatch: 60 * 60_000,
  exchange: 15 * 60_000,
  release: 60 * 60_000,
};

/** Which build door a request path is, or null for every other route. */
export function buildDoorOf(method: string, path: string): BuildDoor | null {
  if (method.toUpperCase() !== 'POST') return null;
  const p = path.split('?')[0] ?? '';
  if (/(^|\/)settings\/connect-mobile-build\/dispatch$/.test(p)) return 'dispatch';
  if (/(^|\/)connect-mobile\/build-inventory$/.test(p)) return 'exchange';
  if (/(^|\/)connect-mobile\/build-release$/.test(p)) return 'release';
  return null;
}

export function limitFor(door: BuildDoor, limits: BuildLimits): { limit: number; windowMs: number } {
  const limit = door === 'dispatch' ? limits.dispatchPerHour
    : door === 'exchange' ? limits.exchangePer15Min : limits.releasePerHour;
  return { limit, windowMs: WINDOW_MS[door] };
}
