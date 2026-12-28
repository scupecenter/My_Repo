/**
 * Legacy template view, derived from THE one catalog (catalog.ts,
 * package 1). No template list lives here any more; this module only
 * reshapes catalog entries for existing callers and keeps the smoke
 * gate, expiry and health helpers they import.
 */
import { CONNECTOR_CATALOG, catalogById, type CatalogEntry } from './catalog';

type DeploymentMode = 'cloud' | 'embedded' | 'self_hosted';

export interface ConnectorTemplate {
  key: string;
  provider: string;
  display_name: string;
  auth_type: 'api_key' | 'oauth2' | 'webhook' | 'none';
  deployment_modes: DeploymentMode[];
  config_defaults: Record<string, unknown>;
  required_config: string[];
  secret_fields: string[];
  scopes: { name: string; purpose: string }[];
  webhook_events: string[];
  expiry_fields: string[];
  smoke_checks: string[];
}

const smokeChecks = (e: CatalogEntry): string[] => {
  const checks = ['settings_complete'];
  if (e.auth_type === 'oauth2') checks.push('oauth_token');
  for (const s of e.scopes) {
    if (e.key === 'teams') checks.push(`scope:${s.name}`);
  }
  if (e.key === 'zoom') checks.push('account', 'webhook_secret');
  if (e.key === 'google_meet') checks.push('calendar');
  if (e.key === 'connect') return ['policies_valid'];
  if (e.key === 'scim') return ['settings_complete'];
  if (checks.length === 1 && e.auth_type !== 'none') checks.push('connection');
  return checks;
};

const toTemplate = (e: CatalogEntry): ConnectorTemplate => ({
  key: e.key, provider: e.provider, display_name: e.display_name,
  auth_type: e.auth_type, deployment_modes: e.hosting_modes,
  config_defaults: e.config_defaults, required_config: e.required_fields,
  secret_fields: e.secret_fields, scopes: e.scopes,
  webhook_events: e.webhook_events,
  expiry_fields: e.secret_fields.length && e.key !== 'push' ? ['secret_expires_at'] : [],
  smoke_checks: smokeChecks(e),
});

/** Usable templates today, derived from the one catalog. */
export const CONNECTOR_TEMPLATES: ConnectorTemplate[] =
  CONNECTOR_CATALOG.filter((e) => e.status === 'available').map(toTemplate);

export const connectorTemplate = (key: string): ConnectorTemplate | null => {
  const e = catalogById(key);
  return e && e.status === 'available' ? toTemplate(e) : null;
};

export interface SmokeCheck { name: string; ok: boolean; detail: string }
export interface SmokeResult {
  ok: boolean;
  checks: SmokeCheck[];
  missing_checks: string[];
  failed_checks: string[];
}

/**
 * The Smoke Test Gate: activation is allowed only when every check the
 * template requires ran and passed. A check that never ran is a failure.
 */
export function evaluateSmokeGate(template: ConnectorTemplate, checks: SmokeCheck[]): SmokeResult {
  const byName = new Map(checks.map((c) => [c.name, c]));
  const missing = template.smoke_checks.filter((n) => !byName.has(n));
  const failed = checks.filter((c) => !c.ok).map((c) => c.name);
  return {
    ok: missing.length === 0 && failed.length === 0 && checks.length > 0,
    checks,
    missing_checks: missing,
    failed_checks: failed,
  };
}

/** Missing required config/secret field names for a template (names only). */
export function templateMissing(
  template: ConnectorTemplate,
  config: Record<string, unknown>,
  secretFieldNames: string[],
): string[] {
  const missing: string[] = [];
  for (const f of template.required_config) {
    const v = config[f];
    if (v === undefined || v === null || v === '') missing.push(f);
  }
  const primary = template.secret_fields[0];
  if (primary && !secretFieldNames.includes(primary)) missing.push(primary);
  return missing;
}

export type ExpiryState = 'ok' | 'expiring_soon' | 'expired' | 'unknown';

export function expiryState(expiresAt: string | Date | null | undefined, now = new Date()): ExpiryState {
  if (!expiresAt) return 'unknown';
  const t = expiresAt instanceof Date ? expiresAt.getTime() : Date.parse(expiresAt);
  if (!Number.isFinite(t)) return 'unknown';
  const days = (t - now.getTime()) / 86_400_000;
  if (days < 0) return 'expired';
  if (days <= 30) return 'expiring_soon';
  return 'ok';
}

export function healthStatus(input: {
  enabled: boolean;
  lastTestStatus: string | null;
  smokeStatus: string | null;
  lastErrorAt: string | null;
  lastSuccessAt: string | null;
  expiry: ExpiryState;
}): 'healthy' | 'degraded' | 'failed' | 'unknown' | 'disabled' {
  if (!input.enabled) return 'disabled';
  if (input.smokeStatus === 'failed' || input.lastTestStatus === 'auth_failed' || input.expiry === 'expired') return 'failed';
  if (input.expiry === 'expiring_soon') return 'degraded';
  if (input.lastErrorAt && (!input.lastSuccessAt || input.lastErrorAt > input.lastSuccessAt)) return 'degraded';
  if (input.smokeStatus === 'passed' || input.lastTestStatus === 'ok' || input.lastSuccessAt) return 'healthy';
  return 'unknown';
}
