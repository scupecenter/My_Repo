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
  label_ar?: string;
  label_en?: string;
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
  /** Unified catalogue metadata (the ONE catalogue; package screens derive
   *  their entries from here, never from a parallel list). */
  package_no?: number;
  tab?: number;
  tab_key?: string;
  label_ar?: string;
  default_enabled?: false;
  native_features?: string[];
  pagination?: string;
  hosts?: string[];
  settings_key?: string;
  report_key?: string;
  outbox?: 'automation_event_outbox';
  direction?: 'two_way';
  conflict_policy?: 'manual';
  field_mapping?: true;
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
    package_no: 2, tab: 2, tab_key: 'messaging', label_ar: 'مايكروسوفت تيمز', default_enabled: false,
    native_features: ['channel_message', 'online_meeting', 'recording', 'transcript', 'attendance', 'subscriptions'],
    pagination: 'nextLink',
    hosts: ['graph.microsoft.com', 'graph.microsoft.us', 'microsoftgraph.chinacloudapi.cn', 'login.microsoftonline.com', 'login.microsoftonline.us', 'login.partner.microsoftonline.cn'],
    settings_key: 'integrations.teams', report_key: 'connector_teams',
    outbox: 'automation_event_outbox', direction: 'two_way', conflict_policy: 'manual', field_mapping: true,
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
    package_no: 3, tab: 2, tab_key: 'messaging', label_ar: 'زووم', default_enabled: false,
    native_features: ['meeting_create', 'meeting_cancel', 'invites', 'recording', 'transcript', 'attendance', 'webhook'],
    pagination: 'next_page_token', hosts: ['api.zoom.us', 'zoom.us'],
    settings_key: 'integrations.zoom', report_key: 'connector_zoom',
    outbox: 'automation_event_outbox', direction: 'two_way', conflict_policy: 'manual', field_mapping: true,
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
    package_no: 4, tab: 2, tab_key: 'messaging', label_ar: 'جوجل ميت', default_enabled: false,
    native_features: ['conference_create', 'conference_update', 'conference_cancel', 'import', 'attendance', 'watch', 'push'],
    pagination: 'nextPageToken', hosts: ['www.googleapis.com', 'oauth2.googleapis.com', 'meet.googleapis.com'],
    settings_key: 'integrations.google_meet', report_key: 'connector_google_meet',
    outbox: 'automation_event_outbox', direction: 'two_way', conflict_policy: 'manual', field_mapping: true,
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
    required_config: [], secret_fields: [], scopes: [], webhook_events: [], expiry_fields: [],
    smoke_checks: ['settings_complete'],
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
    key: 'zendesk', provider: 'zendesk', display_name: 'Zendesk', auth_type: 'api_key',
    deployment_modes: ['cloud'],
    config_defaults: { direction: 'two_way', sync_interval_minutes: 15 },
    scopes: [{ name: 'tickets:read', purpose: 'Read tickets for two-way sync.' }, { name: 'tickets:write', purpose: 'Create and update tickets.' }],
    webhook_events: ['ticket.created', 'ticket.updated'], expiry_fields: ['secret_expires_at'],
    runtime: { settings_route: '/settings/integrations/connections/zendesk', test_route: '/settings/integrations/connections/zendesk/test', job_code: 'itsm_sync' },

  // Package 51: SEVEN independent connections (one kind, secret envelope,
  // test proof, enable switch and delete lifecycle per provider), all in
  // catalogue tab 2, OFF by default, sealed webhook secret included.
  ...([
    ['extra_discord', 'discord', 'Discord', 'ديسكورد', ['channel_id'], ['bot_token', 'webhook_secret'], 'before_cursor', ['discord.com'], ['channel_message', 'channel_read', 'interactions', 'webhook']],
    ['extra_mattermost', 'mattermost', 'Mattermost', 'ماتيرموست', ['server_url', 'channel_id'], ['bot_token', 'webhook_secret'], 'page', ['admin_server_url'], ['channel_message', 'channel_read', 'outgoing_webhook']],
    ['extra_rocket_chat', 'rocket_chat', 'Rocket.Chat', 'روكيت تشات', ['server_url', 'room_id', 'sender'], ['auth_token', 'webhook_secret'], 'offset', ['admin_server_url'], ['room_message', 'room_read', 'outgoing_webhook']],
    ['extra_webex', 'webex', 'Webex', 'ويبكس', ['room_id'], ['bot_token', 'webhook_secret'], 'link_header', ['webexapis.com'], ['room_message', 'room_read', 'webhook']],
    ['extra_jitsi', 'jitsi', 'Jitsi Meet', 'جيتسي ميت', ['server_url', 'room_id'], ['jwt_secret', 'webhook_secret'], 'webhook', ['admin_server_url'], ['meeting_room', 'jwt_join', 'recording_webhook', 'transcription_webhook']],
    ['extra_viber', 'viber', 'Viber', 'فايبر', ['channel', 'sender'], ['auth_token', 'webhook_secret'], 'offset', ['chatapi.viber.com'], ['send_message', 'broadcast_message', 'set_webhook', 'get_online', 'delivery_events']],
    ['extra_signal', 'signal', 'Signal', 'سيجنال', ['server_url', 'sender', 'channel'], ['auth_token', 'webhook_secret'], 'offset', ['admin_server_url'], ['send_message', 'receive_messages', 'groups', 'contacts']],
  ] as const).map(([key, provider, display, labelAr, required, secrets, pagination, hosts, features]) => T({
    key, provider, display_name: display, auth_type: 'api_key',
    deployment_modes: provider === 'discord' || provider === 'webex' || provider === 'viber' ? ['cloud'] : ['cloud', 'self_hosted'],
    config_defaults: { messaging_provider: provider, direction: 'two_way', conflict_policy: 'manual' },
    required_config: [...required], secret_fields: [...secrets], scopes: [],
    webhook_events: ['message_received'], expiry_fields: ['secret_expires_at'],
    smoke_checks: ['settings_complete', 'provider_probe'],
    package_no: 51, tab: 2, tab_key: 'messaging', label_ar: labelAr, default_enabled: false,
    native_features: [...features], pagination, hosts: [...hosts],
    settings_key: `integrations.${key}`, report_key: `connector_${key}`,
    outbox: 'automation_event_outbox', direction: 'two_way', conflict_policy: 'manual', field_mapping: true,
  })),

];

for (const t of CONNECTOR_TEMPLATES) {
  t.runtime ??= { settings_route: `/settings/integrations/connections/${t.key}`,
    test_route: `/settings/integrations/connections/${t.key}/test`,
    job_code: ({ teams: 'teams_dispatch', slack: 'slack_dispatch', jira: 'jira_sync', erp: 'ext_sync', push: 'mobile_push', background_jobs: 'durable_jobs' } as Record<string, string>)[t.key] ?? null };
}
export const connectorTemplate = (key: string): ConnectorTemplate | null =>
  CONNECTOR_TEMPLATES.find((t) => t.key === key) ?? null;
/** INT-05: only entries whose runtime resolves are shown; no disabled tiles. */
export const visibleConnectorTemplates = (): ConnectorTemplate[] =>
  CONNECTOR_TEMPLATES.filter((t) => Boolean(t.runtime?.settings_route && t.runtime?.test_route));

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
