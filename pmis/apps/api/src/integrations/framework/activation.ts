/**
 * Unified Connector Activation Framework (points 11-12): ONE zero-code
 * activation contract for every connector, never fourteen settings systems.
 *
 * A connector template declares, once, everything activation needs: the
 * hosting modes (embedded / self-hosted / cloud), the provider's own
 * Test Connection probe (base URL + path + method + auth header), the
 * scopes/permissions that must be granted, the fields the admin fills in,
 * and the webhook subscription that is registered and renewed
 * automatically. The admin only enters data in Settings; secrets go to the
 * Secret Vault (secret-vault.ts), are sealed and never returned, Enable
 * takes effect immediately from the database (no restart, no .env edit, no
 * code change), and the Smoke Test Gate refuses to enable a connection
 * whose configuration, credential, scopes, expiry or webhook subscription
 * do not pass. Health, expiry alerts and the audit trail are derived here
 * from the stored connection row, so every connector reports the same way.
 *
 * This module is pure: it reads a connection row (never secret material)
 * and returns verdicts. All writes stay in the audited database doors.
 */

import { visibleConnectorTemplates } from './connector-templates';

type HostingMode = 'embedded' | 'self_hosted' | 'cloud';
type ActivationAuthType = 'api_key' | 'oauth2' | 'webhook' | 'none';

export interface ConnectorTemplate {
  /** Stable template id stored in config.template. */
  id: string;
  /** Provider name stored on the connection row. */
  provider: string;
  displayName: string;
  authType: ActivationAuthType;
  hostingModes: HostingMode[];
  defaultHostingMode: HostingMode;
  /** Provider API base used by Test Connection when the admin left it blank. */
  baseUrl: string | null;
  /** The provider's own identity/health probe path (its real protocol). */
  testPath: string;
  testMethod: 'GET' | 'POST';
  /** Header presenting an api_key credential; null means Authorization: Bearer. */
  authHeader: string | null;
  /** Scopes/permissions the smoke gate verifies automatically. */
  requiredScopes: string[];
  /** Config fields the admin must fill before the gate can pass. */
  requiredFields: string[];
  /** Secret fields the admin enters once; sealed in the vault, never shown. */
  secretFields: string[];
  settings_route: string;
  activation_mode: 'framework' | 'settings_page' | 'embedded_engine';
  engine: string | null;
  test_kind: 'provider_probe' | 'engine_health' | 'settings_page';
  label_ar: string;
  label_en: string;
  webhook: {
    /** Provider path that registers/renews a subscription, when supported. */
    registerPath: string | null;
    renewMethod: 'POST' | 'PATCH';
    /** Renew this many hours before the subscription expires. */
    renewBeforeHours: number;
    events: string[];
  } | null;
}

/**
 * CON-04: ONE registry. The activation view is derived from
 * connector-templates.ts (the single table); tiles whose engine is not
 * registered are hidden, and settings-page tiles only open their real page.
 */
const ACTIVATION_ID: Record<string, string> = {
  teams: 'microsoft-teams', google_meet: 'google-meet', e2e: 'e2e-encryption',
  ai_assistant: 'ai-assistant', ai_providers: 'ai-providers',
  voice_translation: 'voice-translation', sharepoint: 'sharepoint-onedrive',
  push: 'push-notifications', smtp: 'smtp-email', calendar_sync: 'calendar-sync',
  background_jobs: 'background-jobs', kms_hsm: 'kms-hsm',
};
const WEBHOOK_REGISTER: Record<string, { registerPath: string | null; renewMethod: 'POST' | 'PATCH'; renewBeforeHours: number }> = {
  teams: { registerPath: '/v1.0/subscriptions', renewMethod: 'PATCH', renewBeforeHours: 12 },
  google_meet: { registerPath: '/calendar/v3/calendars/primary/events/watch', renewMethod: 'POST', renewBeforeHours: 24 },
  sharepoint: { registerPath: '/v1.0/subscriptions', renewMethod: 'PATCH', renewBeforeHours: 12 },
  calendar_sync: { registerPath: '/calendar/v3/users/me/calendarList/watch', renewMethod: 'POST', renewBeforeHours: 24 },
};
export const CONNECTOR_TEMPLATES: readonly ConnectorTemplate[] = visibleConnectorTemplates().map((t) => ({
  id: ACTIVATION_ID[t.key] ?? t.key,
  provider: t.provider,
  displayName: t.display_name,
  authType: t.auth_type,
  hostingModes: t.deployment_modes as HostingMode[],
  defaultHostingMode: (t.deployment_modes[0] ?? 'cloud') as HostingMode,
  baseUrl: t.probe_base_url,
  testPath: t.probe_path,
  testMethod: t.probe_method,
  authHeader: t.probe_auth_header,
  requiredScopes: t.scopes.map((x) => x.name),
  requiredFields: [...t.required_config],
  secretFields: [...t.secret_fields],
  settings_route: t.settings_route,
  activation_mode: t.activation_mode,
  engine: t.engine,
  test_kind: t.test_kind,
  label_ar: t.label_ar,
  label_en: t.label_en,
  webhook: t.webhook_events.length > 0 ? {
    registerPath: WEBHOOK_REGISTER[t.key]?.registerPath ?? null,
    renewMethod: WEBHOOK_REGISTER[t.key]?.renewMethod ?? 'POST',
    renewBeforeHours: WEBHOOK_REGISTER[t.key]?.renewBeforeHours ?? 24,
    events: [...t.webhook_events],
  } : null,
}));

export function templateById(id: unknown): ConnectorTemplate | null {
  if (typeof id !== 'string') return null;
  return CONNECTOR_TEMPLATES.find((t) => t.id === id) ?? null;
}

export function templateForProvider(provider: unknown): ConnectorTemplate | null {
  if (typeof provider !== 'string') return null;
  return CONNECTOR_TEMPLATES.find((t) => t.provider === provider || t.id === provider) ?? null;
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
  circuit?: unknown;
}

interface SmokeCheck { id: string; status: 'pass' | 'warn' | 'fail'; detail: string }
interface ExpiryAlert { field: string; expires_at: string; days_left: number; level: 'warning' | 'expired' }

export interface ActivationVerdict {
  template: string | null;
  hosting_mode: HostingMode;
  smoke_gate: 'enforce' | 'off';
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

/** Fill a saved config from its template: only blanks, never admin values. */
export function applyTemplateDefaults(config: Json): Json {
  const template = templateById(config.template);
  if (!template) return config;
  const out: Json = { ...config };
  if (!asString(out.hosting_mode)) out.hosting_mode = template.defaultHostingMode;
  if (!asString(out.smoke_gate)) out.smoke_gate = 'enforce';
  const embedded = out.hosting_mode === 'embedded';
  if (!embedded && !asString(out.base_url) && template.baseUrl) out.base_url = template.baseUrl;
  if (!asString(out.test_path) || out.test_path === '/') {
    if (template.testPath !== '/') out.test_path = template.testPath;
  }
  if (!asString(out.auth_header) && template.authHeader) out.auth_header = template.authHeader;
  if (asStrings(out.scopes).length === 0 && template.requiredScopes.length > 0) {
    out.scopes = [...template.requiredScopes];
  }
  return out;
}

/** Granted scopes: the OAuth grant when connected, else what the admin configured. */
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
 * The Smoke Test Gate verdict for one connection: configuration complete,
 * credential sealed in the vault, provider test fresh and green, scopes
 * granted, nothing expired, webhook subscription alive, circuit closed.
 * Warnings (expiring soon, OAuth ready to connect, renewal due) never
 * block Enable; failures always do when the gate is enforced.
 */
export function evaluateActivation(conn: ActivationConnection, now: Date = new Date()): ActivationVerdict {
  const cfg = asJson(conn.config);
  const template = templateById(cfg.template) ?? templateForProvider(conn.provider);
  const hostingMode = (['embedded', 'self_hosted', 'cloud'].includes(asString(cfg.hosting_mode))
    ? asString(cfg.hosting_mode)
    : (template?.defaultHostingMode ?? 'cloud')) as HostingMode;
  const embedded = hostingMode === 'embedded';
  const gate = cfg.smoke_gate === 'off' ? 'off' : (template || cfg.smoke_gate === 'enforce' ? 'enforce' : 'off');
  const authType = asString(conn.auth_type) || template?.authType || 'api_key';
  const checks: SmokeCheck[] = [];
  const add = (id: string, status: SmokeCheck['status'], detail: string) => checks.push({ id, status, detail });
  if (template && template.activation_mode === 'settings_page') {
    add('settings_page', 'fail',
      `This connector is activated on its own settings page (${template.settings_route}), not from this tile.`);
  }
  if (template && template.engine === null) {
    add('engine', 'fail', 'No engine is registered for this connector; it cannot be enabled.');
  }

  // Configuration: template required fields + a reachable provider address.
  const missingFields = (template?.requiredFields ?? []).filter((f) => cfg[f] === undefined || cfg[f] === null || (typeof cfg[f] === 'string' && !asString(cfg[f])));
  if (missingFields.length > 0) {
    add('configuration', 'fail', `Missing required setting(s): ${missingFields.join(', ')}.`);
  } else if (!embedded && authType !== 'none' && !asString(cfg.base_url) && !template?.baseUrl) {
    add('configuration', 'fail', 'A base URL is required for this connector.');
  } else {
    add('configuration', 'pass', embedded ? 'Embedded connector: no external address needed.' : 'Configuration is complete.');
  }

  // Credential: sealed in the Secret Vault, never displayed.
  const hasSecret = conn.has_secret === true;
  const oauthConnected = conn.oauth_connected === true;
  const oauthReady = authType === 'oauth2' && !oauthConnected
    && Boolean(asString(cfg.client_id)) && hasSecret;
  if ((template?.requiredFields.length ?? 0) > 0 && embedded
    && template!.requiredFields.some((f) => !asString(cfg[f]) && typeof cfg[f] !== 'number')) {
    add('credential', 'fail', 'Enter the required settings before enabling; an empty form cannot activate this connector.');
  } else if (embedded || authType === 'none') {
    add('credential', 'pass', 'No external credential is required.');
  } else if (authType === 'oauth2') {
    if (oauthConnected) add('credential', 'pass', 'OAuth tokens are sealed in the Secret Vault.');
    else if (oauthReady) add('credential', 'warn', 'Client secret is sealed; connect the account to finish activation.');
    else add('credential', 'fail', 'Enter the client id and client secret, then connect the account.');
  } else if (hasSecret) {
    add('credential', 'pass', 'Secret is sealed in the Secret Vault and is never displayed.');
  } else {
    add('credential', 'fail', 'Enter the secret once; it is encrypted at rest in the Secret Vault.');
  }

  // Provider test: fresh and green (Test Connection with the real protocol).
  const maxAgeHours = typeof cfg.smoke_max_age_hours === 'number' && cfg.smoke_max_age_hours > 0
    ? cfg.smoke_max_age_hours : 24;
  const lastTestAt = asDate(conn.last_test_at);
  const lastStatus = asString(conn.last_test_status) || null;
  if (oauthReady) {
    add('connection_test', 'warn', 'Test Connection runs after the account is connected.');
  } else if (lastStatus === 'ok' && lastTestAt
    && now.getTime() - lastTestAt.getTime() <= maxAgeHours * 3_600_000) {
    add('connection_test', 'pass', `Last Test Connection passed at ${lastTestAt.toISOString()}.`);
  } else if (lastStatus === 'ok') {
    add('connection_test', gate === 'enforce' ? 'fail' : 'warn', 'The last successful Test Connection is stale; run it again.');
  } else if (lastStatus) {
    add('connection_test', 'fail', `Last Test Connection failed (${lastStatus}); fix the settings and test again.`);
  } else {
    add('connection_test', gate === 'enforce' ? 'fail' : 'warn', 'Run Test Connection before enabling.');
  }

  // Scopes / permissions, verified automatically against the template.
  const required = template?.requiredScopes ?? asStrings(cfg.scopes);
  const granted = grantedScopes(conn, cfg);
  const missing = required.filter((s) => !granted.includes(s));
  if (required.length === 0) add('scopes', 'pass', 'No provider scopes are required.');
  else if (missing.length === 0) add('scopes', 'pass', 'All required scopes are granted.');
  else add('scopes', 'fail', `Missing scope(s): ${missing.join(', ')}.`);

  // Expiry: keys, tokens and subscriptions warn before they lapse.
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

  // Webhook subscription: registered and renewed automatically.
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

  // Circuit breaker state, when the framework recorded one.
  const circuit = asJson(conn.circuit);
  if (asString(circuit.state) === 'open') {
    add('circuit', 'fail', 'Circuit breaker is open after repeated provider failures.');
  } else {
    add('circuit', 'pass', 'Circuit breaker is closed.');
  }

  const passed = checks.every((c) => c.status !== 'fail');
  const enabled = conn.enabled === true;
  const lastError = lastStatus && lastStatus !== 'ok'
    ? (asString(conn.last_test_detail) || lastStatus)
    : (asString(circuit.last_error) || null);
  const status: ActivationVerdict['health']['status'] = !enabled
    ? (checks.some((c) => c.id === 'configuration' && c.status === 'fail') && !hasSecret && !oauthConnected
      ? 'not_configured' : 'disabled')
    : !passed ? 'unhealthy'
      : checks.some((c) => c.status === 'warn') ? 'degraded' : 'healthy';

  return {
    template: template?.id ?? null,
    hosting_mode: hostingMode,
    smoke_gate: gate,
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
