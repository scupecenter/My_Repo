/**
 * Connector activation verdicts, derived from THE one catalog
 * (catalog.ts, package 1). No template list lives here any more.
 *
 * The Smoke/Test Gate is always enforced: a connection passes only with
 * complete configuration, a sealed credential, granted scopes, nothing
 * expired, and a fresh successful Test Connection recorded against the
 * fingerprint of the exact current configuration (fingerprint.ts). Any
 * edit changes the fingerprint and re-arms the gate. There is no
 * gate-off switch. This module is pure; writes stay in the audited
 * database doors, which enforce the same gate (migration 999995).
 */
import { CONNECTOR_CATALOG, catalogById, type CatalogEntry, type HostingMode } from './catalog';
import { configFingerprint, evaluateTestGate } from './fingerprint';

export type { HostingMode };

export interface ConnectorTemplate {
  id: string;
  key: string;
  provider: string;
  displayName: string;
  authType: CatalogEntry['auth_type'];
  hostingModes: HostingMode[];
  defaultHostingMode: HostingMode;
  baseUrl: string | null;
  testPath: string;
  testMethod: 'GET' | 'POST';
  authHeader: string | null;
  requiredScopes: string[];
  requiredFields: string[];
  secretFields: string[];
  webhook: {
    registerPath: string | null;
    renewMethod: 'POST' | 'PATCH';
    renewBeforeHours: number;
    events: string[];
  } | null;
}

const toTemplate = (e: CatalogEntry): ConnectorTemplate => ({
  id: e.id, key: e.key, provider: e.provider, displayName: e.display_name,
  authType: e.auth_type, hostingModes: e.hosting_modes,
  defaultHostingMode: e.default_hosting_mode, baseUrl: e.base_url,
  testPath: e.test_path, testMethod: e.test_method, authHeader: e.auth_header,
  requiredScopes: e.scopes.map((s) => s.name),
  requiredFields: e.required_fields, secretFields: e.secret_fields,
  webhook: e.webhook ? {
    registerPath: e.webhook.register_path, renewMethod: e.webhook.renew_method,
    renewBeforeHours: e.webhook.renew_before_hours, events: e.webhook.events,
  } : null,
});

/** Usable templates today, derived from the one catalog. */
export const CONNECTOR_TEMPLATES: readonly ConnectorTemplate[] =
  CONNECTOR_CATALOG.filter((e) => e.status === 'available').map(toTemplate);

export function templateById(id: unknown): ConnectorTemplate | null {
  const e = catalogById(id);
  return e && e.status === 'available' ? toTemplate(e) : null;
}

export function templateForProvider(provider: unknown): ConnectorTemplate | null {
  const e = catalogById(provider);
  return e && e.status === 'available' ? toTemplate(e) : null;
}

/** The public template catalogue for the settings screen (no secret material). */
export function templateCatalogue(): ConnectorTemplate[] {
  return CONNECTOR_TEMPLATES.map((t) => ({ ...t, requiredScopes: [...t.requiredScopes] }));
}

type Json = Record<string, unknown>;
const asJson = (v: unknown): Json => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : {});
const asString = (v: unknown): string => (typeof v === 'string' ? v : '');
const asStrings = (v: unknown): string[] =>
  (Array.isArray(v) ? v.filter((s): s is string => typeof s === 'string') : []);
const asDate = (v: unknown): Date | null => {
  if (typeof v !== 'string' || !v) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
};

export interface ActivationConnection {
  key?: unknown;
  provider?: unknown;
  enabled?: unknown;
  auth_type?: unknown;
  config?: unknown;
  has_secret?: unknown;
  oauth_connected?: unknown;
  oauth_expires_at?: unknown;
  oauth_scope?: unknown;
  last_test_status?: unknown;
  last_test_at?: unknown;
  last_test_detail?: unknown;
  smoke_status?: unknown;
  smoke_at?: unknown;
  smoke_config_hash?: unknown;
  circuit?: unknown;
}

interface SmokeCheck { id: string; status: 'pass' | 'warn' | 'fail'; detail: string }
interface ExpiryAlert { field: string; expires_at: string; days_left: number; level: 'warning' | 'expired' }

export interface ActivationVerdict {
  template: string | null;
  hosting_mode: HostingMode;
  smoke_gate: 'enforce';
  /** Fingerprint of the exact current configuration. */
  fingerprint: string;
  smoke: { passed: boolean; checks: SmokeCheck[] };
  scopes: { required: string[]; granted: string[]; missing: string[] };
  expiry_alerts: ExpiryAlert[];
  webhook: {
    configured: boolean; subscription_id: string | null; expires_at: string | null;
    renewal_due: boolean; auto_renew: boolean; register_path: string | null;
  };
  health: {
    status: 'healthy' | 'degraded' | 'unhealthy' | 'disabled' | 'not_configured';
    enabled: boolean;
    last_test_status: string | null;
    last_test_at: string | null;
    last_error: string | null;
  };
}

const DAY_MS = 86_400_000;

/** Fill a saved config from its catalog entry: only blanks, never admin values. */
export function applyTemplateDefaults(config: Json): Json {
  const entry = catalogById(config.template) ?? catalogById(config.template_key);
  const out: Json = { ...config, smoke_gate: 'enforce' };
  if (!entry) return out;
  out.template = entry.id;
  out.template_key = entry.key;
  for (const [k, v] of Object.entries(entry.config_defaults)) {
    if (out[k] === undefined) out[k] = v;
  }
  if (!asString(out.hosting_mode)) out.hosting_mode = entry.default_hosting_mode;
  const embedded = out.hosting_mode === 'embedded';
  if (!embedded && !asString(out.base_url) && entry.base_url) out.base_url = entry.base_url;
  if (!asString(out.test_path) || out.test_path === '/') {
    if (entry.test_path !== '/') out.test_path = entry.test_path;
  }
  if (asStrings(out.scopes).length === 0 && entry.scopes.length > 0) {
    out.scopes = entry.scopes.map((s) => s.name);
  }
  // Reliability defaults (section 4 of the one form): retry/backoff ladder,
  // dead-letter and the one outbox are on for every connector.
  if (!out.retry) out.retry = { max_attempts: 5, backoff_minutes: [1, 5, 15, 60] };
  if (out.dead_letter === undefined) out.dead_letter = true;
  if (out.outbox === undefined) out.outbox = 'automation_event_outbox';
  return out;
}

function grantedScopes(conn: ActivationConnection, cfg: Json): string[] {
  const granted = asString(conn.oauth_scope).split(/\s+/).filter(Boolean);
  if (granted.length > 0) return granted;
  const declared = asStrings(cfg.granted_scopes);
  if (declared.length > 0) return declared;
  return asStrings(cfg.scopes);
}

function expiryAlerts(conn: ActivationConnection, cfg: Json, alertDays: number, now: Date): ExpiryAlert[] {
  const webhook = asJson(cfg.webhook);
  const fields: [string, unknown][] = [
    ['oauth_expires_at', conn.oauth_expires_at],
    ['secret_expires_at', cfg.secret_expires_at],
    ['subscription_expires_at', cfg.subscription_expires_at],
    ['webhook_expires_at', webhook.expires_at],
  ];
  const alerts: ExpiryAlert[] = [];
  for (const [field, value] of fields) {
    const at = asDate(value);
    if (!at) continue;
    const daysLeft = Math.floor((at.getTime() - now.getTime()) / DAY_MS);
    if (daysLeft < 0) alerts.push({ field, expires_at: at.toISOString(), days_left: daysLeft, level: 'expired' });
    else if (daysLeft <= alertDays) alerts.push({ field, expires_at: at.toISOString(), days_left: daysLeft, level: 'warning' });
  }
  return alerts;
}

/** Whether the webhook subscription must be registered or renewed now. */
export function webhookRenewalDue(cfg: Json, template: ConnectorTemplate | null, now: Date): boolean {
  const webhook = asJson(cfg.webhook);
  if (!asString(webhook.callback_url)) return false;
  if (!asString(webhook.subscription_id)) return true;
  const expiresAt = asDate(webhook.expires_at);
  if (!expiresAt) return true;
  const renewBeforeHours = typeof webhook.renew_before_hours === 'number'
    ? webhook.renew_before_hours
    : (template?.webhook?.renewBeforeHours ?? 24);
  return expiresAt.getTime() - now.getTime() <= renewBeforeHours * 3_600_000;
}

/**
 * The activation verdict for one connection. Fail closed: the
 * connection_test check passes only through the fingerprint gate.
 */
export function evaluateActivation(conn: ActivationConnection, now: Date = new Date()): ActivationVerdict {
  const cfg = asJson(conn.config);
  const entry = catalogById(cfg.template) ?? catalogById(cfg.template_key) ?? catalogById(conn.provider);
  const template = entry && entry.status === 'available' ? toTemplate(entry) : null;
  const hostingMode = (['embedded', 'self_hosted', 'cloud'].includes(asString(cfg.hosting_mode))
    ? asString(cfg.hosting_mode)
    : (entry?.default_hosting_mode ?? 'cloud')) as HostingMode;
  const embedded = hostingMode === 'embedded';
  const authType = asString(conn.auth_type) || entry?.auth_type || 'api_key';
  const provider = asString(conn.provider) || entry?.provider || '';
  const fingerprint = configFingerprint({ provider, auth_type: authType, config: cfg });
  const checks: SmokeCheck[] = [];
  const add = (id: string, status: SmokeCheck['status'], detail: string) => checks.push({ id, status, detail });

  const missingFields = (entry?.required_fields ?? []).filter((f) => !asString(cfg[f]));
  if (missingFields.length > 0) {
    add('configuration', 'fail', `Missing required setting(s): ${missingFields.join(', ')}.`);
  } else if (!embedded && authType !== 'none' && !asString(cfg.base_url) && !entry?.base_url) {
    add('configuration', 'fail', 'A base URL is required for this connector.');
  } else {
    add('configuration', 'pass', embedded ? 'Embedded connector: no external address needed.' : 'Configuration is complete.');
  }

  const hasSecret = conn.has_secret === true;
  const oauthConnected = conn.oauth_connected === true;
  const oauthReady = authType === 'oauth2' && !oauthConnected
    && Boolean(asString(cfg.client_id)) && hasSecret;
  if (embedded || authType === 'none') {
    add('credential', 'pass', 'No external credential is required.');
  } else if (authType === 'oauth2') {
    if (oauthConnected) add('credential', 'pass', 'OAuth tokens are sealed in the Secret Vault.');
    else if (oauthReady) add('credential', 'warn', 'Client secret is sealed; connect the account, then test, then enable.');
    else add('credential', 'fail', 'Enter the client id and client secret, then connect the account.');
  } else if (hasSecret) {
    add('credential', 'pass', 'Secret is sealed in the Secret Vault and is never displayed.');
  } else {
    add('credential', 'fail', 'Enter the secret once; it is encrypted at rest in the Secret Vault.');
  }

  // Test fingerprint gate: fresh ok test on this exact configuration.
  const gate = evaluateTestGate({
    status: asString(conn.last_test_status) || null,
    at: asString(conn.last_test_at) || null,
    fingerprint: asString(conn.smoke_config_hash) || null,
  }, fingerprint, now);
  add('connection_test', gate.allowed ? 'pass' : 'fail', gate.detail);

  const required = entry?.scopes.map((s) => s.name) ?? asStrings(cfg.scopes);
  const granted = grantedScopes(conn, cfg);
  const missing = required.filter((s) => !granted.includes(s));
  if (required.length === 0) add('scopes', 'pass', 'No provider scopes are required.');
  else if (missing.length === 0) add('scopes', 'pass', 'All required scopes are granted.');
  else add('scopes', 'fail', `Missing scope(s): ${missing.join(', ')}.`);

  const alertDays = typeof cfg.expiry_alert_days === 'number' && cfg.expiry_alert_days >= 0
    ? cfg.expiry_alert_days : 30;
  const alerts = expiryAlerts(conn, cfg, alertDays, now);
  const expired = alerts.filter((a) => a.level === 'expired');
  if (expired.length > 0) {
    add('expiry', 'fail', `Expired: ${expired.map((a) => a.field).join(', ')}. Renew it, then test again.`);
  } else if (alerts.length > 0) {
    add('expiry', 'warn', alerts.map((a) => `${a.field} expires in ${a.days_left} day(s)`).join('; ') + '.');
  } else {
    add('expiry', 'pass', 'No key, token or subscription is expired or expiring soon.');
  }

  const webhookCfg = asJson(cfg.webhook);
  const webhookConfigured = Boolean(asString(webhookCfg.callback_url));
  const renewalDue = webhookRenewalDue(cfg, template, now);
  if (template?.webhook && !webhookConfigured) {
    add('webhook', 'warn', 'Set the webhook callback URL so subscriptions register automatically.');
  } else if (renewalDue) {
    add('webhook', 'warn', 'Webhook subscription registration/renewal is due and runs automatically on Enable.');
  } else if (webhookConfigured) {
    add('webhook', 'pass', 'Webhook subscription is registered and current.');
  } else {
    add('webhook', 'pass', 'No webhook subscription is required.');
  }

  const circuit = asJson(conn.circuit);
  if (asString(circuit.state) === 'open') {
    add('circuit', 'fail', 'Circuit breaker is open after repeated provider failures.');
  } else {
    add('circuit', 'pass', 'Circuit breaker is closed.');
  }

  const passed = checks.every((c) => c.status !== 'fail');
  const enabled = conn.enabled === true;
  const lastStatus = asString(conn.last_test_status) || null;
  const lastTestAt = asDate(conn.last_test_at);
  const lastError = lastStatus && lastStatus !== 'ok'
    ? (asString(conn.last_test_detail) || lastStatus)
    : (asString(circuit.last_error) || null);
  const status: ActivationVerdict['health']['status'] = !enabled
    ? (checks.some((c) => c.id === 'configuration' && c.status === 'fail') && !hasSecret && !oauthConnected
      ? 'not_configured' : 'disabled')
    : !passed ? 'unhealthy'
      : checks.some((c) => c.status === 'warn') ? 'degraded' : 'healthy';

  return {
    template: entry?.id ?? null,
    hosting_mode: hostingMode,
    smoke_gate: 'enforce',
    fingerprint,
    smoke: { passed, checks },
    scopes: { required, granted, missing },
    expiry_alerts: alerts,
    webhook: {
      configured: webhookConfigured,
      subscription_id: asString(webhookCfg.subscription_id) || null,
      expires_at: asString(webhookCfg.expires_at) || null,
      renewal_due: renewalDue,
      auto_renew: webhookCfg.auto_renew !== false,
      register_path: template?.webhook?.registerPath ?? null,
    },
    health: {
      status, enabled,
      last_test_status: lastStatus,
      last_test_at: lastTestAt ? lastTestAt.toISOString() : null,
      last_error: lastError,
    },
  };
}
