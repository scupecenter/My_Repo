/**
 * Connector activation templates + Smoke Test Gate (points 11-16).
 *
 * One template per connector the admin can activate from Settings: the
 * deployment choices (cloud / embedded / self-hosted), the config fields and
 * sealed secret fields the screen must collect, the provider permissions
 * (scopes) the smoke test proves one by one, the webhook events whose
 * subscriptions are registered and renewed automatically, and the expiry
 * fields watched for alerts. A template carries defaults only — never a
 * secret — so applying one is data entry, and activation stays impossible
 * until the smoke gate passes on the exact saved configuration.
 */

type DeploymentMode = 'cloud' | 'embedded' | 'self_hosted';

export interface ConnectorTemplate {
  key: string;
  provider: string;
  display_name: string;
  auth_type: 'api_key' | 'oauth2' | 'webhook' | 'none';
  deployment_modes: DeploymentMode[];
  /** Config defaults merged under whatever the admin enters (never secrets). */
  config_defaults: Record<string, unknown>;
  /** Config fields that must be present before the smoke test can pass. */
  required_config: string[];
  /** Sealed secret fields (write-only in Settings, vault-encrypted at rest). */
  secret_fields: string[];
  /** Provider permissions proved individually by the smoke test. */
  scopes: { name: string; purpose: string }[];
  /** Webhook events registered/renewed automatically when supported. */
  webhook_events: string[];
  /** Config keys holding an expiry date watched for advance alerts. */
  expiry_fields: string[];
  /** Smoke checks that must all pass before activation is allowed. */
  smoke_checks: string[];
  /** Settings tab + bilingual labels + OFF default (maps providers 26+46). */
  tab?: string;
  label_en?: string;
  label_ar?: string;
  default_enabled?: boolean;
  /** Maps package metadata: the central catalogue is the only provider list. */
  maps_provider?: 'google' | 'nominatim' | 'osrm' | 'mapbox' | 'here';
  hosts?: string[];
  operations?: string[];
  pagination?: 'cursor' | 'offset' | 'page_token' | 'exclude_ids' | 'none';
  config_fields?: { key: string; kind: 'text' | 'number' | 'boolean' | 'select'; label_en: string; label_ar: string; options?: string[] }[];
  attribution?: string;
}

const T = (t: ConnectorTemplate): ConnectorTemplate => t;

export const CONNECTOR_TEMPLATES: ConnectorTemplate[] = [
  T({
    key: 'teams', provider: 'microsoft_teams', display_name: 'Microsoft Teams', auth_type: 'oauth2',
    deployment_modes: ['cloud'],
    config_defaults: { cloud: 'global', graph_enabled: true, message_format: 'card', auto_create_meetings: true, sync_recording: true, sync_transcript: true },
    required_config: ['tenant_id', 'client_id', 'organizer_upn', 'team_id', 'channel_id', 'channel'],
    secret_fields: ['client_secret', 'webhook_url', 'security_token'],
    scopes: [
      { name: 'Calendars.ReadWrite', purpose: 'Create and update the organizer calendar events behind Connect meetings.' },
      { name: 'OnlineMeetings.ReadWrite.All', purpose: 'Create Teams online meetings and read recordings, transcripts and attendance.' },
      { name: 'ChannelMessage.Send', purpose: 'Post meeting and decision notifications to the configured channel.' },
    ],
    webhook_events: ['channel_message_created', 'online_meeting_recording_ready', 'online_meeting_transcript_ready'],
    expiry_fields: ['secret_expires_at'],
    smoke_checks: ['settings_complete', 'oauth_token', 'scope:Calendars.ReadWrite', 'scope:OnlineMeetings.ReadWrite.All', 'scope:ChannelMessage.Send'],
  }),
  T({
    key: 'zoom', provider: 'zoom', display_name: 'Zoom', auth_type: 'oauth2',
    deployment_modes: ['cloud'],
    config_defaults: { auth_mode: 'server_to_server', api_base_url: 'https://api.zoom.us', oauth_base_url: 'https://zoom.us', auto_create_on_meeting: true, recording_enabled: true, transcript_enabled: true, waiting_room: true },
    required_config: ['account_id', 'client_id'],
    secret_fields: ['client_secret', 'webhook_secret_token'],
    scopes: [
      { name: 'meeting:write', purpose: 'Create, update and cancel Zoom meetings.' },
      { name: 'meeting:read', purpose: 'Read meetings, recordings and attendance for sync.' },
      { name: 'user:read', purpose: 'Prove the connected account in the connection test.' },
    ],
    webhook_events: ['meeting.started', 'meeting.ended', 'recording.completed', 'meeting.participant_joined', 'meeting.participant_left', 'app_deauthorized'],
    expiry_fields: ['secret_expires_at'],
    smoke_checks: ['settings_complete', 'oauth_token', 'account', 'webhook_secret'],
  }),
  T({
    key: 'google_meet', provider: 'google_meet', display_name: 'Google Meet', auth_type: 'oauth2',
    deployment_modes: ['cloud'],
    config_defaults: { calendar_id: 'primary', send_updates: 'all', sync_attendance: true, import_window_days: 30 },
    required_config: ['client_id', 'calendar_id'],
    secret_fields: ['client_secret', 'refresh_token'],
    scopes: [
      { name: 'https://www.googleapis.com/auth/calendar.events', purpose: 'Create Meet conferences and import/sync meeting links and attendance.' },
    ],
    webhook_events: [],
    expiry_fields: ['secret_expires_at'],
    smoke_checks: ['settings_complete', 'oauth_token', 'calendar'],
  }),
  T({
    key: 'connect', provider: 'connect', display_name: 'Connect', auth_type: 'none',
    deployment_modes: ['embedded', 'self_hosted'],
    config_defaults: { max_file_mb: 25, retention_days: 0, link_previews: true, push_notifications: true },
    required_config: [],
    secret_fields: [],
    scopes: [],
    webhook_events: [],
    expiry_fields: [],
    smoke_checks: ['policies_valid'],
  }),
  T({
    key: 'slack', provider: 'slack', display_name: 'Slack', auth_type: 'oauth2',
    deployment_modes: ['cloud'],
    config_defaults: { base_url: 'https://slack.com/api', message_format: 'card' },
    required_config: ['channel'],
    secret_fields: ['webhook_url', 'bot_token', 'signing_secret'],
    scopes: [
      { name: 'chat:write', purpose: 'Post notifications to the configured channel.' },
      { name: 'channels:read', purpose: 'Prove the workspace and channel in the connection test.' },
    ],
    webhook_events: ['message.channels', 'app_mention'],
    expiry_fields: ['secret_expires_at'],
    smoke_checks: ['settings_complete', 'oauth_token'],
  }),
  T({
    key: 'jira', provider: 'jira', display_name: 'Jira', auth_type: 'api_key',
    deployment_modes: ['cloud', 'self_hosted'],
    config_defaults: { direction: 'two_way', conflict_policy: 'manual', sync_interval_minutes: 15 },
    required_config: ['base_url', 'project_key'],
    secret_fields: ['secret'],
    scopes: [{ name: 'read:jira-work', purpose: 'Read issues for two-way sync.' }, { name: 'write:jira-work', purpose: 'Create and update issues from the system.' }],
    webhook_events: ['jira:issue_created', 'jira:issue_updated'],
    expiry_fields: ['secret_expires_at'],
    smoke_checks: ['settings_complete', 'connection'],
  }),
  T({
    key: 'erp', provider: 'erp', display_name: 'ERP / OData', auth_type: 'api_key',
    deployment_modes: ['cloud', 'self_hosted'],
    config_defaults: { direction: 'two_way', conflict_policy: 'manual', sync_interval_minutes: 15 },
    required_config: ['base_url', 'company_code'],
    secret_fields: ['secret'],
    scopes: [],
    webhook_events: [],
    expiry_fields: ['secret_expires_at'],
    smoke_checks: ['settings_complete', 'connection'],
  }),
  T({
    key: 'scim', provider: 'scim', display_name: 'SCIM provisioning', auth_type: 'api_key',
    deployment_modes: ['embedded'],
    config_defaults: {},
    required_config: ['issuer'],
    secret_fields: ['secret'],
    scopes: [],
    webhook_events: [],
    expiry_fields: ['secret_expires_at'],
    smoke_checks: ['settings_complete'],
  }),
  T({
    key: 'esign', provider: 'esign', display_name: 'E-signature', auth_type: 'api_key',
    deployment_modes: ['cloud', 'self_hosted'],
    config_defaults: { provider: 'generic' },
    required_config: ['base_url'],
    secret_fields: ['secret'],
    scopes: [],
    webhook_events: ['envelope_completed', 'envelope_declined'],
    expiry_fields: ['secret_expires_at'],
    smoke_checks: ['settings_complete', 'connection'],
  }),
  T({
    key: 'release', provider: 'release', display_name: 'Release publishing', auth_type: 'webhook',
    deployment_modes: ['cloud', 'self_hosted'],
    config_defaults: { push_path: '/releases', test_path: '/' },
    required_config: ['base_url'],
    secret_fields: ['secret'],
    scopes: [],
    webhook_events: ['release_published'],
    expiry_fields: ['secret_expires_at'],
    smoke_checks: ['settings_complete', 'connection'],
  }),
  T({
    key: 'livekit', provider: 'livekit', display_name: 'LiveKit', auth_type: 'api_key',
    deployment_modes: ['embedded', 'self_hosted', 'cloud'],
    config_defaults: { deployment_mode: 'embedded' },
    required_config: [],
    secret_fields: ['api_key', 'api_secret'],
    scopes: [{ name: 'room:create', purpose: 'Create meeting rooms.' }, { name: 'room:join', purpose: 'Join meeting rooms.' }, { name: 'room:record', purpose: 'Record meetings.' }],
    webhook_events: ['room_started', 'room_finished', 'participant_joined'],
    expiry_fields: ['secret_expires_at'],
    smoke_checks: ['settings_complete', 'connection'],
  }),
  T({
    key: 'e2e', provider: 'e2e-encryption', display_name: 'End-to-end encryption', auth_type: 'none',
    deployment_modes: ['embedded'],
    config_defaults: { scope: 'dms_and_groups' },
    required_config: [], secret_fields: [], scopes: [], webhook_events: [], expiry_fields: [],
    smoke_checks: ['settings_complete'],
  }),
  T({
    key: 'ai_assistant', provider: 'ai-assistant', display_name: 'AI assistant', auth_type: 'api_key',
    deployment_modes: ['cloud', 'self_hosted'],
    config_defaults: { base_url: 'https://openrouter.ai' },
    required_config: ['model'], secret_fields: ['api_key'], scopes: [], webhook_events: [],
    expiry_fields: ['secret_expires_at'], smoke_checks: ['settings_complete', 'connection'],
  }),
  T({
    key: 'ai_providers', provider: 'ai-providers', display_name: 'AI providers', auth_type: 'api_key',
    deployment_modes: ['cloud', 'self_hosted'],
    config_defaults: { base_url: 'https://api.openai.com' },
    required_config: ['model'], secret_fields: ['api_key'], scopes: [], webhook_events: [],
    expiry_fields: ['secret_expires_at'], smoke_checks: ['settings_complete', 'connection'],
  }),
  T({
    key: 'voice_translation', provider: 'voice-translation', display_name: 'Meeting voice and translation', auth_type: 'api_key',
    deployment_modes: ['cloud', 'self_hosted'],
    config_defaults: {},
    required_config: ['model'], secret_fields: ['api_key'], scopes: [], webhook_events: [],
    expiry_fields: ['secret_expires_at'], smoke_checks: ['settings_complete', 'connection'],
  }),
  T({
    key: 'sharepoint', provider: 'sharepoint-onedrive', display_name: 'SharePoint / OneDrive', auth_type: 'oauth2',
    deployment_modes: ['cloud'],
    config_defaults: { cloud: 'global' },
    required_config: ['tenant_id', 'client_id'], secret_fields: ['client_secret'],
    scopes: [{ name: 'Files.ReadWrite.All', purpose: 'Sync project and register files.' }, { name: 'Sites.ReadWrite.All', purpose: 'Manage site libraries and folders.' }],
    webhook_events: ['updated'], expiry_fields: ['secret_expires_at'],
    smoke_checks: ['settings_complete', 'oauth_token'],
  }),
  T({
    key: 'push', provider: 'push-notifications', display_name: 'Push / Web Push', auth_type: 'none',
    deployment_modes: ['embedded', 'cloud'],
    config_defaults: { push_notifications: true },
    required_config: [], secret_fields: ['vapid_private_key'], scopes: [], webhook_events: [],
    expiry_fields: [], smoke_checks: ['settings_complete'],
  }),
  T({
    key: 'smtp', provider: 'smtp-email', display_name: 'Email sending (SMTP / API)', auth_type: 'api_key',
    deployment_modes: ['cloud', 'self_hosted'],
    config_defaults: {},
    required_config: ['from_address'], secret_fields: ['api_key_or_password'], scopes: [], webhook_events: [],
    expiry_fields: ['secret_expires_at'], smoke_checks: ['settings_complete', 'connection'],
  }),
  T({
    key: 'calendar_sync', provider: 'calendar-sync', display_name: 'Calendar sync (Google / Outlook)', auth_type: 'oauth2',
    deployment_modes: ['cloud'],
    config_defaults: { calendar_id: 'primary', direction: 'two_way' },
    required_config: ['client_id'], secret_fields: ['client_secret'],
    scopes: [{ name: 'https://www.googleapis.com/auth/calendar', purpose: 'Two-way calendar sync.' }],
    webhook_events: ['sync'], expiry_fields: ['secret_expires_at'],
    smoke_checks: ['settings_complete', 'oauth_token'],
  }),
  T({
    key: 'background_jobs', provider: 'background-jobs', display_name: 'Background jobs / automation', auth_type: 'none',
    deployment_modes: ['embedded'],
    config_defaults: {},
    required_config: [], secret_fields: [], scopes: [], webhook_events: [], expiry_fields: [],
    smoke_checks: ['settings_complete'],
  }),
  T({
    key: 'google_maps', provider: 'google-maps', display_name: 'Google Maps', auth_type: 'api_key',
    deployment_modes: ['cloud'], tab: 'maps', label_en: 'Google Maps', label_ar: 'خرائط جوجل', default_enabled: false,
    maps_provider: 'google', hosts: ['geocode.googleapis.com', 'places.googleapis.com', 'routes.googleapis.com', 'tile.googleapis.com'],
    operations: ['geocode', 'reverse', 'places', 'route', 'tiles', 'test'], pagination: 'page_token',
    config_defaults: { region: '', language: 'ar', layer: 'roadmap', features: { geocoding: true, places: true, routing: true, tiles: true } },
    config_fields: [
      { key: 'language', kind: 'text', label_en: 'Language', label_ar: 'اللغة' },
      { key: 'region', kind: 'text', label_en: 'Region', label_ar: 'المنطقة' },
      { key: 'layer', kind: 'select', label_en: 'Tile layer', label_ar: 'طبقة البلاطات', options: ['roadmap', 'satellite'] },
    ],
    required_config: [], secret_fields: ['api_key'],
    scopes: [{ name: 'geocoding', purpose: 'Address lookup through the server.' }, { name: 'places', purpose: 'Place search.' }, { name: 'routes', purpose: 'Routing.' }, { name: 'tiles', purpose: 'Map tiles.' }],
    webhook_events: [], expiry_fields: ['secret_expires_at'], smoke_checks: ['settings_complete', 'connection'],
    attribution: 'Google Maps',
  }),
  T({
    key: 'nominatim', provider: 'nominatim', display_name: 'Nominatim (OpenStreetMap)', auth_type: 'none',
    deployment_modes: ['cloud', 'self_hosted'], tab: 'maps', label_en: 'Nominatim (OpenStreetMap)', label_ar: 'نوميناتيم (خرائط الشارع المفتوح)', default_enabled: false,
    maps_provider: 'nominatim', hosts: ['nominatim.openstreetmap.org', 'tile.openstreetmap.org'],
    operations: ['geocode', 'reverse', 'places', 'tiles', 'test'], pagination: 'exclude_ids',
    config_defaults: { base_url: 'https://nominatim.openstreetmap.org', language: 'ar', country_codes: '', limit: 10, features: { geocoding: true, places: true, tiles: true } },
    config_fields: [
      { key: 'base_url', kind: 'text', label_en: 'Base URL', label_ar: 'الرابط الأساسي' },
      { key: 'language', kind: 'text', label_en: 'Language', label_ar: 'اللغة' },
      { key: 'country_codes', kind: 'text', label_en: 'Country codes', label_ar: 'رموز الدول' },
      { key: 'limit', kind: 'number', label_en: 'Page size', label_ar: 'حجم الصفحة' },
    ],
    required_config: [], secret_fields: [],
    scopes: [{ name: 'geocoding', purpose: 'Address lookup and reverse geocoding.' }, { name: 'tiles', purpose: 'OpenStreetMap tiles.' }],
    webhook_events: [], expiry_fields: [], smoke_checks: ['settings_complete', 'connection'],
    attribution: '© OpenStreetMap contributors',
  }),
  T({
    key: 'osrm', provider: 'osrm', display_name: 'OSRM routing', auth_type: 'none',
    deployment_modes: ['cloud', 'self_hosted'], tab: 'maps', label_en: 'OSRM routing', label_ar: 'التوجيه OSRM', default_enabled: false,
    maps_provider: 'osrm', hosts: ['router.project-osrm.org'], operations: ['route', 'test'], pagination: 'none',
    config_defaults: { base_url: 'https://router.project-osrm.org', profile: 'driving', features: { routing: true } },
    config_fields: [
      { key: 'base_url', kind: 'text', label_en: 'Base URL', label_ar: 'الرابط الأساسي' },
      { key: 'profile', kind: 'select', label_en: 'Profile', label_ar: 'الملف', options: ['driving', 'cycling', 'walking'] },
    ],
    required_config: [], secret_fields: [],
    scopes: [{ name: 'routing', purpose: 'Route distance, duration and polyline.' }],
    webhook_events: [], expiry_fields: [], smoke_checks: ['settings_complete', 'connection'],
    attribution: 'OSRM / OpenStreetMap contributors',
  }),
  T({
    key: 'mapbox', provider: 'mapbox', display_name: 'Mapbox', auth_type: 'api_key',
    deployment_modes: ['cloud'], tab: 'maps', label_en: 'Mapbox', label_ar: 'ماب بوكس', default_enabled: false,
    maps_provider: 'mapbox', hosts: ['api.mapbox.com'],
    operations: ['geocode', 'reverse', 'places', 'route', 'tiles', 'test'], pagination: 'none',
    config_defaults: { language: 'ar', country: '', profile: 'driving', style: 'mapbox/streets-v12', features: { geocoding: true, places: true, routing: true, tiles: true } },
    config_fields: [
      { key: 'language', kind: 'text', label_en: 'Language', label_ar: 'اللغة' },
      { key: 'country', kind: 'text', label_en: 'Country', label_ar: 'الدولة' },
      { key: 'profile', kind: 'select', label_en: 'Profile', label_ar: 'الملف', options: ['driving', 'walking', 'cycling'] },
      { key: 'style', kind: 'text', label_en: 'Tile style', label_ar: 'نمط البلاطات' },
    ],
    required_config: [], secret_fields: ['access_token'],
    scopes: [{ name: 'geocoding', purpose: 'Forward and reverse geocoding.' }, { name: 'directions', purpose: 'Routing.' }, { name: 'tiles', purpose: 'Map tiles.' }],
    webhook_events: [], expiry_fields: ['secret_expires_at'], smoke_checks: ['settings_complete', 'connection'],
    attribution: '© Mapbox © OpenStreetMap',
  }),
  T({
    key: 'here', provider: 'here', display_name: 'HERE Maps', auth_type: 'api_key',
    deployment_modes: ['cloud'], tab: 'maps', label_en: 'HERE Maps', label_ar: 'خرائط هير', default_enabled: false,
    maps_provider: 'here', hosts: ['geocode.search.hereapi.com', 'revgeocode.search.hereapi.com', 'discover.search.hereapi.com', 'router.hereapi.com', 'maps.hereapi.com'],
    operations: ['geocode', 'reverse', 'places', 'route', 'tiles', 'test'], pagination: 'offset',
    config_defaults: { language: 'ar', country: '', transport_mode: 'car', limit: 20, features: { geocoding: true, places: true, routing: true, tiles: true } },
    config_fields: [
      { key: 'language', kind: 'text', label_en: 'Language', label_ar: 'اللغة' },
      { key: 'country', kind: 'text', label_en: 'Country', label_ar: 'الدولة' },
      { key: 'transport_mode', kind: 'select', label_en: 'Transport mode', label_ar: 'وسيلة النقل', options: ['car', 'truck', 'pedestrian', 'bicycle'] },
      { key: 'limit', kind: 'number', label_en: 'Page size', label_ar: 'حجم الصفحة' },
    ],
    required_config: [], secret_fields: ['api_key'],
    scopes: [{ name: 'geocoding', purpose: 'Geocoding and discover.' }, { name: 'routing', purpose: 'Routing.' }, { name: 'tiles', purpose: 'Map tiles.' }],
    webhook_events: [], expiry_fields: ['secret_expires_at'], smoke_checks: ['settings_complete', 'connection'],
    attribution: '© HERE',
  }),
];

export const connectorTemplate = (key: string): ConnectorTemplate | null =>
  CONNECTOR_TEMPLATES.find((t) => t.key === key) ?? null;

export interface SmokeCheck { name: string; ok: boolean; detail: string }
export interface SmokeResult {
  ok: boolean;
  checks: SmokeCheck[];
  missing_checks: string[];
  failed_checks: string[];
}

/**
 * The Smoke Test Gate: activation is allowed only when every check the
 * template requires ran and passed. A check that never ran is a failure,
 * never a silent pass, and the failing/missing names are reported so the
 * admin fixes exactly what the provider refused (wrong secret, missing
 * scope, unreachable endpoint).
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
  // The first secret field is the credential activation cannot proceed
  // without; the rest are feature credentials proved by their own checks.
  const primary = template.secret_fields[0];
  if (primary && !secretFieldNames.includes(primary)) missing.push(primary);
  return missing;
}

export type ExpiryState = 'ok' | 'expiring_soon' | 'expired' | 'unknown';

/** Classify a credential/subscription expiry for advance alerts (30/7 days). */
export function expiryState(expiresAt: string | Date | null | undefined, now = new Date()): ExpiryState {
  if (!expiresAt) return 'unknown';
  const t = expiresAt instanceof Date ? expiresAt.getTime() : Date.parse(expiresAt);
  if (!Number.isFinite(t)) return 'unknown';
  const days = (t - now.getTime()) / 86_400_000;
  if (days < 0) return 'expired';
  if (days <= 30) return 'expiring_soon';
  return 'ok';
}

/** Health roll-up shown on the connector health screen. */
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
