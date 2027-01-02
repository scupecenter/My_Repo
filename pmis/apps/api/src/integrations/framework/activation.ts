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
 * The fourteen connectors (points 13-26) as ready-made connection
 * templates. Each connector's own carrier adds its feature logic; the
 * activation contract above is shared by all of them.
 */
export const CONNECTOR_TEMPLATES: readonly ConnectorTemplate[] = [
  {
    id: 'microsoft-teams', provider: 'microsoft-teams', displayName: 'Microsoft Teams',
    authType: 'oauth2', hostingModes: ['cloud'], defaultHostingMode: 'cloud',
    baseUrl: 'https://graph.microsoft.com', testPath: '/v1.0/me', testMethod: 'GET', authHeader: null,
    requiredScopes: ['Calendars.ReadWrite', 'OnlineMeetings.ReadWrite', 'ChannelMessage.Send'],
    requiredFields: ['tenant_id', 'client_id', 'cloud_type'], secretFields: ['client_secret'],
    webhook: { registerPath: '/v1.0/subscriptions', renewMethod: 'PATCH', renewBeforeHours: 12, events: ['created', 'updated', 'deleted'] },
  },
  {
    id: 'zoom', provider: 'zoom', displayName: 'Zoom',
    authType: 'oauth2', hostingModes: ['cloud'], defaultHostingMode: 'cloud',
    baseUrl: 'https://api.zoom.us', testPath: '/v2/users/me', testMethod: 'GET', authHeader: null,
    requiredScopes: ['meeting:write', 'meeting:read', 'user:read'],
    requiredFields: ['account_id', 'client_id'], secretFields: ['client_secret', 'webhook_secret'],
    webhook: { registerPath: null, renewMethod: 'POST', renewBeforeHours: 24, events: ['meeting.created', 'meeting.updated', 'meeting.deleted'] },
  },
  {
    id: 'google-meet', provider: 'google-meet', displayName: 'Google Meet',
    authType: 'oauth2', hostingModes: ['cloud'], defaultHostingMode: 'cloud',
    baseUrl: 'https://www.googleapis.com', testPath: '/oauth2/v3/userinfo', testMethod: 'GET', authHeader: null,
    requiredScopes: ['https://www.googleapis.com/auth/calendar.events', 'https://www.googleapis.com/auth/meetings.space.created'],
    requiredFields: ['client_id'], secretFields: ['client_secret'],
    webhook: { registerPath: '/calendar/v3/calendars/primary/events/watch', renewMethod: 'POST', renewBeforeHours: 24, events: ['sync'] },
  },
  {
    id: 'connect', provider: 'connect', displayName: 'Connect',
    authType: 'none', hostingModes: ['embedded'], defaultHostingMode: 'embedded',
    baseUrl: null, testPath: '/', testMethod: 'GET', authHeader: null,
    requiredScopes: [], requiredFields: [], secretFields: [], webhook: null,
  },
  {
    id: 'livekit', provider: 'livekit', displayName: 'LiveKit',
    authType: 'api_key', hostingModes: ['embedded', 'self_hosted', 'cloud'], defaultHostingMode: 'embedded',
    baseUrl: null, testPath: '/', testMethod: 'GET', authHeader: null,
    requiredScopes: ['room:create', 'room:join', 'room:record'],
    requiredFields: [], secretFields: ['api_key', 'api_secret'],
    webhook: { registerPath: null, renewMethod: 'POST', renewBeforeHours: 24, events: ['room_started', 'room_finished', 'participant_joined'] },
  },
  {
    id: 'e2e-encryption', provider: 'e2e-encryption', displayName: 'End-to-end encryption',
    authType: 'none', hostingModes: ['embedded'], defaultHostingMode: 'embedded',
    baseUrl: null, testPath: '/', testMethod: 'GET', authHeader: null,
    requiredScopes: [], requiredFields: [], secretFields: [], webhook: null,
  },
  {
    id: 'ai-assistant', provider: 'ai-assistant', displayName: 'AI assistant',
    authType: 'api_key', hostingModes: ['cloud', 'self_hosted'], defaultHostingMode: 'cloud',
    baseUrl: 'https://openrouter.ai', testPath: '/api/v1/models', testMethod: 'GET', authHeader: null,
    requiredScopes: [], requiredFields: ['model'], secretFields: ['api_key'], webhook: null,
  },
  {
    id: 'ai-providers', provider: 'ai-providers', displayName: 'AI providers',
    authType: 'api_key', hostingModes: ['cloud', 'self_hosted'], defaultHostingMode: 'cloud',
    baseUrl: 'https://api.openai.com', testPath: '/v1/models', testMethod: 'GET', authHeader: null,
    requiredScopes: [], requiredFields: ['model'], secretFields: ['api_key'], webhook: null,
  },
  {
    id: 'voice-translation', provider: 'voice-translation', displayName: 'Meeting voice and translation',
    authType: 'api_key', hostingModes: ['cloud', 'self_hosted'], defaultHostingMode: 'cloud',
    baseUrl: null, testPath: '/', testMethod: 'GET', authHeader: null,
    requiredScopes: [], requiredFields: ['model'], secretFields: ['api_key'], webhook: null,
  },
  {
    id: 'sharepoint-onedrive', provider: 'sharepoint-onedrive', displayName: 'SharePoint / OneDrive',
    authType: 'oauth2', hostingModes: ['cloud'], defaultHostingMode: 'cloud',
    baseUrl: 'https://graph.microsoft.com', testPath: '/v1.0/me/drive', testMethod: 'GET', authHeader: null,
    requiredScopes: ['Files.ReadWrite.All', 'Sites.ReadWrite.All'],
    requiredFields: ['tenant_id', 'client_id'], secretFields: ['client_secret'],
    webhook: { registerPath: '/v1.0/subscriptions', renewMethod: 'PATCH', renewBeforeHours: 12, events: ['updated'] },
  },
  {
    id: 'push-notifications', provider: 'push-notifications', displayName: 'Push / Web Push',
    authType: 'none', hostingModes: ['embedded', 'cloud'], defaultHostingMode: 'embedded',
    baseUrl: null, testPath: '/', testMethod: 'GET', authHeader: null,
    requiredScopes: [], requiredFields: [], secretFields: ['vapid_private_key'], webhook: null,
  },
  {
    id: 'smtp-email', provider: 'smtp-email', displayName: 'Email sending (SMTP / API)',
    authType: 'api_key', hostingModes: ['cloud', 'self_hosted'], defaultHostingMode: 'cloud',
    baseUrl: null, testPath: '/', testMethod: 'GET', authHeader: null,
    requiredScopes: [], requiredFields: ['from_address'], secretFields: ['api_key_or_password'], webhook: null,
  },
  {
    id: 'calendar-sync', provider: 'calendar-sync', displayName: 'Calendar sync (Google / Outlook)',
    authType: 'oauth2', hostingModes: ['cloud'], defaultHostingMode: 'cloud',
    baseUrl: 'https://www.googleapis.com', testPath: '/calendar/v3/users/me/calendarList', testMethod: 'GET', authHeader: null,
    requiredScopes: ['https://www.googleapis.com/auth/calendar'],
    requiredFields: ['client_id'], secretFields: ['client_secret'],
    webhook: { registerPath: '/calendar/v3/calendars/primary/events/watch', renewMethod: 'POST', renewBeforeHours: 24, events: ['sync'] },
  },
  {
    id: 's3-storage', provider: 's3-minio', displayName: 'S3 / MinIO storage',
    authType: 'api_key', hostingModes: ['cloud', 'self_hosted'], defaultHostingMode: 'self_hosted',
    baseUrl: null, testPath: '/', testMethod: 'GET', authHeader: null,
    requiredScopes: ['s3:ListBucket', 's3:GetObject', 's3:PutObject', 's3:DeleteObject'],
    requiredFields: ['base_url', 'bucket', 'region'], secretFields: ['s3_credential'],
    webhook: { registerPath: null, renewMethod: 'POST', renewBeforeHours: 24,
      events: ['s3:ObjectCreated:*', 's3:ObjectRemoved:*'] },
  },
  {
    id: 'azure-blob-storage', provider: 'azure-blob', displayName: 'Azure Blob Storage',
    authType: 'api_key', hostingModes: ['cloud'], defaultHostingMode: 'cloud',
    baseUrl: null, testPath: '/', testMethod: 'GET', authHeader: null,
    requiredScopes: ['blob:List', 'blob:Get', 'blob:Put', 'blob:Delete'],
    requiredFields: ['account_name', 'container'], secretFields: ['azure_credential'],
    webhook: { registerPath: null, renewMethod: 'POST', renewBeforeHours: 24,
      events: ['Microsoft.Storage.BlobCreated', 'Microsoft.Storage.BlobDeleted'] },
  },
  {
    id: 'gcs-storage', provider: 'google-cloud-storage', displayName: 'Google Cloud Storage',
    authType: 'api_key', hostingModes: ['cloud'], defaultHostingMode: 'cloud',
    baseUrl: null, testPath: '/', testMethod: 'GET', authHeader: null,
    requiredScopes: ['storage.objects.list', 'storage.objects.get',
      'storage.objects.create', 'storage.objects.delete'],
    requiredFields: ['bucket'], secretFields: ['gcs_credential'],
    webhook: { registerPath: null, renewMethod: 'POST', renewBeforeHours: 24,
      events: ['google.cloud.storage.object.v1.finalized',
        'google.cloud.storage.object.v1.deleted'] },
  },
  {
    id: 'webdav-storage', provider: 'webdav', displayName: 'WebDAV storage',
    authType: 'api_key', hostingModes: ['cloud', 'self_hosted'], defaultHostingMode: 'self_hosted',
    baseUrl: null, testPath: '/', testMethod: 'GET', authHeader: null,
    requiredScopes: ['webdav:PROPFIND', 'webdav:GET', 'webdav:PUT', 'webdav:DELETE'],
    requiredFields: ['base_url'], secretFields: ['webdav_credential'],
    webhook: null,
  },
  {
    id: 'ftp-storage', provider: 'ftp', displayName: 'FTP / FTPS storage',
    authType: 'api_key', hostingModes: ['cloud', 'self_hosted'], defaultHostingMode: 'self_hosted',
    baseUrl: null, testPath: '/', testMethod: 'GET', authHeader: null,
    requiredScopes: ['ftp:LIST', 'ftp:RETR', 'ftp:STOR', 'ftp:DELE'],
    requiredFields: ['host', 'username'], secretFields: ['ftp_credential'],
    webhook: null,
  },
  {
    id: 'sftp-storage', provider: 'sftp', displayName: 'SFTP storage',
    authType: 'api_key', hostingModes: ['cloud', 'self_hosted'], defaultHostingMode: 'self_hosted',
    baseUrl: null, testPath: '/', testMethod: 'GET', authHeader: null,
    requiredScopes: ['sftp:opendir', 'sftp:read', 'sftp:write', 'sftp:remove'],
    requiredFields: ['host', 'username', 'host_key_fingerprint'],
    secretFields: ['sftp_credential'],
    webhook: null,
  },
  {
    id: 'background-jobs', provider: 'background-jobs', displayName: 'Background jobs / automation',
    authType: 'none', hostingModes: ['embedded'], defaultHostingMode: 'embedded',
    baseUrl: null, testPath: '/', testMethod: 'GET', authHeader: null,
    requiredScopes: [], requiredFields: [], secretFields: [], webhook: null,
  },
];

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

  // Configuration: template required fields + a reachable provider address.
  const missingFields = (template?.requiredFields ?? []).filter((f) => !asString(cfg[f]));
  if (missingFields.length > 0) {
    add('configuration', 'fail', `Missing required setting(s): ${missingFields.join(', ')}.`);
  } else if (!embedded && authType !== 'none' && !asString(cfg.base_url) && !template?.baseUrl
    && !(template?.id.endsWith('-storage'))) {
    // Storage drivers address their endpoint by account/bucket/host fields,
    // not always by a base URL (packages 50 + 59).
    add('configuration', 'fail', 'A base URL is required for this connector.');
  } else {
    add('configuration', 'pass', embedded ? 'Embedded connector: no external address needed.' : 'Configuration is complete.');
  }

  // Credential: sealed in the Secret Vault, never displayed.
  const hasSecret = conn.has_secret === true;
  const oauthConnected = conn.oauth_connected === true;
  const oauthReady = authType === 'oauth2' && !oauthConnected
    && Boolean(asString(cfg.client_id)) && hasSecret;
  if (embedded || authType === 'none') {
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
