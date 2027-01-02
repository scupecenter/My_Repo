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
  /** Central catalog tab (security) and OFF-by-default activation, ar/en. */
  catalog_tab?: string;
  default_enabled?: boolean;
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
  /** INT-05: a tile is visible/available only when this runtime resolves. */
  runtime?: { settings_route: string; test_route: string; job_code: string | null };
  /** CON-04: the ONE registry row. Every tile declares where its real
   * settings live, how it activates, which engine consumes it (null = no
   * engine is registered, so the tile is hidden and cannot be enabled),
   * and how Test Connection proves it. activation.ts derives its view
   * from this table; there is no second registry. */
  label_ar: string;
  label_en: string;
  settings_route: string;
  activation_mode: 'framework' | 'settings_page' | 'embedded_engine';
  engine: string | null;
  test_kind: 'provider_probe' | 'engine_health' | 'settings_page';
  probe_base_url: string | null;
  probe_path: string;
  probe_method: 'GET' | 'POST';
  probe_auth_header: string | null;
  /** Secret fields that must ALL be sealed before Enable (default: first). */
  required_secret_fields?: string[];
}

type TileMeta = Pick<ConnectorTemplate,
  'label_ar' | 'label_en' | 'settings_route' | 'activation_mode' | 'engine'
  | 'test_kind' | 'probe_base_url' | 'probe_path' | 'probe_method' | 'probe_auth_header'
  | 'required_secret_fields'>;
/** A registry row before TILE_META is merged in below (throws if missing). */
type TemplateSeed = Omit<ConnectorTemplate, keyof TileMeta> & Partial<TileMeta>;
const T = (t: TemplateSeed): ConnectorTemplate => t as ConnectorTemplate;

export const CONNECTOR_TEMPLATES: ConnectorTemplate[] = ([
  // Tile metadata (label/settings_route/engine/probe) is merged from
  // TILE_META below into every row before any consumer reads the table.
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
    config_defaults: {},
    required_config: ['max_file_mb', 'retention_days'],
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
    required_config: ['base_url'],
    secret_fields: ['api_key', 'api_secret'],
    scopes: [{ name: 'room:create', purpose: 'Create meeting rooms.' }, { name: 'room:join', purpose: 'Join meeting rooms.' }, { name: 'room:record', purpose: 'Record meetings.' }],
    webhook_events: ['room_started', 'room_finished', 'participant_joined'],
    expiry_fields: ['secret_expires_at'],
    smoke_checks: ['settings_complete', 'connection'],
  }),
  T({
    key: 'e2e', provider: 'e2e-encryption', display_name: 'End-to-end encryption', auth_type: 'none',
    deployment_modes: ['embedded'],
    config_defaults: {},
    required_config: ['scope'], secret_fields: [], scopes: [], webhook_events: [], expiry_fields: [],
    smoke_checks: ['settings_complete', 'connection'],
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
    config_defaults: {},
    required_config: ['vapid_public_key', 'vapid_subject'], secret_fields: ['vapid_private_key'], scopes: [], webhook_events: [],
    expiry_fields: [], smoke_checks: ['settings_complete', 'connection'],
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
    key: 'kms_hsm', provider: 'kms-hsm', display_name: 'KMS / HSM / PKCS#11', auth_type: 'api_key',
    catalog_tab: 'security', default_enabled: false,
    label_ar: 'إدارة المفاتيح / وحدة أمن العتاد', label_en: 'KMS / HSM / PKCS#11',
    deployment_modes: ['cloud', 'self_hosted'],
    config_defaults: {
      imposed: false, provider: 'aws_kms', pkcs11_mode: 'network_https',
      // Central connector contract (one engine, package 1): key-metadata
      // sync mapping/conflict/pagination and delivery reliability ride the
      // shared field_map, automation_event_outbox and intfw_events log.
      direction: 'outbound', conflict_policy: 'manual', sync_interval_minutes: 15,
      field_map: [
        { source: 'key_id', target: 'kid', required: true, transform: 'trim' },
        { source: 'provider', target: 'provider', transform: 'lower' },
        { source: 'key_version', target: 'key_version', transform: 'number' },
      ],
      pagination: { style: 'cursor', page_size: 100 },
      retry: { max_attempts: 5, backoff_minutes: [1, 5, 15, 60] },
      dead_letter: true, outbox: 'automation_event_outbox', delivery_log: 'intfw_events',
    },
    required_config: ['provider', 'key_id', 'endpoint'],
    secret_fields: ['key_provider_secret'],
    scopes: [{ name: 'sign', purpose: 'Sign inside the provider; the private key never enters this system.' }, { name: 'verify', purpose: 'Verify artefacts inside the provider through the rotation overlap.' }],
    webhook_events: [],
    expiry_fields: ['secret_expires_at'],
    smoke_checks: ['settings_complete', 'connection'],
  }),
  T({
    key: 'background_jobs', provider: 'background-jobs', display_name: 'Background jobs / automation', auth_type: 'none',
    deployment_modes: ['embedded'],
    config_defaults: {},
    required_config: ['job_code'], secret_fields: [], scopes: [], webhook_events: [], expiry_fields: [],
    smoke_checks: ['settings_complete', 'connection'],
  }),
  T({
    key: 'servicenow', provider: 'servicenow', display_name: 'ServiceNow', auth_type: 'api_key',
    deployment_modes: ['cloud', 'self_hosted'],
    config_defaults: { direction: 'two_way', sync_interval_minutes: 15, table: 'incident' },
    required_config: ['base_url'], secret_fields: ['secret'],
    scopes: [{ name: 'incident:read', purpose: 'Read incidents for two-way sync.' }, { name: 'incident:write', purpose: 'Create and update incidents.' }],
    webhook_events: ['incident.created', 'incident.updated'], expiry_fields: ['secret_expires_at'],
    smoke_checks: ['settings_complete', 'connection'],
    runtime: { settings_route: '/settings/integrations/connections/servicenow', test_route: '/settings/integrations/connections/servicenow/test', job_code: 'itsm_sync' },
  }),
  T({
    key: 'zendesk', provider: 'zendesk', display_name: 'Zendesk', auth_type: 'api_key',
    deployment_modes: ['cloud'],
    config_defaults: { direction: 'two_way', sync_interval_minutes: 15 },
    required_config: ['base_url'], secret_fields: ['secret'],
    scopes: [{ name: 'tickets:read', purpose: 'Read tickets for two-way sync.' }, { name: 'tickets:write', purpose: 'Create and update tickets.' }],
    webhook_events: ['ticket.created', 'ticket.updated'], expiry_fields: ['secret_expires_at'],
    smoke_checks: ['settings_complete', 'connection'],
    runtime: { settings_route: '/settings/integrations/connections/zendesk', test_route: '/settings/integrations/connections/zendesk/test', job_code: 'itsm_sync' },
  }),

] as unknown as ConnectorTemplate[]);

const INTEGRATIONS_ROUTE = '/admin/settings/security/integrations';
const probe = (base: string | null, path = '/', method: 'GET' | 'POST' = 'GET'): Pick<TileMeta, 'probe_base_url' | 'probe_path' | 'probe_method' | 'probe_auth_header'> =>
  ({ probe_base_url: base, probe_path: path, probe_method: method, probe_auth_header: null });
/** CON-04 tile metadata, keyed by template key, merged into the one table.
 * settings_page tiles only open the real settings page that owns the engine
 * (SMTP, push, AI, KMS, SharePoint, SCIM); they store no second secret here.
 * engine:null tiles (LiveKit, calendar sync) have no registered consumer in
 * this codebase and are hidden until an engine registers. */
const TILE_META: Record<string, TileMeta> = {
  teams: { label_ar: 'مايكروسوفت تيمز', label_en: 'Microsoft Teams', settings_route: INTEGRATIONS_ROUTE, activation_mode: 'framework', engine: 'external-integrations.teams', test_kind: 'provider_probe', ...probe('https://graph.microsoft.com', '/v1.0/me') },
  zoom: { label_ar: 'زوم', label_en: 'Zoom', settings_route: INTEGRATIONS_ROUTE, activation_mode: 'framework', engine: 'external-integrations.zoom', test_kind: 'provider_probe', ...probe('https://api.zoom.us', '/v2/users/me') },
  google_meet: { label_ar: 'جوجل ميت', label_en: 'Google Meet', settings_route: INTEGRATIONS_ROUTE, activation_mode: 'framework', engine: 'external-integrations.google-meet', test_kind: 'provider_probe', ...probe('https://www.googleapis.com', '/oauth2/v3/userinfo') },
  connect: { label_ar: 'الاتصال الداخلي', label_en: 'Connect', settings_route: '/admin/settings/connect/advanced', activation_mode: 'embedded_engine', engine: 'connect-advanced', test_kind: 'engine_health', ...probe(null) },
  slack: { label_ar: 'سلاك', label_en: 'Slack', settings_route: INTEGRATIONS_ROUTE, activation_mode: 'framework', engine: 'integrations.slack', test_kind: 'provider_probe', ...probe('https://slack.com/api', '/auth.test', 'POST') },
  jira: { label_ar: 'جيرا', label_en: 'Jira', settings_route: INTEGRATIONS_ROUTE, activation_mode: 'framework', engine: 'external-integrations.jira', test_kind: 'provider_probe', ...probe(null, '/rest/api/3/myself') },
  erp: { label_ar: 'نظام تخطيط الموارد', label_en: 'ERP / OData', settings_route: INTEGRATIONS_ROUTE, activation_mode: 'framework', engine: 'integrations.erp', test_kind: 'provider_probe', ...probe(null) },
  scim: { label_ar: 'تزويد المستخدمين SCIM', label_en: 'SCIM provisioning', settings_route: '/admin/settings/security/sso', activation_mode: 'settings_page', engine: 'external-integrations.scim', test_kind: 'settings_page', ...probe(null) },
  esign: { label_ar: 'التوقيع الإلكتروني', label_en: 'E-signature', settings_route: INTEGRATIONS_ROUTE, activation_mode: 'framework', engine: 'external-integrations.esign', test_kind: 'provider_probe', ...probe(null) },
  release: { label_ar: 'نشر الإصدارات', label_en: 'Release publishing', settings_route: INTEGRATIONS_ROUTE, activation_mode: 'framework', engine: 'external-integrations.release', test_kind: 'provider_probe', ...probe(null) },
  livekit: { label_ar: 'لايف كيت', label_en: 'LiveKit', settings_route: '/admin/settings/data/external-services', activation_mode: 'framework', engine: null, test_kind: 'provider_probe', ...probe(null), required_secret_fields: ['api_key', 'api_secret'] },
  e2e: { label_ar: 'التشفير من الطرف إلى الطرف', label_en: 'End-to-end encryption', settings_route: '/admin/settings/connect/advanced', activation_mode: 'embedded_engine', engine: 'connect-advanced.e2e', test_kind: 'engine_health', ...probe(null) },
  ai_assistant: { label_ar: 'مساعد الذكاء الاصطناعي', label_en: 'AI assistant', settings_route: '/admin/settings/ai/config', activation_mode: 'settings_page', engine: 'ai.service', test_kind: 'settings_page', ...probe('https://openrouter.ai', '/api/v1/models') },
  ai_providers: { label_ar: 'مزودو الذكاء الاصطناعي', label_en: 'AI providers', settings_route: '/admin/settings/ai/config', activation_mode: 'settings_page', engine: 'ai.service', test_kind: 'settings_page', ...probe('https://api.openai.com', '/v1/models') },
  voice_translation: { label_ar: 'صوت الاجتماعات والترجمة', label_en: 'Meeting voice and translation', settings_route: '/admin/settings/ai/config', activation_mode: 'settings_page', engine: 'ai.meeting-transcription', test_kind: 'settings_page', ...probe(null) },
  sharepoint: { label_ar: 'شيربوينت / ون درايف', label_en: 'SharePoint / OneDrive', settings_route: INTEGRATIONS_ROUTE, activation_mode: 'settings_page', engine: 'integrations.m365-files', test_kind: 'settings_page', ...probe('https://graph.microsoft.com', '/v1.0/me/drive') },
  push: { label_ar: 'إشعارات الدفع', label_en: 'Push / Web Push', settings_route: '/admin/settings/alerts/push', activation_mode: 'settings_page', engine: 'push.service', test_kind: 'settings_page', ...probe(null) },
  smtp: { label_ar: 'إرسال البريد', label_en: 'Email sending (SMTP / API)', settings_route: '/admin/settings/alerts/mail', activation_mode: 'settings_page', engine: 'mail.service', test_kind: 'settings_page', ...probe(null) },
  calendar_sync: { label_ar: 'مزامنة التقويم', label_en: 'Calendar sync (Google / Outlook)', settings_route: '/admin/settings/ai/config', activation_mode: 'framework', engine: null, test_kind: 'provider_probe', ...probe('https://www.googleapis.com', '/calendar/v3/users/me/calendarList') },
  kms_hsm: { label_ar: 'إدارة المفاتيح / وحدة أمن العتاد', label_en: 'KMS / HSM / PKCS#11', settings_route: '/admin/settings/security/trust', activation_mode: 'settings_page', engine: 'trust.kms-provider', test_kind: 'settings_page', ...probe(null) },
  background_jobs: { label_ar: 'المهام الخلفية والأتمتة', label_en: 'Background jobs / automation', settings_route: '/admin/settings/alerts/automation', activation_mode: 'embedded_engine', engine: 'jobs.durable-jobs', test_kind: 'engine_health', ...probe(null) },
  servicenow: { label_ar: 'سيرفس ناو', label_en: 'ServiceNow', settings_route: INTEGRATIONS_ROUTE, activation_mode: 'framework', engine: 'integrations.itsm', test_kind: 'provider_probe', ...probe(null, '/api/now/table/incident?sysparm_limit=1') },
  zendesk: { label_ar: 'زندسك', label_en: 'Zendesk', settings_route: INTEGRATIONS_ROUTE, activation_mode: 'framework', engine: 'integrations.itsm', test_kind: 'provider_probe', ...probe(null, '/api/v2/tickets.json?page[size]=1') },
};
for (const t of CONNECTOR_TEMPLATES) {
  const meta = TILE_META[t.key];
  if (!meta) throw new Error(`connector template ${t.key} has no CON-04 tile metadata`);
  Object.assign(t, meta);
  t.label_en = t.label_en || t.display_name;
  t.runtime ??= { settings_route: `/settings/integrations/connections/${t.key}`,
    test_route: `/settings/integrations/connections/${t.key}/test`,
    job_code: ({ teams: 'teams_dispatch', slack: 'slack_dispatch', jira: 'jira_sync', erp: 'ext_sync', push: 'mobile_push', background_jobs: 'durable_jobs' } as Record<string, string>)[t.key] ?? null };
}
export const connectorTemplate = (key: string): ConnectorTemplate | null =>
  CONNECTOR_TEMPLATES.find((t) => t.key === key) ?? null;
/** INT-05: only entries whose runtime resolves are shown; no disabled tiles. */
export const visibleConnectorTemplates = (): ConnectorTemplate[] =>
  CONNECTOR_TEMPLATES.filter((t) => t.engine !== null
    && Boolean(t.runtime?.settings_route && t.runtime?.test_route));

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
    if (v === undefined || v === null || (typeof v === 'string' && v.trim() === '')) missing.push(f);
  }
  // Every required secret field must be sealed (LiveKit needs key AND
  // secret); templates that do not list them require their first secret.
  const requiredSecrets = template.required_secret_fields
    ?? (template.secret_fields[0] ? [template.secret_fields[0]] : []);
  for (const f of requiredSecrets) {
    if (!secretFieldNames.includes(f)) missing.push(f);
  }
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
