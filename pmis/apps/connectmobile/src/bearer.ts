/**
 * ConnectMobile bearer write scope contract (ADR 0002
 * item 8: the mobile app sends bearer access tokens for a separate API scope;
 * the amr, tenant and step-up rules are the same as the web session).
 *
 * Least privilege: the scope may write ONLY the offline briefcase sync and
 * the push registration endpoints. Every other endpoint, including every
 * settings, approvals and admin route, is refused. The scope is OFF by
 * default (settings.bearer.writeScopeEnabled) and rides the same gates as
 * every other ConnectMobile access: the app must be enabled and the kill
 * switch must be off. Every allowed write and every refusal is audited.
 * A bearer token never satisfies a step-up: a step-up-gated action stays on
 * the full session, exactly like the web.
 */
import type { ConnectMobileSettings } from './settings.js';

/** The separate API scope of ADR 0002 item 8. */
export const BEARER_WRITE_SCOPE = 'connect-mobile.write';

export type BearerMethod = 'POST' | 'PUT' | 'PATCH' | 'DELETE';

/** The complete allowlist of the bearer write scope: the briefcase sync writes and the push registration writes. */
export const BEARER_WRITE_ENDPOINTS: ReadonlyArray<{ method: BearerMethod; path: string }> = [
  // the offline briefcase: send the queued client actions (idempotency key = client action id, sync.ts)
  { method: 'POST', path: '/connect-mobile/sync/actions' },
  // the push contract: register and unregister the device's push token
  { method: 'POST', path: '/connect-mobile/push/register' },
  { method: 'POST', path: '/connect-mobile/push/unregister' },
];

/** Exact match against the allowlist; a longer or shorter path never matches. */
export const endpointAllowed = (method: string, path: string): boolean =>
  BEARER_WRITE_ENDPOINTS.some((e) => e.method === method && e.path === path);

/** Audit action names: issue, revoke, every allowed write and every refusal ride the Audit Log. */
export const BEARER_AUDIT = {
  issue: 'connect_mobile.bearer.issue',
  revoke: 'connect_mobile.bearer.revoke',
  write: 'connect_mobile.bearer.write',
  refused: 'connect_mobile.bearer.refused',
} as const;

export type BearerVerdict =
  | { ok: true; audit: typeof BEARER_AUDIT.write }
  | { ok: false; audit: typeof BEARER_AUDIT.refused; reason: 'disabled' | 'kill_switch' | 'scope_off' | 'not_allowed' };

/**
 * Whether a bearer-token write goes through. The order matters for the audit trail:
 * a disabled app or an active kill switch is reported before the scope flag, and the
 * allowlist is checked last, so a refused endpoint names the real cause.
 */
export function bearerWriteAllowed(
  settings: ConnectMobileSettings,
  method: string,
  path: string,
): BearerVerdict {
  if (!settings.enabled) return { ok: false, audit: BEARER_AUDIT.refused, reason: 'disabled' };
  if (settings.killSwitch) return { ok: false, audit: BEARER_AUDIT.refused, reason: 'kill_switch' };
  if (!settings.bearer.writeScopeEnabled) return { ok: false, audit: BEARER_AUDIT.refused, reason: 'scope_off' };
  if (!endpointAllowed(method, path)) return { ok: false, audit: BEARER_AUDIT.refused, reason: 'not_allowed' };
  return { ok: true, audit: BEARER_AUDIT.write };
}

/** A bearer token never satisfies a step-up (ADR 0002 item 8: the step-up rules are the same as the web session). */
export const bearerSatisfiesStepUp = (): false => false;
