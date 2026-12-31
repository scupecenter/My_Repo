import { createHash } from 'node:crypto';
import { CONNECTOR_TEMPLATES, type ConnectorTemplate } from './connector-templates';

/**
 * CON-16: one activation path for every connector. Each connector declares
 * the same contract — fields, secretFields, test, activate, deactivate,
 * health, job_code — and the server rule is identical for all of them:
 * Enable requires a passed test of the SAME config hash, under 24 hours
 * old, and Enable turns the matching job on in the same transaction
 * (connector_enable_with_job). Disable stops the job. No connector keeps
 * its own weaker gate (Slack/Zoom/SharePoint/e-sign/SMTP included), and no
 * loop needs a second switch.
 */
export interface ConnectorActivationContract {
  key: string;
  fields: string[];
  secretFields: string[];
  job_code: string | null;
  settings_route: string | null;
  /** Route names of the one shared door set; never per-connector gates. */
  test: string;
  activate: string;
  deactivate: string;
  health: string;
}

export function activationContract(t: ConnectorTemplate): ConnectorActivationContract {
  return {
    key: t.key,
    fields: [...t.required_config],
    secretFields: [...t.secret_fields],
    job_code: t.runtime?.job_code ?? null,
    settings_route: t.runtime?.settings_route ?? null,
    test: `POST /settings/integrations/connections/${t.key}/test`,
    activate: `POST /settings/integrations/connections/${t.key}/enable`,
    deactivate: `POST /settings/integrations/connections/${t.key}/disable`,
    health: `GET /settings/integrations/connections/${t.key}/health`,
  };
}

export const ALL_ACTIVATION_CONTRACTS: ConnectorActivationContract[] =
  CONNECTOR_TEMPLATES.map(activationContract);

export const contractFor = (key: string): ConnectorActivationContract | null =>
  ALL_ACTIVATION_CONTRACTS.find((c) => c.key === key) ?? null;

/** Stable JSON: object keys sorted at every depth, so hash is order-free. */
export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`).join(',')}}`;
}

/**
 * Hash of the exact configuration a test proved. Secret VALUES never enter
 * the hash (they stay sealed); only which secret fields are present, so
 * rotating a secret invalidates the old test while the hash itself leaks
 * nothing.
 */
export function configHash(config: Record<string, unknown>, secretFieldsPresent: string[]): string {
  const present = [...new Set(secretFieldsPresent)].sort();
  return createHash('sha256')
    .update(stableStringify({ config, secret_fields_present: present }))
    .digest('hex');
}

export interface ActivationTestRecord {
  config_hash: string;
  status: string;
  tested_at: string;
}

export type EnableDecision =
  | { allowed: true }
  | { allowed: false; reason: 'no_passed_test' | 'config_changed_since_test' | 'test_too_old' };

export const TEST_MAX_AGE_MS = 24 * 60 * 60 * 1000;

/** The one server rule, identical for every connector. */
export function enableDecision(
  record: ActivationTestRecord | null,
  currentHash: string,
  now: Date = new Date(),
): EnableDecision {
  if (!record || record.status !== 'ok') return { allowed: false, reason: 'no_passed_test' };
  if (record.config_hash !== currentHash) {
    return { allowed: false, reason: 'config_changed_since_test' };
  }
  const age = now.getTime() - new Date(record.tested_at).getTime();
  if (!Number.isFinite(age) || age < 0 || age >= TEST_MAX_AGE_MS) {
    return { allowed: false, reason: 'test_too_old' };
  }
  return { allowed: true };
}

/** Weekly automatic test: due when the last passed test is 7+ days old. */
export function weeklyTestDue(record: ActivationTestRecord | null, now: Date = new Date()): boolean {
  if (!record) return true;
  const age = now.getTime() - new Date(record.tested_at).getTime();
  return !Number.isFinite(age) || age >= 7 * 24 * 60 * 60 * 1000;
}

export type SecretExpiryWarning = 'expired' | 'warn_7d' | 'warn_30d' | 'ok' | 'missing';

/** secret_expires_at is a required date field; warn 30 and 7 days ahead. */
export function secretExpiryWarning(
  secretExpiresAt: string | null | undefined,
  now: Date = new Date(),
): SecretExpiryWarning {
  if (!secretExpiresAt) return 'missing';
  const expiry = new Date(`${secretExpiresAt.slice(0, 10)}T00:00:00Z`).getTime();
  if (!Number.isFinite(expiry)) return 'missing';
  const days = (expiry - now.getTime()) / (24 * 60 * 60 * 1000);
  if (days < 0) return 'expired';
  if (days <= 7) return 'warn_7d';
  if (days <= 30) return 'warn_30d';
  return 'ok';
}
