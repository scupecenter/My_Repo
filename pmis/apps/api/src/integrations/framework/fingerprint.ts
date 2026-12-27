/**
 * Test fingerprint gate (package 1, central connector framework).
 *
 * One rule for every connector and every save/activate door: a connection
 * may be enabled only after a successful Test Connection, fresh (24h),
 * recorded against the fingerprint of the exact configuration being
 * enabled. Any edit to provider, auth type or config changes the
 * fingerprint, and any secret/token change invalidates the stored proof
 * in the database door itself (migration 999995), so a changed connection
 * must be saved as a draft, tested, then enabled — Draft -> Test -> Enable.
 * There is no gate-off switch and no environment bypass.
 *
 * The fingerprint is a SHA-256 over a canonical form: object keys sorted,
 * volatile stamps (webhook subscription id/expiry, smoke/test stamps,
 * circuit state) stripped, because system renewals must not re-arm the
 * gate while admin edits always do. Secret material is never an input:
 * the database invalidates the proof when the sealed secret changes.
 */
import { createHash } from 'node:crypto';

export const TEST_FINGERPRINT_MAX_AGE_HOURS = 24;

const VOLATILE_KEYS = new Set([
  'smoke_gate', 'smoke_status', 'smoke_at', 'smoke_detail', 'smoke_config_hash',
  'last_test_status', 'last_test_at', 'last_test_detail', 'circuit',
  'subscription_id', 'subscription_expires_at', 'expires_at', 'renewal_due',
  'last_success_at', 'last_error', 'last_error_at', 'health_status',
  '_jira_activation_proof',
]);

type Json = Record<string, unknown>;

/** Config with volatile/system stamps removed, recursively. */
export function stripVolatileConfig(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stripVolatileConfig);
  if (value && typeof value === 'object') {
    const out: Json = {};
    for (const [k, v] of Object.entries(value as Json)) {
      if (VOLATILE_KEYS.has(k)) continue;
      // A webhook block keeps only what the admin chose (callback/events);
      // the provider-issued subscription id/expiry are volatile stamps.
      const stripped = stripVolatileConfig(v);
      // A block that held only volatile stamps (webhook subscription)
      // disappears entirely, so renewal never changes the fingerprint.
      if (stripped && typeof stripped === 'object' && !Array.isArray(stripped)
        && Object.keys(stripped).length === 0) continue;
      out[k] = stripped;
    }
    return out;
  }
  return value;
}

/** Canonical JSON: sorted keys at every depth, no whitespace ambiguity. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value && typeof value === 'object') {
    const keys = Object.keys(value as Json).sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson((value as Json)[k])}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

export interface FingerprintInput {
  provider: string;
  auth_type: string;
  config: unknown;
}

/** SHA-256 fingerprint of provider + auth type + canonical config. */
export function configFingerprint(input: FingerprintInput): string {
  const canonical = canonicalJson({
    provider: input.provider,
    auth_type: input.auth_type,
    config: stripVolatileConfig(input.config ?? {}),
  });
  return createHash('sha256').update(canonical).digest('hex');
}

export interface RecordedTest {
  status: string | null;
  at: string | null;
  fingerprint: string | null;
}

export interface TestGateVerdict {
  allowed: boolean;
  reason: 'ok' | 'never_tested' | 'test_failed' | 'fingerprint_mismatch' | 'test_stale';
  detail: string;
}

/**
 * The gate verdict every save/activate door applies. Fail closed:
 * missing, failed, stale or fingerprint-mismatched proof never enables.
 */
export function evaluateTestGate(
  recorded: RecordedTest | null | undefined,
  fingerprint: string,
  now: Date = new Date(),
  maxAgeHours: number = TEST_FINGERPRINT_MAX_AGE_HOURS,
): TestGateVerdict {
  if (!recorded || !recorded.status || !recorded.at) {
    return { allowed: false, reason: 'never_tested',
      detail: 'Save the settings as a draft, run Test Connection successfully, then enable.' };
  }
  if (recorded.status !== 'ok') {
    return { allowed: false, reason: 'test_failed',
      detail: `The last Test Connection failed (${recorded.status}); fix the settings and test again before enabling.` };
  }
  if (!recorded.fingerprint || recorded.fingerprint !== fingerprint) {
    return { allowed: false, reason: 'fingerprint_mismatch',
      detail: 'The settings changed after the successful test; run Test Connection on this exact configuration, then enable.' };
  }
  const at = Date.parse(recorded.at);
  if (!Number.isFinite(at) || at > now.getTime() + 5 * 60_000
    || now.getTime() - at > maxAgeHours * 3_600_000) {
    return { allowed: false, reason: 'test_stale',
      detail: `The successful Test Connection is older than ${maxAgeHours} hours; run it again, then enable.` };
  }
  return { allowed: true, reason: 'ok', detail: 'Fresh successful Test Connection on this exact configuration.' };
}
