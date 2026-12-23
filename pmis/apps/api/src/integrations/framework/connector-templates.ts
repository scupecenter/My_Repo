/**
 * Connector templates and the smoke-test gate (points 11, 12 and 33): one
 * activation contract for every connector in scope — the admin picks a ready
 * template, enters the data/key from the screen, the secret is sealed in the
 * vault and never shown, Test Connection runs the provider protocol, and the
 * connector may be enabled only when the smoke gate passes. Templates carry
 * the provider endpoints, auth shape, required fields and scopes so no
 * connector invents its own settings system.
 */
export interface ConnectorTemplate {
  key: string;
  provider: string;
  displayName: string;
  authType: 'api_key' | 'oauth2' | 'basic' | 'none';
  baseUrl: string;
  testPath: string;
  requiredFields: string[];
  secretFields: string[];
  scopes: string[];
  webhook: boolean;
}

export const CONNECTOR_TEMPLATES: ConnectorTemplate[] = [
  {
    key: 'web_push_vapid',
    provider: 'web_push',
    displayName: 'Push / Web Push (VAPID)',
    authType: 'none',
    baseUrl: '',
    testPath: '',
    requiredFields: ['subject'],
    secretFields: ['private_key'],
    scopes: [],
    webhook: false,
  },
  {
    key: 'email_resend',
    provider: 'resend',
    displayName: 'Email API (Resend)',
    authType: 'api_key',
    baseUrl: 'https://api.resend.com',
    testPath: '/domains',
    requiredFields: ['from'],
    secretFields: ['api_key'],
    scopes: [],
    webhook: true,
  },
  {
    key: 'email_sendgrid',
    provider: 'sendgrid',
    displayName: 'Email API (SendGrid)',
    authType: 'api_key',
    baseUrl: 'https://api.sendgrid.com',
    testPath: '/v3/user/profile',
    requiredFields: ['from'],
    secretFields: ['api_key'],
    scopes: ['mail.send'],
    webhook: true,
  },
  {
    key: 'email_mailgun',
    provider: 'mailgun',
    displayName: 'Email API (Mailgun)',
    authType: 'basic',
    baseUrl: 'https://api.mailgun.net',
    testPath: '/v3/domains',
    requiredFields: ['from', 'domain'],
    secretFields: ['api_key'],
    scopes: [],
    webhook: true,
  },
  {
    key: 'calendar_google',
    provider: 'google_calendar',
    displayName: 'Calendar sync (Google)',
    authType: 'oauth2',
    baseUrl: 'https://www.googleapis.com/calendar/v3',
    testPath: '/users/me/calendarList',
    requiredFields: ['client_id', 'calendar_id', 'direction'],
    secretFields: ['client_secret', 'refresh_token'],
    scopes: ['https://www.googleapis.com/auth/calendar.events'],
    webhook: true,
  },
  {
    key: 'calendar_outlook',
    provider: 'outlook_calendar',
    displayName: 'Calendar sync (Outlook)',
    authType: 'oauth2',
    baseUrl: 'https://graph.microsoft.com/v1.0',
    testPath: '/me/calendars',
    requiredFields: ['tenant_id', 'client_id', 'calendar_id', 'direction'],
    secretFields: ['client_secret', 'refresh_token'],
    scopes: ['Calendars.ReadWrite', 'offline_access'],
    webhook: true,
  },
  {
    key: 'heartbeat_monitor',
    provider: 'heartbeat',
    displayName: 'External heartbeat monitor',
    authType: 'none',
    baseUrl: '',
    testPath: '/health',
    requiredFields: ['ping_url', 'interval_minutes'],
    secretFields: [],
    scopes: [],
    webhook: false,
  },
];

export function templateByKey(key: string): ConnectorTemplate | null {
  return CONNECTOR_TEMPLATES.find((t) => t.key === key) ?? null;
}

export interface SmokeInput {
  configured: boolean;
  enabled: boolean;
  lastTestStatus: string | null;
  lastTestAt: string | null;
  scopesGranted: string[];
  scopesRequired: string[];
  secretExpiresAt: string | null;
  webhookRegistered: boolean;
  webhookRequired: boolean;
  now: Date;
}

export interface SmokeResult {
  /** The connector may be switched on. */
  canEnable: boolean;
  /** Healthy right now (enabled and the gate still passes). */
  healthy: boolean;
  blockers: string[];
  warnings: string[];
}

/**
 * The smoke gate: enabling is refused until the connection test passed with
 * the stored credential, the required scopes are granted and (where the
 * provider needs it) the webhook subscription is registered. A secret or
 * subscription expiring inside 14 days warns but does not block.
 */
export function evaluateSmokeGate(input: SmokeInput): SmokeResult {
  const blockers: string[] = [];
  const warnings: string[] = [];
  if (!input.configured) blockers.push('not_configured');
  if (input.lastTestStatus !== 'ok') blockers.push('connection_test_not_passed');
  const missingScopes = input.scopesRequired.filter((s) => !input.scopesGranted.includes(s));
  if (missingScopes.length > 0) blockers.push(`missing_scopes:${missingScopes.join(',')}`);
  if (input.webhookRequired && !input.webhookRegistered) blockers.push('webhook_not_registered');
  if (input.secretExpiresAt) {
    const leftMs = Date.parse(input.secretExpiresAt) - input.now.getTime();
    if (Number.isFinite(leftMs) && leftMs < 0) blockers.push('secret_expired');
    else if (Number.isFinite(leftMs) && leftMs < 14 * 24 * 3600_000) warnings.push('secret_expires_within_14_days');
  }
  const canEnable = blockers.length === 0;
  return { canEnable, healthy: input.enabled && canEnable, blockers, warnings };
}

/** Health rollup for the connector health screen: one word plus the counts behind it. */
export function connectorHealthWord(results: SmokeResult[]): 'healthy' | 'degraded' | 'failing' | 'idle' {
  if (results.length === 0) return 'idle';
  const healthy = results.filter((r) => r.healthy).length;
  if (healthy === results.length) return 'healthy';
  return healthy === 0 ? 'failing' : 'degraded';
}
