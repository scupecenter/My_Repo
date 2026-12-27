/**
 * THE one connector catalog (package 1, central connector framework).
 *
 * Every external program the system can connect to is declared here once:
 * its Settings tab (one of nine), bilingual name, auth type, hosting
 * modes, pinned provider hosts, Test Connection probe, required and
 * sealed-secret fields, scopes, webhook events and config defaults.
 * The two former parallel lists (activation templates and connector
 * templates) and the #4319 acceptance registry are derived from this
 * catalog; no second list may be added. Each of the 60 packages adopts
 * its entries here and proves its native features in its own carrier;
 * an entry whose package has not landed yet is status 'package' and is
 * shown disabled in Settings, never as a working connector.
 *
 * Activation contract for every entry: Settings screen only (Arabic /
 * English), OFF by default, secret sealed in the vault and never shown,
 * zero environment/server-file/installer input, Draft -> Test with
 * configuration fingerprint -> Enable, disable and full delete from the
 * same screen, pinned-https outbound, retry/backoff/dead-letter through
 * automation_event_outbox with a delivery log.
 */

export type ConnectorAuthType = 'api_key' | 'oauth2' | 'webhook' | 'none';
export type HostingMode = 'embedded' | 'self_hosted' | 'cloud';

export interface ConnectorTab { id: number; key: string; label_en: string; label_ar: string }

/** Settings -> Integrations & Connectors: exactly nine tabs. */
export const CONNECTOR_TABS: readonly ConnectorTab[] = [
  { id: 1, key: 'meetings_calls', label_en: 'Meetings & calls', label_ar: 'الاجتماعات والمكالمات' },
  { id: 2, key: 'messaging_notifications', label_en: 'Messaging & notifications', label_ar: 'المراسلة والإشعارات' },
  { id: 3, key: 'identity_security', label_en: 'Identity & security', label_ar: 'الهوية والأمن' },
  { id: 4, key: 'ai', label_en: 'Artificial intelligence', label_ar: 'الذكاء الاصطناعي' },
  { id: 5, key: 'business', label_en: 'Business systems', label_ar: 'أنظمة الأعمال' },
  { id: 6, key: 'storage_files', label_en: 'Storage & files', label_ar: 'التخزين والملفات' },
  { id: 7, key: 'location_data', label_en: 'Location & external data', label_ar: 'الموقع والبيانات الخارجية' },
  { id: 8, key: 'monitoring_automation', label_en: 'Monitoring & automation', label_ar: 'المراقبة والأتمتة' },
  { id: 9, key: 'development_release', label_en: 'Development & release', label_ar: 'التطوير والإصدار' },
];

export interface FormSection {
  id: number; key: string; label_en: string; label_ar: string; fields: string[];
}

/** The one connector form: exactly five sections for every entry. */
export const FORM_SECTIONS: readonly FormSection[] = [
  { id: 1, key: 'identity_connection', label_en: 'Identity & connection', label_ar: 'الهوية والاتصال',
    fields: ['display_name', 'provider', 'hosting_mode', 'base_url', 'test_path'] },
  { id: 2, key: 'auth_secrets', label_en: 'Authentication & sealed secrets', label_ar: 'المصادقة والأسرار المختومة',
    fields: ['auth_type', 'client_id', 'authorize_url', 'token_url', 'redirect_uri', 'scopes', 'secret'] },
  { id: 3, key: 'sync_mapping', label_en: 'Sync & field mapping', label_ar: 'المزامنة وربط الحقول',
    fields: ['direction', 'field_map', 'conflict_policy', 'sync_interval_minutes', 'pagination'] },
  { id: 4, key: 'reliability', label_en: 'Reliability: retry, dead-letter, outbox', label_ar: 'الاعتمادية: إعادة المحاولة والحرف الميت والصادر',
    fields: ['retry', 'circuit_breaker', 'webhook'] },
  { id: 5, key: 'test_activation_log', label_en: 'Test, activation & delivery log', label_ar: 'الاختبار والتفعيل وسجل التسليم',
    fields: ['test', 'enabled', 'disable', 'delete', 'delivery_log'] },
];

export interface CatalogEntry {
  /** Stable catalog id, stored in config.template. */
  id: string;
  /** Legacy template key, stored in config.template_key. */
  key: string;
  /** Provider name stored on the connection row. */
  provider: string;
  /** Owning package (2-60); package 1 is this framework. */
  package: number;
  tab: number;
  display_name: string;
  display_name_ar: string;
  auth_type: ConnectorAuthType;
  /** 'available' = template usable today; 'package' = declared, lands with its package. */
  status: 'available' | 'package';
  default_enabled: false;
  hosting_modes: HostingMode[];
  default_hosting_mode: HostingMode;
  base_url: string | null;
  /** Pinned provider hosts; a configured base URL must match one (SSRF pinning). */
  allowed_hosts: string[];
  test_path: string;
  test_method: 'GET' | 'POST';
  auth_header: string | null;
  required_fields: string[];
  secret_fields: string[];
  scopes: { name: string; purpose: string }[];
  webhook_events: string[];
  config_defaults: Record<string, unknown>;
  webhook: { register_path: string | null; renew_method: 'POST' | 'PATCH';
    renew_before_hours: number; events: string[] } | null;
  /** Adopted ext kind (ext_integration_settings), when the entry has one. */
  ext_kind: string | null;
}

export const CONNECTOR_CATALOG: readonly CatalogEntry[] = [

 {
  "id": "microsoft-teams",
  "key": "teams",
  "provider": "microsoft_teams",
  "package": 2,
  "tab": 1,
  "display_name": "Microsoft Teams",
  "display_name_ar": "مايكروسوفت تيمز",
  "auth_type": "oauth2",
  "status": "available",
  "default_enabled": false,
  "hosting_modes": [
   "cloud"
  ],
  "base_url": "https://graph.microsoft.com",
  "allowed_hosts": [
   "graph.microsoft.com",
   "login.microsoftonline.com"
  ],
  "test_path": "/v1.0/me",
  "test_method": "GET",
  "auth_header": null,
  "required_fields": [
   "tenant_id",
   "client_id",
   "organizer_upn",
   "team_id",
   "channel_id",
   "channel"
  ],
  "secret_fields": [
   "client_secret",
   "webhook_url",
   "security_token"
  ],
  "scopes": [
   {
    "name": "Calendars.ReadWrite",
    "purpose": "Create and update organizer calendar events"
   },
   {
    "name": "OnlineMeetings.ReadWrite.All",
    "purpose": "Create meetings, read recordings/transcripts/attendance"
   },
   {
    "name": "ChannelMessage.Send",
    "purpose": "Post notifications to the channel"
   }
  ],
  "webhook_events": [
   "channel_message_created",
   "online_meeting_recording_ready",
   "online_meeting_transcript_ready"
  ],
  "config_defaults": {
   "cloud": "global",
   "graph_enabled": true,
   "message_format": "card",
   "auto_create_meetings": true,
   "sync_recording": true,
   "sync_transcript": true
  },
  "webhook": {
   "register_path": "/v1.0/subscriptions",
   "renew_method": "PATCH",
   "renew_before_hours": 12,
   "events": [
    "created",
    "updated",
    "deleted"
   ]
  },
  "ext_kind": "teams",
  "default_hosting_mode": "cloud"
 },
 {
  "id": "zoom",
  "key": "zoom",
  "provider": "zoom",
  "package": 3,
  "tab": 1,
  "display_name": "Zoom",
  "display_name_ar": "زووم",
  "auth_type": "oauth2",
  "status": "available",
  "default_enabled": false,
  "hosting_modes": [
   "cloud"
  ],
  "base_url": "https://api.zoom.us",
  "allowed_hosts": [
   "api.zoom.us",
   "zoom.us"
  ],
  "test_path": "/v2/users/me",
  "test_method": "GET",
  "auth_header": null,
  "required_fields": [
   "account_id",
   "client_id"
  ],
  "secret_fields": [
   "client_secret",
   "webhook_secret_token"
  ],
  "scopes": [
   {
    "name": "meeting:write",
    "purpose": "Create, update and cancel meetings"
   },
   {
    "name": "meeting:read",
    "purpose": "Read meetings, recordings and attendance"
   },
   {
    "name": "user:read",
    "purpose": "Prove the connected account"
   }
  ],
  "webhook_events": [
   "meeting.started",
   "meeting.ended",
   "recording.completed",
   "meeting.participant_joined",
   "meeting.participant_left",
   "app_deauthorized"
  ],
  "config_defaults": {
   "auth_mode": "server_to_server",
   "api_base_url": "https://api.zoom.us",
   "oauth_base_url": "https://zoom.us",
   "auto_create_on_meeting": true,
   "recording_enabled": true,
   "transcript_enabled": true,
   "waiting_room": true
  },
  "webhook": null,
  "ext_kind": "zoom",
  "default_hosting_mode": "cloud"
 },
 {
  "id": "google-meet",
  "key": "google_meet",
  "provider": "google_meet",
  "package": 4,
  "tab": 1,
  "display_name": "Google Meet",
  "display_name_ar": "جوجل ميت",
  "auth_type": "oauth2",
  "status": "available",
  "default_enabled": false,
  "hosting_modes": [
   "cloud"
  ],
  "base_url": "https://www.googleapis.com",
  "allowed_hosts": [
   "www.googleapis.com",
   "accounts.google.com",
   "oauth2.googleapis.com"
  ],
  "test_path": "/oauth2/v3/userinfo",
  "test_method": "GET",
  "auth_header": null,
  "required_fields": [
   "client_id",
   "calendar_id"
  ],
  "secret_fields": [
   "client_secret",
   "refresh_token"
  ],
  "scopes": [
   {
    "name": "https://www.googleapis.com/auth/calendar.events",
    "purpose": "Create Meet conferences and sync links/attendance"
   }
  ],
  "webhook_events": [],
  "config_defaults": {
   "calendar_id": "primary",
   "send_updates": "all",
   "sync_attendance": true,
   "import_window_days": 30
  },
  "webhook": {
   "register_path": "/calendar/v3/calendars/primary/events/watch",
   "renew_method": "POST",
   "renew_before_hours": 24,
   "events": [
    "sync"
   ]
  },
  "ext_kind": "google_meet",
  "default_hosting_mode": "cloud"
 },
 {
  "id": "connect",
  "key": "connect",
  "provider": "connect",
  "package": 2,
  "tab": 1,
  "display_name": "Connect",
  "display_name_ar": "كونكت",
  "auth_type": "none",
  "status": "available",
  "default_enabled": false,
  "hosting_modes": [
   "embedded",
   "self_hosted"
  ],
  "base_url": null,
  "allowed_hosts": [],
  "test_path": "/",
  "test_method": "GET",
  "auth_header": null,
  "required_fields": [],
  "secret_fields": [],
  "scopes": [],
  "webhook_events": [],
  "config_defaults": {
   "max_file_mb": 25,
   "retention_days": 0,
   "link_previews": true,
   "push_notifications": true
  },
  "webhook": null,
  "ext_kind": null,
  "default_hosting_mode": "embedded"
 },
 {
  "id": "livekit",
  "key": "livekit",
  "provider": "livekit",
  "package": 35,
  "tab": 1,
  "display_name": "LiveKit",
  "display_name_ar": "لايف كيت",
  "auth_type": "api_key",
  "status": "available",
  "default_enabled": false,
  "hosting_modes": [
   "embedded",
   "self_hosted",
   "cloud"
  ],
  "base_url": null,
  "allowed_hosts": [],
  "test_path": "/",
  "test_method": "GET",
  "auth_header": null,
  "required_fields": [],
  "secret_fields": [
   "api_key",
   "api_secret"
  ],
  "scopes": [
   {
    "name": "room:create",
    "purpose": "Create meeting rooms"
   },
   {
    "name": "room:join",
    "purpose": "Join meeting rooms"
   },
   {
    "name": "room:record",
    "purpose": "Record meetings"
   }
  ],
  "webhook_events": [
   "room_started",
   "room_finished",
   "participant_joined"
  ],
  "config_defaults": {
   "deployment_mode": "embedded"
  },
  "webhook": null,
  "ext_kind": null,
  "default_hosting_mode": "embedded"
 },
 {
  "id": "turn-coturn",
  "key": "turn_coturn",
  "provider": "turn",
  "package": 42,
  "tab": 1,
  "display_name": "TURN / coturn",
  "display_name_ar": "خادم TURN",
  "auth_type": "api_key",
  "status": "package",
  "default_enabled": false,
  "hosting_modes": [
   "self_hosted",
   "cloud"
  ],
  "base_url": null,
  "allowed_hosts": [],
  "test_path": "/",
  "test_method": "GET",
  "auth_header": null,
  "required_fields": [
   "host",
   "port"
  ],
  "secret_fields": [
   "shared_secret"
  ],
  "scopes": [],
  "webhook_events": [],
  "config_defaults": {},
  "webhook": null,
  "ext_kind": null,
  "default_hosting_mode": "self_hosted"
 },
 {
  "id": "pbx-sip-voip",
  "key": "pbx_sip_voip",
  "provider": "pbx",
  "package": 53,
  "tab": 1,
  "display_name": "PBX / SIP / VoIP",
  "display_name_ar": "المقسم والاتصال الصوتي",
  "auth_type": "api_key",
  "status": "package",
  "default_enabled": false,
  "hosting_modes": [
   "self_hosted",
   "cloud"
  ],
  "base_url": null,
  "allowed_hosts": [],
  "test_path": "/",
  "test_method": "GET",
  "auth_header": null,
  "required_fields": [
   "host",
   "extension"
  ],
  "secret_fields": [
   "sip_password"
  ],
  "scopes": [],
  "webhook_events": [],
  "config_defaults": {},
  "webhook": null,
  "ext_kind": null,
  "default_hosting_mode": "self_hosted"
 },
 {
  "id": "calendar-sync",
  "key": "calendar_sync",
  "provider": "calendar-sync",
  "package": 37,
  "tab": 1,
  "display_name": "Calendar sync (Google / Outlook)",
  "display_name_ar": "مزامنة التقويم",
  "auth_type": "oauth2",
  "status": "available",
  "default_enabled": false,
  "hosting_modes": [
   "cloud"
  ],
  "base_url": "https://www.googleapis.com",
  "allowed_hosts": [
   "www.googleapis.com",
   "graph.microsoft.com",
   "accounts.google.com",
   "oauth2.googleapis.com",
   "login.microsoftonline.com"
  ],
  "test_path": "/calendar/v3/users/me/calendarList",
  "test_method": "GET",
  "auth_header": null,
  "required_fields": [
   "client_id"
  ],
  "secret_fields": [
   "client_secret"
  ],
  "scopes": [
   {
    "name": "https://www.googleapis.com/auth/calendar",
    "purpose": "Two-way calendar sync"
   }
  ],
  "webhook_events": [],
  "config_defaults": {
   "calendar_id": "primary",
   "direction": "two_way"
  },
  "webhook": {
   "register_path": "/calendar/v3/calendars/primary/events/watch",
   "renew_method": "POST",
   "renew_before_hours": 24,
   "events": [
    "sync"
   ]
  },
  "ext_kind": null,
  "default_hosting_mode": "cloud"
 },
 {
  "id": "slack",
  "key": "slack",
  "provider": "slack",
  "package": 5,
  "tab": 2,
  "display_name": "Slack",
  "display_name_ar": "سلاك",
  "auth_type": "oauth2",
  "status": "available",
  "default_enabled": false,
  "hosting_modes": [
   "cloud"
  ],
  "base_url": "https://slack.com/api",
  "allowed_hosts": [
   "slack.com",
   "hooks.slack.com"
  ],
  "test_path": "/",
  "test_method": "GET",
  "auth_header": null,
  "required_fields": [
   "channel"
  ],
  "secret_fields": [
   "webhook_url",
   "bot_token",
   "signing_secret"
  ],
  "scopes": [
   {
    "name": "chat:write",
    "purpose": "Post notifications"
   },
   {
    "name": "channels:read",
    "purpose": "Prove workspace and channel"
   }
  ],
  "webhook_events": [
   "message.channels",
   "app_mention"
  ],
  "config_defaults": {
   "base_url": "https://slack.com/api",
   "message_format": "card"
  },
  "webhook": null,
  "ext_kind": "slack",
  "default_hosting_mode": "cloud"
 },
 {
  "id": "custom-channel",
  "key": "custom_channel",
  "provider": "custom_channel",
  "package": 6,
  "tab": 2,
  "display_name": "Custom channel",
  "display_name_ar": "قناة مخصصة",
  "auth_type": "api_key",
  "status": "package",
  "default_enabled": false,
  "hosting_modes": [
   "cloud"
  ],
  "base_url": null,
  "allowed_hosts": [],
  "test_path": "/",
  "test_method": "GET",
  "auth_header": null,
  "required_fields": [
   "base_url"
  ],
  "secret_fields": [
   "secret"
  ],
  "scopes": [],
  "webhook_events": [],
  "config_defaults": {},
  "webhook": null,
  "ext_kind": null,
  "default_hosting_mode": "cloud"
 },
 {
  "id": "resend",
  "key": "resend",
  "provider": "resend",
  "package": 7,
  "tab": 2,
  "display_name": "Resend",
  "display_name_ar": "ريسيند",
  "auth_type": "api_key",
  "status": "package",
  "default_enabled": false,
  "hosting_modes": [
   "cloud"
  ],
  "base_url": "https://api.resend.com",
  "allowed_hosts": [
   "api.resend.com"
  ],
  "test_path": "/",
  "test_method": "GET",
  "auth_header": null,
  "required_fields": [
   "from_address"
  ],
  "secret_fields": [
   "api_key"
  ],
  "scopes": [],
  "webhook_events": [],
  "config_defaults": {},
  "webhook": null,
  "ext_kind": null,
  "default_hosting_mode": "cloud"
 },
 {
  "id": "sendgrid",
  "key": "sendgrid",
  "provider": "sendgrid",
  "package": 7,
  "tab": 2,
  "display_name": "SendGrid",
  "display_name_ar": "سيند جريد",
  "auth_type": "api_key",
  "status": "package",
  "default_enabled": false,
  "hosting_modes": [
   "cloud"
  ],
  "base_url": "https://api.sendgrid.com",
  "allowed_hosts": [
   "api.sendgrid.com"
  ],
  "test_path": "/",
  "test_method": "GET",
  "auth_header": null,
  "required_fields": [
   "from_address"
  ],
  "secret_fields": [
   "api_key"
  ],
  "scopes": [],
  "webhook_events": [],
  "config_defaults": {},
  "webhook": null,
  "ext_kind": null,
  "default_hosting_mode": "cloud"
 },
 {
  "id": "mailgun",
  "key": "mailgun",
  "provider": "mailgun",
  "package": 7,
  "tab": 2,
  "display_name": "Mailgun",
  "display_name_ar": "ميل جن",
  "auth_type": "api_key",
  "status": "package",
  "default_enabled": false,
  "hosting_modes": [
   "cloud"
  ],
  "base_url": "https://api.mailgun.net",
  "allowed_hosts": [
   "api.mailgun.net",
   "api.eu.mailgun.net"
  ],
  "test_path": "/",
  "test_method": "GET",
  "auth_header": null,
  "required_fields": [
   "from_address",
   "domain"
  ],
  "secret_fields": [
   "api_key"
  ],
  "scopes": [],
  "webhook_events": [],
  "config_defaults": {},
  "webhook": null,
  "ext_kind": null,
  "default_hosting_mode": "cloud"
 },
 {
  "id": "smtp-email",
  "key": "smtp",
  "provider": "smtp-email",
  "package": 17,
  "tab": 2,
  "display_name": "Email sending (SMTP / API)",
  "display_name_ar": "إرسال البريد",
  "auth_type": "api_key",
  "status": "available",
  "default_enabled": false,
  "hosting_modes": [
   "cloud",
   "self_hosted"
  ],
  "base_url": null,
  "allowed_hosts": [],
  "test_path": "/",
  "test_method": "GET",
  "auth_header": null,
  "required_fields": [
   "from_address"
  ],
  "secret_fields": [
   "api_key_or_password"
  ],
  "scopes": [],
  "webhook_events": [],
  "config_defaults": {},
  "webhook": null,
  "ext_kind": null,
  "default_hosting_mode": "cloud"
 },
 {
  "id": "gmail",
  "key": "gmail",
  "provider": "gmail",
  "package": 49,
  "tab": 2,
  "display_name": "Gmail API",
  "display_name_ar": "جيميل",
  "auth_type": "oauth2",
  "status": "package",
  "default_enabled": false,
  "hosting_modes": [
   "cloud"
  ],
  "base_url": "https://gmail.googleapis.com",
  "allowed_hosts": [
   "gmail.googleapis.com",
   "www.googleapis.com"
  ],
  "test_path": "/",
  "test_method": "GET",
  "auth_header": null,
  "required_fields": [
   "client_id"
  ],
  "secret_fields": [
   "client_secret",
   "refresh_token"
  ],
  "scopes": [],
  "webhook_events": [],
  "config_defaults": {},
  "webhook": null,
  "ext_kind": null,
  "default_hosting_mode": "cloud"
 },
 {
  "id": "mail-graph-ews-imap",
  "key": "mail_graph_ews_imap",
  "provider": "mail_graph",
  "package": 17,
  "tab": 2,
  "display_name": "Microsoft Graph / EWS / IMAP mail",
  "display_name_ar": "بريد مايكروسوفت وIMAP",
  "auth_type": "oauth2",
  "status": "package",
  "default_enabled": false,
  "hosting_modes": [
   "cloud"
  ],
  "base_url": "https://graph.microsoft.com",
  "allowed_hosts": [
   "graph.microsoft.com"
  ],
  "test_path": "/",
  "test_method": "GET",
  "auth_header": null,
  "required_fields": [
   "tenant_id",
   "client_id"
  ],
  "secret_fields": [
   "client_secret"
  ],
  "scopes": [],
  "webhook_events": [],
  "config_defaults": {},
  "webhook": null,
  "ext_kind": null,
  "default_hosting_mode": "cloud"
 },
 {
  "id": "whatsapp",
  "key": "whatsapp",
  "provider": "whatsapp",
  "package": 16,
  "tab": 2,
  "display_name": "WhatsApp",
  "display_name_ar": "واتساب",
  "auth_type": "api_key",
  "status": "package",
  "default_enabled": false,
  "hosting_modes": [
   "cloud"
  ],
  "base_url": "https://graph.facebook.com",
  "allowed_hosts": [
   "graph.facebook.com"
  ],
  "test_path": "/",
  "test_method": "GET",
  "auth_header": null,
  "required_fields": [
   "phone_number_id"
  ],
  "secret_fields": [
   "access_token"
  ],
  "scopes": [],
  "webhook_events": [],
  "config_defaults": {},
  "webhook": null,
  "ext_kind": null,
  "default_hosting_mode": "cloud"
 },
 {
  "id": "telegram",
  "key": "telegram",
  "provider": "telegram",
  "package": 16,
  "tab": 2,
  "display_name": "Telegram",
  "display_name_ar": "تيليجرام",
  "auth_type": "api_key",
  "status": "package",
  "default_enabled": false,
  "hosting_modes": [
   "cloud"
  ],
  "base_url": "https://api.telegram.org",
  "allowed_hosts": [
   "api.telegram.org"
  ],
  "test_path": "/",
  "test_method": "GET",
  "auth_header": null,
  "required_fields": [],
  "secret_fields": [
   "bot_token"
  ],
  "scopes": [],
  "webhook_events": [],
  "config_defaults": {},
  "webhook": null,
  "ext_kind": null,
  "default_hosting_mode": "cloud"
 },
 {
  "id": "sms",
  "key": "sms",
  "provider": "sms",
  "package": 16,
  "tab": 2,
  "display_name": "SMS",
  "display_name_ar": "الرسائل النصية",
  "auth_type": "api_key",
  "status": "package",
  "default_enabled": false,
  "hosting_modes": [
   "cloud"
  ],
  "base_url": null,
  "allowed_hosts": [],
  "test_path": "/",
  "test_method": "GET",
  "auth_header": null,
  "required_fields": [
   "sender"
  ],
  "secret_fields": [
   "api_key"
  ],
  "scopes": [],
  "webhook_events": [],
  "config_defaults": {},
  "webhook": null,
  "ext_kind": null,
  "default_hosting_mode": "cloud"
 },
 {
  "id": "smpp-inbound",
  "key": "smpp_inbound",
  "provider": "smpp",
  "package": 45,
  "tab": 2,
  "display_name": "Two-way inbound / SMPP",
  "display_name_ar": "الاستقبال ثنائي الاتجاه",
  "auth_type": "api_key",
  "status": "package",
  "default_enabled": false,
  "hosting_modes": [
   "self_hosted",
   "cloud"
  ],
  "base_url": null,
  "allowed_hosts": [],
  "test_path": "/",
  "test_method": "GET",
  "auth_header": null,
  "required_fields": [
   "host",
   "port",
   "system_id"
  ],
  "secret_fields": [
   "password"
  ],
  "scopes": [],
  "webhook_events": [],
  "config_defaults": {},
  "webhook": null,
  "ext_kind": null,
  "default_hosting_mode": "self_hosted"
 },
 {
  "id": "push-notifications",
  "key": "push",
  "provider": "push-notifications",
  "package": 8,
  "tab": 2,
  "display_name": "Push / Web Push (VAPID)",
  "display_name_ar": "إشعارات الويب",
  "auth_type": "none",
  "status": "available",
  "default_enabled": false,
  "hosting_modes": [
   "embedded",
   "cloud"
  ],
  "base_url": null,
  "allowed_hosts": [],
  "test_path": "/",
  "test_method": "GET",
  "auth_header": null,
  "required_fields": [],
  "secret_fields": [
   "vapid_private_key"
  ],
  "scopes": [],
  "webhook_events": [],
  "config_defaults": {
   "push_notifications": true
  },
  "webhook": null,
  "ext_kind": null,
  "default_hosting_mode": "embedded"
 },
 {
  "id": "fcm",
  "key": "fcm",
  "provider": "fcm",
  "package": 23,
  "tab": 2,
  "display_name": "Firebase Cloud Messaging",
  "display_name_ar": "إشعارات فايربيس",
  "auth_type": "api_key",
  "status": "package",
  "default_enabled": false,
  "hosting_modes": [
   "cloud"
  ],
  "base_url": "https://fcm.googleapis.com",
  "allowed_hosts": [
   "fcm.googleapis.com",
   "oauth2.googleapis.com"
  ],
  "test_path": "/",
  "test_method": "GET",
  "auth_header": null,
  "required_fields": [
   "project_id"
  ],
  "secret_fields": [
   "service_account_key"
  ],
  "scopes": [],
  "webhook_events": [],
  "config_defaults": {},
  "webhook": null,
  "ext_kind": null,
  "default_hosting_mode": "cloud"
 },
 {
  "id": "apns",
  "key": "apns",
  "provider": "apns",
  "package": 23,
  "tab": 2,
  "display_name": "Apple Push (APNs)",
  "display_name_ar": "إشعارات آبل",
  "auth_type": "api_key",
  "status": "package",
  "default_enabled": false,
  "hosting_modes": [
   "cloud"
  ],
  "base_url": "https://api.push.apple.com",
  "allowed_hosts": [
   "api.push.apple.com",
   "api.sandbox.push.apple.com"
  ],
  "test_path": "/",
  "test_method": "GET",
  "auth_header": null,
  "required_fields": [
   "team_id",
   "key_id",
   "bundle_id"
  ],
  "secret_fields": [
   "p8_key"
  ],
  "scopes": [],
  "webhook_events": [],
  "config_defaults": {},
  "webhook": null,
  "ext_kind": null,
  "default_hosting_mode": "cloud"
 },
 {
  "id": "expo",
  "key": "expo",
  "provider": "expo",
  "package": 60,
  "tab": 2,
  "display_name": "Expo notifications",
  "display_name_ar": "إشعارات إكسبو",
  "auth_type": "api_key",
  "status": "package",
  "default_enabled": false,
  "hosting_modes": [
   "cloud"
  ],
  "base_url": "https://exp.host",
  "allowed_hosts": [
   "exp.host"
  ],
  "test_path": "/",
  "test_method": "GET",
  "auth_header": null,
  "required_fields": [],
  "secret_fields": [
   "access_token"
  ],
  "scopes": [],
  "webhook_events": [],
  "config_defaults": {},
  "webhook": null,
  "ext_kind": null,
  "default_hosting_mode": "cloud"
 },
 {
  "id": "onesignal",
  "key": "onesignal",
  "provider": "onesignal",
  "package": 60,
  "tab": 2,
  "display_name": "OneSignal",
  "display_name_ar": "ون سيجنال",
  "auth_type": "api_key",
  "status": "package",
  "default_enabled": false,
  "hosting_modes": [
   "cloud"
  ],
  "base_url": "https://onesignal.com",
  "allowed_hosts": [
   "onesignal.com"
  ],
  "test_path": "/",
  "test_method": "GET",
  "auth_header": null,
  "required_fields": [
   "app_id"
  ],
  "secret_fields": [
   "api_key"
  ],
  "scopes": [],
  "webhook_events": [],
  "config_defaults": {},
  "webhook": null,
  "ext_kind": null,
  "default_hosting_mode": "cloud"
 },
 {
  "id": "discord",
  "key": "discord",
  "provider": "discord",
  "package": 51,
  "tab": 2,
  "display_name": "Discord",
  "display_name_ar": "ديسكورد",
  "auth_type": "oauth2",
  "status": "package",
  "default_enabled": false,
  "hosting_modes": [
   "cloud"
  ],
  "base_url": "https://discord.com",
  "allowed_hosts": [
   "discord.com"
  ],
  "test_path": "/",
  "test_method": "GET",
  "auth_header": null,
  "required_fields": [
   "channel_id"
  ],
  "secret_fields": [
   "bot_token"
  ],
  "scopes": [],
  "webhook_events": [],
  "config_defaults": {},
  "webhook": null,
  "ext_kind": null,
  "default_hosting_mode": "cloud"
 },
 {
  "id": "mattermost-rocketchat",
  "key": "mattermost_rocketchat",
  "provider": "mattermost",
  "package": 51,
  "tab": 2,
  "display_name": "Mattermost / Rocket.Chat",
  "display_name_ar": "ماتيرموست وروكيت شات",
  "auth_type": "api_key",
  "status": "package",
  "default_enabled": false,
  "hosting_modes": [
   "self_hosted",
   "cloud"
  ],
  "base_url": null,
  "allowed_hosts": [],
  "test_path": "/",
  "test_method": "GET",
  "auth_header": null,
  "required_fields": [
   "base_url",
   "channel"
  ],
  "secret_fields": [
   "token"
  ],
  "scopes": [],
  "webhook_events": [],
  "config_defaults": {},
  "webhook": null,
  "ext_kind": null,
  "default_hosting_mode": "self_hosted"
 },
 {
  "id": "webex-jitsi",
  "key": "webex_jitsi",
  "provider": "webex",
  "package": 51,
  "tab": 2,
  "display_name": "Webex / Jitsi",
  "display_name_ar": "ويبكس وجيستي",
  "auth_type": "oauth2",
  "status": "package",
  "default_enabled": false,
  "hosting_modes": [
   "cloud",
   "self_hosted"
  ],
  "base_url": null,
  "allowed_hosts": [],
  "test_path": "/",
  "test_method": "GET",
  "auth_header": null,
  "required_fields": [
   "client_id"
  ],
  "secret_fields": [
   "client_secret"
  ],
  "scopes": [],
  "webhook_events": [],
  "config_defaults": {},
  "webhook": null,
  "ext_kind": null,
  "default_hosting_mode": "cloud"
 },
 {
  "id": "viber-signal",
  "key": "viber_signal",
  "provider": "viber",
  "package": 51,
  "tab": 2,
  "display_name": "Viber / Signal",
  "display_name_ar": "فايبر وسيجنال",
  "auth_type": "api_key",
  "status": "package",
  "default_enabled": false,
  "hosting_modes": [
   "cloud"
  ],
  "base_url": null,
  "allowed_hosts": [],
  "test_path": "/",
  "test_method": "GET",
  "auth_header": null,
  "required_fields": [],
  "secret_fields": [
   "auth_token"
  ],
  "scopes": [],
  "webhook_events": [],
  "config_defaults": {},
  "webhook": null,
  "ext_kind": null,
  "default_hosting_mode": "cloud"
 },
 {
  "id": "sso",
  "key": "sso",
  "provider": "sso",
  "package": 10,
  "tab": 3,
  "display_name": "SSO (OIDC / SAML / LDAP / Entra / Passkeys)",
  "display_name_ar": "الدخول الموحد",
  "auth_type": "oauth2",
  "status": "package",
  "default_enabled": false,
  "hosting_modes": [
   "cloud"
  ],
  "base_url": null,
  "allowed_hosts": [],
  "test_path": "/",
  "test_method": "GET",
  "auth_header": null,
  "required_fields": [
   "issuer",
   "client_id"
  ],
  "secret_fields": [
   "client_secret"
  ],
  "scopes": [],
  "webhook_events": [],
  "config_defaults": {},
  "webhook": null,
  "ext_kind": null,
  "default_hosting_mode": "cloud"
 },
 {
  "id": "scim",
  "key": "scim",
  "provider": "scim",
  "package": 14,
  "tab": 3,
  "display_name": "SCIM provisioning",
  "display_name_ar": "تزويد SCIM",
  "auth_type": "api_key",
  "status": "available",
  "default_enabled": false,
  "hosting_modes": [
   "embedded"
  ],
  "base_url": null,
  "allowed_hosts": [],
  "test_path": "/",
  "test_method": "GET",
  "auth_header": null,
  "required_fields": [
   "issuer"
  ],
  "secret_fields": [
   "secret"
  ],
  "scopes": [],
  "webhook_events": [],
  "config_defaults": {},
  "webhook": null,
  "ext_kind": "scim",
  "default_hosting_mode": "embedded"
 },
 {
  "id": "radius-tacacs",
  "key": "radius_tacacs",
  "provider": "radius",
  "package": 57,
  "tab": 3,
  "display_name": "RADIUS / TACACS+",
  "display_name_ar": "مصادقة أجهزة الشبكة",
  "auth_type": "api_key",
  "status": "package",
  "default_enabled": false,
  "hosting_modes": [
   "self_hosted",
   "cloud"
  ],
  "base_url": null,
  "allowed_hosts": [],
  "test_path": "/",
  "test_method": "GET",
  "auth_header": null,
  "required_fields": [
   "host",
   "port"
  ],
  "secret_fields": [
   "shared_secret"
  ],
  "scopes": [],
  "webhook_events": [],
  "config_defaults": {},
  "webhook": null,
  "ext_kind": null,
  "default_hosting_mode": "self_hosted"
 },
 {
  "id": "virustotal-icap",
  "key": "virustotal_icap",
  "provider": "virustotal",
  "package": 58,
  "tab": 3,
  "display_name": "VirusTotal / ICAP",
  "display_name_ar": "فحص الفيروسات المتقدم",
  "auth_type": "api_key",
  "status": "package",
  "default_enabled": false,
  "hosting_modes": [
   "cloud"
  ],
  "base_url": "https://www.virustotal.com",
  "allowed_hosts": [
   "www.virustotal.com"
  ],
  "test_path": "/",
  "test_method": "GET",
  "auth_header": null,
  "required_fields": [],
  "secret_fields": [
   "api_key"
  ],
  "scopes": [],
  "webhook_events": [],
  "config_defaults": {},
  "webhook": null,
  "ext_kind": null,
  "default_hosting_mode": "cloud"
 },
 {
  "id": "ocr-clamav",
  "key": "ocr_clamav",
  "provider": "clamav",
  "package": 30,
  "tab": 3,
  "display_name": "OCR / ClamAV",
  "display_name_ar": "التعرف الضوئي ومضاد الفيروسات",
  "auth_type": "api_key",
  "status": "package",
  "default_enabled": false,
  "hosting_modes": [
   "embedded",
   "self_hosted",
   "cloud"
  ],
  "base_url": null,
  "allowed_hosts": [],
  "test_path": "/",
  "test_method": "GET",
  "auth_header": null,
  "required_fields": [],
  "secret_fields": [
   "api_key"
  ],
  "scopes": [],
  "webhook_events": [],
  "config_defaults": {},
  "webhook": null,
  "ext_kind": null,
  "default_hosting_mode": "embedded"
 },
 {
  "id": "kms-hsm",
  "key": "kms_hsm",
  "provider": "kms",
  "package": 39,
  "tab": 3,
  "display_name": "KMS / HSM / PKCS#11",
  "display_name_ar": "إدارة المفاتيح",
  "auth_type": "api_key",
  "status": "package",
  "default_enabled": false,
  "hosting_modes": [
   "cloud",
   "self_hosted"
  ],
  "base_url": null,
  "allowed_hosts": [],
  "test_path": "/",
  "test_method": "GET",
  "auth_header": null,
  "required_fields": [
   "key_id"
  ],
  "secret_fields": [
   "credential"
  ],
  "scopes": [],
  "webhook_events": [],
  "config_defaults": {},
  "webhook": null,
  "ext_kind": null,
  "default_hosting_mode": "cloud"
 },
 {
  "id": "e2e-encryption",
  "key": "e2e",
  "provider": "e2e-encryption",
  "package": 2,
  "tab": 3,
  "display_name": "End-to-end encryption",
  "display_name_ar": "التشفير من الطرف إلى الطرف",
  "auth_type": "none",
  "status": "available",
  "default_enabled": false,
  "hosting_modes": [
   "embedded"
  ],
  "base_url": null,
  "allowed_hosts": [],
  "test_path": "/",
  "test_method": "GET",
  "auth_header": null,
  "required_fields": [],
  "secret_fields": [],
  "scopes": [],
  "webhook_events": [],
  "config_defaults": {
   "scope": "dms_and_groups"
  },
  "webhook": null,
  "ext_kind": null,
  "default_hosting_mode": "embedded"
 },
 {
  "id": "ai-assistant",
  "key": "ai_assistant",
  "provider": "ai-assistant",
  "package": 13,
  "tab": 4,
  "display_name": "AI assistant",
  "display_name_ar": "مساعد الذكاء الاصطناعي",
  "auth_type": "api_key",
  "status": "available",
  "default_enabled": false,
  "hosting_modes": [
   "cloud",
   "self_hosted"
  ],
  "base_url": "https://openrouter.ai",
  "allowed_hosts": [
   "openrouter.ai"
  ],
  "test_path": "/api/v1/models",
  "test_method": "GET",
  "auth_header": null,
  "required_fields": [
   "model"
  ],
  "secret_fields": [
   "api_key"
  ],
  "scopes": [],
  "webhook_events": [],
  "config_defaults": {
   "base_url": "https://openrouter.ai"
  },
  "webhook": null,
  "ext_kind": null,
  "default_hosting_mode": "cloud"
 },
 {
  "id": "ai-providers",
  "key": "ai_providers",
  "provider": "ai-providers",
  "package": 38,
  "tab": 4,
  "display_name": "AI providers",
  "display_name_ar": "مزودو الذكاء الاصطناعي",
  "auth_type": "api_key",
  "status": "available",
  "default_enabled": false,
  "hosting_modes": [
   "cloud",
   "self_hosted"
  ],
  "base_url": "https://api.openai.com",
  "allowed_hosts": [
   "api.openai.com"
  ],
  "test_path": "/v1/models",
  "test_method": "GET",
  "auth_header": null,
  "required_fields": [
   "model"
  ],
  "secret_fields": [
   "api_key"
  ],
  "scopes": [],
  "webhook_events": [],
  "config_defaults": {
   "base_url": "https://api.openai.com"
  },
  "webhook": null,
  "ext_kind": null,
  "default_hosting_mode": "cloud"
 },
 {
  "id": "ai-security-embeddings",
  "key": "ai_security_embeddings",
  "provider": "ai_security",
  "package": 25,
  "tab": 4,
  "display_name": "AI security / embeddings",
  "display_name_ar": "أمان الذكاء الاصطناعي والتضمينات",
  "auth_type": "api_key",
  "status": "package",
  "default_enabled": false,
  "hosting_modes": [
   "cloud"
  ],
  "base_url": null,
  "allowed_hosts": [],
  "test_path": "/",
  "test_method": "GET",
  "auth_header": null,
  "required_fields": [
   "model"
  ],
  "secret_fields": [
   "api_key"
  ],
  "scopes": [],
  "webhook_events": [],
  "config_defaults": {},
  "webhook": null,
  "ext_kind": null,
  "default_hosting_mode": "cloud"
 },
 {
  "id": "voice-translation",
  "key": "voice_translation",
  "provider": "voice-translation",
  "package": 43,
  "tab": 4,
  "display_name": "Meeting voice, transcription and live translation",
  "display_name_ar": "الصوت والتفريغ والترجمة الحية",
  "auth_type": "api_key",
  "status": "available",
  "default_enabled": false,
  "hosting_modes": [
   "cloud",
   "self_hosted"
  ],
  "base_url": null,
  "allowed_hosts": [],
  "test_path": "/",
  "test_method": "GET",
  "auth_header": null,
  "required_fields": [
   "model"
  ],
  "secret_fields": [
   "api_key"
  ],
  "scopes": [],
  "webhook_events": [],
  "config_defaults": {},
  "webhook": null,
  "ext_kind": null,
  "default_hosting_mode": "cloud"
 },
 {
  "id": "jira",
  "key": "jira",
  "provider": "jira",
  "package": 18,
  "tab": 5,
  "display_name": "Jira",
  "display_name_ar": "جيرا",
  "auth_type": "api_key",
  "status": "available",
  "default_enabled": false,
  "hosting_modes": [
   "cloud",
   "self_hosted"
  ],
  "base_url": null,
  "allowed_hosts": [],
  "test_path": "/",
  "test_method": "GET",
  "auth_header": null,
  "required_fields": [
   "base_url",
   "project_key"
  ],
  "secret_fields": [
   "secret"
  ],
  "scopes": [
   {
    "name": "read:jira-work",
    "purpose": "Read issues"
   },
   {
    "name": "write:jira-work",
    "purpose": "Create and update issues"
   }
  ],
  "webhook_events": [
   "jira:issue_created",
   "jira:issue_updated"
  ],
  "config_defaults": {
   "direction": "two_way",
   "conflict_policy": "manual",
   "sync_interval_minutes": 15
  },
  "webhook": null,
  "ext_kind": "jira",
  "default_hosting_mode": "cloud"
 },
 {
  "id": "erp",
  "key": "erp",
  "provider": "erp",
  "package": 22,
  "tab": 5,
  "display_name": "Generic ERP REST / OData",
  "display_name_ar": "نظام ERP العام",
  "auth_type": "api_key",
  "status": "available",
  "default_enabled": false,
  "hosting_modes": [
   "cloud",
   "self_hosted"
  ],
  "base_url": null,
  "allowed_hosts": [],
  "test_path": "/",
  "test_method": "GET",
  "auth_header": null,
  "required_fields": [
   "base_url",
   "company_code"
  ],
  "secret_fields": [
   "secret"
  ],
  "scopes": [],
  "webhook_events": [],
  "config_defaults": {
   "direction": "two_way",
   "conflict_policy": "manual",
   "sync_interval_minutes": 15
  },
  "webhook": null,
  "ext_kind": "erp",
  "default_hosting_mode": "cloud"
 },
 {
  "id": "sap-s4hana",
  "key": "sap_s4hana",
  "provider": "sap",
  "package": 19,
  "tab": 5,
  "display_name": "SAP S/4HANA",
  "display_name_ar": "ساب",
  "auth_type": "api_key",
  "status": "package",
  "default_enabled": false,
  "hosting_modes": [
   "cloud"
  ],
  "base_url": null,
  "allowed_hosts": [],
  "test_path": "/",
  "test_method": "GET",
  "auth_header": null,
  "required_fields": [
   "base_url",
   "company_code"
  ],
  "secret_fields": [
   "secret"
  ],
  "scopes": [],
  "webhook_events": [],
  "config_defaults": {},
  "webhook": null,
  "ext_kind": null,
  "default_hosting_mode": "cloud"
 },
 {
  "id": "oracle-fusion",
  "key": "oracle_fusion",
  "provider": "oracle",
  "package": 19,
  "tab": 5,
  "display_name": "Oracle Fusion",
  "display_name_ar": "أوراكل فيوجن",
  "auth_type": "api_key",
  "status": "package",
  "default_enabled": false,
  "hosting_modes": [
   "cloud"
  ],
  "base_url": null,
  "allowed_hosts": [],
  "test_path": "/",
  "test_method": "GET",
  "auth_header": null,
  "required_fields": [
   "base_url",
   "oracle_organization_code"
  ],
  "secret_fields": [
   "secret"
  ],
  "scopes": [],
  "webhook_events": [],
  "config_defaults": {},
  "webhook": null,
  "ext_kind": null,
  "default_hosting_mode": "cloud"
 },
 {
  "id": "dynamics-365",
  "key": "dynamics_365",
  "provider": "dynamics365",
  "package": 20,
  "tab": 5,
  "display_name": "Dynamics 365",
  "display_name_ar": "ديناميكس 365",
  "auth_type": "oauth2",
  "status": "package",
  "default_enabled": false,
  "hosting_modes": [
   "cloud"
  ],
  "base_url": null,
  "allowed_hosts": [],
  "test_path": "/",
  "test_method": "GET",
  "auth_header": null,
  "required_fields": [
   "tenant_id",
   "client_id",
   "base_url"
  ],
  "secret_fields": [
   "client_secret"
  ],
  "scopes": [],
  "webhook_events": [],
  "config_defaults": {},
  "webhook": null,
  "ext_kind": null,
  "default_hosting_mode": "cloud"
 },
 {
  "id": "odoo",
  "key": "odoo",
  "provider": "odoo",
  "package": 21,
  "tab": 5,
  "display_name": "Odoo",
  "display_name_ar": "أودو",
  "auth_type": "api_key",
  "status": "package",
  "default_enabled": false,
  "hosting_modes": [
   "cloud",
   "self_hosted"
  ],
  "base_url": null,
  "allowed_hosts": [],
  "test_path": "/",
  "test_method": "GET",
  "auth_header": null,
  "required_fields": [
   "base_url",
   "database",
   "username"
  ],
  "secret_fields": [
   "api_key"
  ],
  "scopes": [],
  "webhook_events": [],
  "config_defaults": {},
  "webhook": null,
  "ext_kind": null,
  "default_hosting_mode": "cloud"
 },
 {
  "id": "netsuite-quickbooks-xero",
  "key": "netsuite_quickbooks_xero",
  "provider": "netsuite",
  "package": 47,
  "tab": 5,
  "display_name": "NetSuite / QuickBooks / Xero",
  "display_name_ar": "أنظمة محاسبة إضافية",
  "auth_type": "oauth2",
  "status": "package",
  "default_enabled": false,
  "hosting_modes": [
   "cloud"
  ],
  "base_url": null,
  "allowed_hosts": [],
  "test_path": "/",
  "test_method": "GET",
  "auth_header": null,
  "required_fields": [
   "account_id",
   "client_id"
  ],
  "secret_fields": [
   "client_secret"
  ],
  "scopes": [],
  "webhook_events": [],
  "config_defaults": {},
  "webhook": null,
  "ext_kind": null,
  "default_hosting_mode": "cloud"
 },
 {
  "id": "esign",
  "key": "esign",
  "provider": "esign",
  "package": 24,
  "tab": 5,
  "display_name": "E-signature",
  "display_name_ar": "التوقيع الإلكتروني",
  "auth_type": "api_key",
  "status": "available",
  "default_enabled": false,
  "hosting_modes": [
   "cloud",
   "self_hosted"
  ],
  "base_url": null,
  "allowed_hosts": [],
  "test_path": "/",
  "test_method": "GET",
  "auth_header": null,
  "required_fields": [
   "base_url"
  ],
  "secret_fields": [
   "secret"
  ],
  "scopes": [],
  "webhook_events": [
   "envelope_completed",
   "envelope_declined"
  ],
  "config_defaults": {
   "provider": "generic"
  },
  "webhook": null,
  "ext_kind": "esign",
  "default_hosting_mode": "cloud"
 },
 {
  "id": "docusign",
  "key": "docusign",
  "provider": "docusign",
  "package": 24,
  "tab": 5,
  "display_name": "DocuSign",
  "display_name_ar": "دوكيوساين",
  "auth_type": "oauth2",
  "status": "package",
  "default_enabled": false,
  "hosting_modes": [
   "cloud"
  ],
  "base_url": "https://demo.docusign.net",
  "allowed_hosts": [
   "demo.docusign.net",
   "www.docusign.net",
   "na2.docusign.net",
   "eu.docusign.net"
  ],
  "test_path": "/",
  "test_method": "GET",
  "auth_header": null,
  "required_fields": [
   "account_id",
   "client_id"
  ],
  "secret_fields": [
   "client_secret"
  ],
  "scopes": [],
  "webhook_events": [],
  "config_defaults": {},
  "webhook": null,
  "ext_kind": null,
  "default_hosting_mode": "cloud"
 },
 {
  "id": "dropbox-sign",
  "key": "dropbox_sign",
  "provider": "dropbox_sign",
  "package": 24,
  "tab": 5,
  "display_name": "Dropbox Sign",
  "display_name_ar": "دروب بوكس ساين",
  "auth_type": "api_key",
  "status": "package",
  "default_enabled": false,
  "hosting_modes": [
   "cloud"
  ],
  "base_url": "https://api.hellosign.com",
  "allowed_hosts": [
   "api.hellosign.com"
  ],
  "test_path": "/",
  "test_method": "GET",
  "auth_header": null,
  "required_fields": [],
  "secret_fields": [
   "api_key"
  ],
  "scopes": [],
  "webhook_events": [],
  "config_defaults": {},
  "webhook": null,
  "ext_kind": null,
  "default_hosting_mode": "cloud"
 },
 {
  "id": "adobe-sign",
  "key": "adobe_sign",
  "provider": "adobe_sign",
  "package": 48,
  "tab": 5,
  "display_name": "Adobe Sign",
  "display_name_ar": "أدوبي ساين",
  "auth_type": "oauth2",
  "status": "package",
  "default_enabled": false,
  "hosting_modes": [
   "cloud"
  ],
  "base_url": null,
  "allowed_hosts": [],
  "test_path": "/",
  "test_method": "GET",
  "auth_header": null,
  "required_fields": [
   "client_id"
  ],
  "secret_fields": [
   "client_secret"
  ],
  "scopes": [],
  "webhook_events": [],
  "config_defaults": {},
  "webhook": null,
  "ext_kind": null,
  "default_hosting_mode": "cloud"
 },
 {
  "id": "servicenow-zendesk",
  "key": "servicenow_zendesk",
  "provider": "servicenow",
  "package": 54,
  "tab": 5,
  "display_name": "ServiceNow / Zendesk",
  "display_name_ar": "إدارة خدمات وتذاكر",
  "auth_type": "oauth2",
  "status": "package",
  "default_enabled": false,
  "hosting_modes": [
   "cloud"
  ],
  "base_url": null,
  "allowed_hosts": [],
  "test_path": "/",
  "test_method": "GET",
  "auth_header": null,
  "required_fields": [
   "base_url",
   "client_id"
  ],
  "secret_fields": [
   "client_secret"
  ],
  "scopes": [],
  "webhook_events": [],
  "config_defaults": {},
  "webhook": null,
  "ext_kind": null,
  "default_hosting_mode": "cloud"
 },
 {
  "id": "edi",
  "key": "edi",
  "provider": "edi",
  "package": 31,
  "tab": 5,
  "display_name": "EDI",
  "display_name_ar": "تبادل البيانات الإلكتروني",
  "auth_type": "api_key",
  "status": "package",
  "default_enabled": false,
  "hosting_modes": [
   "cloud"
  ],
  "base_url": null,
  "allowed_hosts": [],
  "test_path": "/",
  "test_method": "GET",
  "auth_header": null,
  "required_fields": [
   "base_url",
   "partner_id"
  ],
  "secret_fields": [
   "secret"
  ],
  "scopes": [],
  "webhook_events": [],
  "config_defaults": {},
  "webhook": null,
  "ext_kind": null,
  "default_hosting_mode": "cloud"
 },
 {
  "id": "bi-powerbi-odata",
  "key": "bi_powerbi_odata",
  "provider": "powerbi",
  "package": 33,
  "tab": 5,
  "display_name": "BI / Power BI / OData",
  "display_name_ar": "ذكاء الأعمال",
  "auth_type": "oauth2",
  "status": "package",
  "default_enabled": false,
  "hosting_modes": [
   "cloud"
  ],
  "base_url": "https://api.powerbi.com",
  "allowed_hosts": [
   "api.powerbi.com",
   "login.microsoftonline.com"
  ],
  "test_path": "/",
  "test_method": "GET",
  "auth_header": null,
  "required_fields": [
   "tenant_id",
   "client_id",
   "workspace_id"
  ],
  "secret_fields": [
   "client_secret"
  ],
  "scopes": [],
  "webhook_events": [],
  "config_defaults": {},
  "webhook": null,
  "ext_kind": null,
  "default_hosting_mode": "cloud"
 },
 {
  "id": "ms-project-primavera",
  "key": "ms_project_primavera",
  "provider": "primavera",
  "package": 36,
  "tab": 5,
  "display_name": "Microsoft Project / Primavera P6",
  "display_name_ar": "إدارة المشاريع الخارجية",
  "auth_type": "oauth2",
  "status": "package",
  "default_enabled": false,
  "hosting_modes": [
   "cloud",
   "self_hosted"
  ],
  "base_url": null,
  "allowed_hosts": [],
  "test_path": "/",
  "test_method": "GET",
  "auth_header": null,
  "required_fields": [
   "base_url",
   "client_id"
  ],
  "secret_fields": [
   "client_secret"
  ],
  "scopes": [],
  "webhook_events": [],
  "config_defaults": {},
  "webhook": null,
  "ext_kind": null,
  "default_hosting_mode": "cloud"
 },
 {
  "id": "stripe-paypal",
  "key": "stripe_paypal",
  "provider": "stripe",
  "package": 41,
  "tab": 5,
  "display_name": "Stripe / PayPal / licensing / marketplace",
  "display_name_ar": "الدفع والترخيص والمتجر",
  "auth_type": "api_key",
  "status": "package",
  "default_enabled": false,
  "hosting_modes": [
   "cloud"
  ],
  "base_url": "https://api.stripe.com",
  "allowed_hosts": [
   "api.stripe.com",
   "api-m.paypal.com"
  ],
  "test_path": "/",
  "test_method": "GET",
  "auth_header": null,
  "required_fields": [],
  "secret_fields": [
   "secret_key",
   "webhook_secret"
  ],
  "scopes": [],
  "webhook_events": [],
  "config_defaults": {},
  "webhook": null,
  "ext_kind": null,
  "default_hosting_mode": "cloud"
 },
 {
  "id": "sharepoint-onedrive",
  "key": "sharepoint",
  "provider": "sharepoint-onedrive",
  "package": 15,
  "tab": 6,
  "display_name": "SharePoint / OneDrive",
  "display_name_ar": "شيربوينت وون درايف",
  "auth_type": "oauth2",
  "status": "available",
  "default_enabled": false,
  "hosting_modes": [
   "cloud"
  ],
  "base_url": "https://graph.microsoft.com",
  "allowed_hosts": [
   "graph.microsoft.com",
   "login.microsoftonline.com"
  ],
  "test_path": "/v1.0/me/drive",
  "test_method": "GET",
  "auth_header": null,
  "required_fields": [
   "tenant_id",
   "client_id"
  ],
  "secret_fields": [
   "client_secret"
  ],
  "scopes": [
   {
    "name": "Files.ReadWrite.All",
    "purpose": "Sync files"
   },
   {
    "name": "Sites.ReadWrite.All",
    "purpose": "Manage site libraries"
   }
  ],
  "webhook_events": [
   "updated"
  ],
  "config_defaults": {
   "cloud": "global"
  },
  "webhook": {
   "register_path": "/v1.0/subscriptions",
   "renew_method": "PATCH",
   "renew_before_hours": 12,
   "events": [
    "updated"
   ]
  },
  "ext_kind": "sharepoint",
  "default_hosting_mode": "cloud"
 },
 {
  "id": "onedrive",
  "key": "onedrive",
  "provider": "onedrive",
  "package": 15,
  "tab": 6,
  "display_name": "OneDrive",
  "display_name_ar": "ون درايف",
  "auth_type": "oauth2",
  "status": "package",
  "default_enabled": false,
  "hosting_modes": [
   "cloud"
  ],
  "base_url": "https://graph.microsoft.com",
  "allowed_hosts": [
   "graph.microsoft.com",
   "login.microsoftonline.com"
  ],
  "test_path": "/",
  "test_method": "GET",
  "auth_header": null,
  "required_fields": [
   "tenant_id",
   "client_id"
  ],
  "secret_fields": [
   "client_secret"
  ],
  "scopes": [],
  "webhook_events": [],
  "config_defaults": {},
  "webhook": null,
  "ext_kind": "onedrive",
  "default_hosting_mode": "cloud"
 },
 {
  "id": "s3-minio",
  "key": "s3_minio",
  "provider": "s3",
  "package": 27,
  "tab": 6,
  "display_name": "S3 / MinIO",
  "display_name_ar": "تخزين S3",
  "auth_type": "api_key",
  "status": "package",
  "default_enabled": false,
  "hosting_modes": [
   "cloud",
   "self_hosted"
  ],
  "base_url": null,
  "allowed_hosts": [],
  "test_path": "/",
  "test_method": "GET",
  "auth_header": null,
  "required_fields": [
   "bucket",
   "region"
  ],
  "secret_fields": [
   "access_key",
   "secret_key"
  ],
  "scopes": [],
  "webhook_events": [],
  "config_defaults": {},
  "webhook": null,
  "ext_kind": null,
  "default_hosting_mode": "cloud"
 },
 {
  "id": "azure-blob-gcs-webdav",
  "key": "azure_blob_gcs_webdav",
  "provider": "azure_blob",
  "package": 50,
  "tab": 6,
  "display_name": "Azure Blob / GCS / WebDAV",
  "display_name_ar": "تخزين إضافي",
  "auth_type": "api_key",
  "status": "package",
  "default_enabled": false,
  "hosting_modes": [
   "cloud"
  ],
  "base_url": null,
  "allowed_hosts": [],
  "test_path": "/",
  "test_method": "GET",
  "auth_header": null,
  "required_fields": [
   "account",
   "container"
  ],
  "secret_fields": [
   "credential"
  ],
  "scopes": [],
  "webhook_events": [],
  "config_defaults": {},
  "webhook": null,
  "ext_kind": null,
  "default_hosting_mode": "cloud"
 },
 {
  "id": "ftp-sftp",
  "key": "ftp_sftp",
  "provider": "sftp",
  "package": 59,
  "tab": 6,
  "display_name": "FTP / SFTP",
  "display_name_ar": "نقل الملفات",
  "auth_type": "api_key",
  "status": "package",
  "default_enabled": false,
  "hosting_modes": [
   "self_hosted",
   "cloud"
  ],
  "base_url": null,
  "allowed_hosts": [],
  "test_path": "/",
  "test_method": "GET",
  "auth_header": null,
  "required_fields": [
   "host",
   "port",
   "username"
  ],
  "secret_fields": [
   "password",
   "private_key"
  ],
  "scopes": [],
  "webhook_events": [],
  "config_defaults": {},
  "webhook": null,
  "ext_kind": null,
  "default_hosting_mode": "self_hosted"
 },
 {
  "id": "backup-restore-drive",
  "key": "backup_restore_drive",
  "provider": "backup_drive",
  "package": 28,
  "tab": 6,
  "display_name": "Backup / restore / Drive",
  "display_name_ar": "النسخ الاحتياطي والاستعادة",
  "auth_type": "oauth2",
  "status": "package",
  "default_enabled": false,
  "hosting_modes": [
   "cloud"
  ],
  "base_url": null,
  "allowed_hosts": [],
  "test_path": "/",
  "test_method": "GET",
  "auth_header": null,
  "required_fields": [
   "client_id"
  ],
  "secret_fields": [
   "client_secret",
   "refresh_token"
  ],
  "scopes": [],
  "webhook_events": [],
  "config_defaults": {},
  "webhook": null,
  "ext_kind": null,
  "default_hosting_mode": "cloud"
 },
 {
  "id": "weather",
  "key": "weather",
  "provider": "weather",
  "package": 12,
  "tab": 7,
  "display_name": "Weather (Open-Meteo / MET Norway)",
  "display_name_ar": "الطقس",
  "auth_type": "none",
  "status": "package",
  "default_enabled": false,
  "hosting_modes": [
   "cloud"
  ],
  "base_url": "https://api.open-meteo.com",
  "allowed_hosts": [
   "api.open-meteo.com",
   "api.met.no"
  ],
  "test_path": "/v1/forecast",
  "test_method": "GET",
  "auth_header": null,
  "required_fields": [],
  "secret_fields": [],
  "scopes": [],
  "webhook_events": [],
  "config_defaults": {},
  "webhook": null,
  "ext_kind": null,
  "default_hosting_mode": "cloud"
 },
 {
  "id": "google-maps",
  "key": "google_maps",
  "provider": "google_maps",
  "package": 26,
  "tab": 7,
  "display_name": "Google Maps",
  "display_name_ar": "خرائط جوجل",
  "auth_type": "api_key",
  "status": "package",
  "default_enabled": false,
  "hosting_modes": [
   "cloud"
  ],
  "base_url": "https://maps.googleapis.com",
  "allowed_hosts": [
   "maps.googleapis.com"
  ],
  "test_path": "/",
  "test_method": "GET",
  "auth_header": null,
  "required_fields": [],
  "secret_fields": [
   "api_key"
  ],
  "scopes": [],
  "webhook_events": [],
  "config_defaults": {},
  "webhook": null,
  "ext_kind": null,
  "default_hosting_mode": "cloud"
 },
 {
  "id": "cloud-geocoding-routing",
  "key": "cloud_geocoding_routing",
  "provider": "geocoding",
  "package": 46,
  "tab": 7,
  "display_name": "Cloud geocoding / routing",
  "display_name_ar": "الترميز الجغرافي والتوجيه",
  "auth_type": "api_key",
  "status": "package",
  "default_enabled": false,
  "hosting_modes": [
   "cloud"
  ],
  "base_url": null,
  "allowed_hosts": [],
  "test_path": "/",
  "test_method": "GET",
  "auth_header": null,
  "required_fields": [],
  "secret_fields": [
   "api_key"
  ],
  "scopes": [],
  "webhook_events": [],
  "config_defaults": {},
  "webhook": null,
  "ext_kind": null,
  "default_hosting_mode": "cloud"
 },
 {
  "id": "oss-nms-telemetry",
  "key": "oss_nms_telemetry",
  "provider": "oss_nms",
  "package": 29,
  "tab": 8,
  "display_name": "OSS / NMS telemetry",
  "display_name_ar": "بيانات الشبكة والقياس",
  "auth_type": "api_key",
  "status": "package",
  "default_enabled": false,
  "hosting_modes": [
   "self_hosted",
   "cloud"
  ],
  "base_url": null,
  "allowed_hosts": [],
  "test_path": "/",
  "test_method": "GET",
  "auth_header": null,
  "required_fields": [
   "base_url"
  ],
  "secret_fields": [
   "api_key"
  ],
  "scopes": [],
  "webhook_events": [],
  "config_defaults": {},
  "webhook": null,
  "ext_kind": null,
  "default_hosting_mode": "self_hosted"
 },
 {
  "id": "oss-snmp-syslog",
  "key": "oss_snmp_syslog",
  "provider": "snmp_syslog",
  "package": 44,
  "tab": 8,
  "display_name": "OSS collector (SNMP / Syslog)",
  "display_name_ar": "جامع إنذارات الشبكة",
  "auth_type": "api_key",
  "status": "package",
  "default_enabled": false,
  "hosting_modes": [
   "self_hosted",
   "cloud"
  ],
  "base_url": null,
  "allowed_hosts": [],
  "test_path": "/",
  "test_method": "GET",
  "auth_header": null,
  "required_fields": [
   "host"
  ],
  "secret_fields": [
   "community_or_key"
  ],
  "scopes": [],
  "webhook_events": [],
  "config_defaults": {},
  "webhook": null,
  "ext_kind": null,
  "default_hosting_mode": "self_hosted"
 },
 {
  "id": "monitoring-alerting",
  "key": "monitoring_alerting",
  "provider": "monitoring",
  "package": 55,
  "tab": 8,
  "display_name": "Monitoring / alerting / escalation",
  "display_name_ar": "المراقبة والتنبيه والتصعيد",
  "auth_type": "api_key",
  "status": "package",
  "default_enabled": false,
  "hosting_modes": [
   "cloud"
  ],
  "base_url": null,
  "allowed_hosts": [],
  "test_path": "/",
  "test_method": "GET",
  "auth_header": null,
  "required_fields": [],
  "secret_fields": [
   "api_key"
  ],
  "scopes": [],
  "webhook_events": [],
  "config_defaults": {},
  "webhook": null,
  "ext_kind": null,
  "default_hosting_mode": "cloud"
 },
 {
  "id": "opentelemetry",
  "key": "opentelemetry",
  "provider": "opentelemetry",
  "package": 40,
  "tab": 8,
  "display_name": "OpenTelemetry / external monitoring",
  "display_name_ar": "المراقبة الخارجية",
  "auth_type": "api_key",
  "status": "package",
  "default_enabled": false,
  "hosting_modes": [
   "cloud"
  ],
  "base_url": null,
  "allowed_hosts": [],
  "test_path": "/",
  "test_method": "GET",
  "auth_header": null,
  "required_fields": [
   "base_url"
  ],
  "secret_fields": [
   "api_key"
  ],
  "scopes": [],
  "webhook_events": [],
  "config_defaults": {},
  "webhook": null,
  "ext_kind": null,
  "default_hosting_mode": "cloud"
 },
 {
  "id": "kafka-mqtt",
  "key": "kafka_mqtt",
  "provider": "kafka",
  "package": 56,
  "tab": 8,
  "display_name": "Kafka / MQTT bridge",
  "display_name_ar": "جسر كافكا وMQTT",
  "auth_type": "api_key",
  "status": "package",
  "default_enabled": false,
  "hosting_modes": [
   "self_hosted",
   "cloud"
  ],
  "base_url": null,
  "allowed_hosts": [],
  "test_path": "/",
  "test_method": "GET",
  "auth_header": null,
  "required_fields": [
   "brokers"
  ],
  "secret_fields": [
   "credential"
  ],
  "scopes": [],
  "webhook_events": [],
  "config_defaults": {},
  "webhook": null,
  "ext_kind": null,
  "default_hosting_mode": "self_hosted"
 },
 {
  "id": "generic-webhooks",
  "key": "generic_webhooks",
  "provider": "generic_webhook",
  "package": 9,
  "tab": 8,
  "display_name": "Generic webhooks",
  "display_name_ar": "الويب هوك العامة",
  "auth_type": "webhook",
  "status": "package",
  "default_enabled": false,
  "hosting_modes": [
   "cloud"
  ],
  "base_url": null,
  "allowed_hosts": [],
  "test_path": "/",
  "test_method": "GET",
  "auth_header": null,
  "required_fields": [
   "base_url"
  ],
  "secret_fields": [
   "signing_secret"
  ],
  "scopes": [],
  "webhook_events": [],
  "config_defaults": {},
  "webhook": null,
  "ext_kind": null,
  "default_hosting_mode": "cloud"
 },
 {
  "id": "background-jobs",
  "key": "background_jobs",
  "provider": "background-jobs",
  "package": 8,
  "tab": 8,
  "display_name": "Background jobs / automation",
  "display_name_ar": "المهام الخلفية والأتمتة",
  "auth_type": "none",
  "status": "available",
  "default_enabled": false,
  "hosting_modes": [
   "embedded"
  ],
  "base_url": null,
  "allowed_hosts": [],
  "test_path": "/",
  "test_method": "GET",
  "auth_header": null,
  "required_fields": [],
  "secret_fields": [],
  "scopes": [],
  "webhook_events": [],
  "config_defaults": {},
  "webhook": null,
  "ext_kind": null,
  "default_hosting_mode": "embedded"
 },
 {
  "id": "github-inbound",
  "key": "github_inbound",
  "provider": "github",
  "package": 11,
  "tab": 9,
  "display_name": "GitHub",
  "display_name_ar": "جيت هب",
  "auth_type": "api_key",
  "status": "package",
  "default_enabled": false,
  "hosting_modes": [
   "cloud"
  ],
  "base_url": "https://api.github.com",
  "allowed_hosts": [
   "api.github.com"
  ],
  "test_path": "/",
  "test_method": "GET",
  "auth_header": null,
  "required_fields": [
   "repository"
  ],
  "secret_fields": [
   "webhook_secret",
   "token"
  ],
  "scopes": [],
  "webhook_events": [],
  "config_defaults": {},
  "webhook": null,
  "ext_kind": null,
  "default_hosting_mode": "cloud"
 },
 {
  "id": "gitlab-bitbucket",
  "key": "gitlab_bitbucket",
  "provider": "gitlab",
  "package": 52,
  "tab": 9,
  "display_name": "GitLab / Bitbucket",
  "display_name_ar": "مستودعات إضافية",
  "auth_type": "api_key",
  "status": "package",
  "default_enabled": false,
  "hosting_modes": [
   "cloud",
   "self_hosted"
  ],
  "base_url": null,
  "allowed_hosts": [],
  "test_path": "/",
  "test_method": "GET",
  "auth_header": null,
  "required_fields": [
   "base_url",
   "project"
  ],
  "secret_fields": [
   "token",
   "webhook_secret"
  ],
  "scopes": [],
  "webhook_events": [],
  "config_defaults": {},
  "webhook": null,
  "ext_kind": null,
  "default_hosting_mode": "cloud"
 },
 {
  "id": "release",
  "key": "release",
  "provider": "release",
  "package": 32,
  "tab": 9,
  "display_name": "Release publishing",
  "display_name_ar": "نشر الإصدارات",
  "auth_type": "webhook",
  "status": "available",
  "default_enabled": false,
  "hosting_modes": [
   "cloud",
   "self_hosted"
  ],
  "base_url": null,
  "allowed_hosts": [],
  "test_path": "/",
  "test_method": "GET",
  "auth_header": null,
  "required_fields": [
   "base_url"
  ],
  "secret_fields": [
   "secret"
  ],
  "scopes": [],
  "webhook_events": [
   "release_published"
  ],
  "config_defaults": {
   "push_path": "/releases",
   "test_path": "/"
  },
  "webhook": null,
  "ext_kind": "release",
  "default_hosting_mode": "cloud"
 },
 {
  "id": "updater-support",
  "key": "updater_support",
  "provider": "updater",
  "package": 34,
  "tab": 9,
  "display_name": "Updater / support centre",
  "display_name_ar": "المحدث ومركز الدعم",
  "auth_type": "api_key",
  "status": "package",
  "default_enabled": false,
  "hosting_modes": [
   "cloud"
  ],
  "base_url": null,
  "allowed_hosts": [],
  "test_path": "/",
  "test_method": "GET",
  "auth_header": null,
  "required_fields": [
   "base_url"
  ],
  "secret_fields": [
   "api_key"
  ],
  "scopes": [],
  "webhook_events": [],
  "config_defaults": {},
  "webhook": null,
  "ext_kind": null,
  "default_hosting_mode": "cloud"
 }
] as unknown as CatalogEntry[];

const byId = new Map<string, CatalogEntry>();
for (const e of CONNECTOR_CATALOG) {
  byId.set(e.id, e); byId.set(e.key, e); byId.set(e.provider, e);
  if (e.ext_kind) byId.set(e.ext_kind, e);
}

/** Resolve a catalog entry by id, legacy key, provider or ext kind. */
export function catalogById(id: unknown): CatalogEntry | null {
  return typeof id === 'string' ? (byId.get(id) ?? null) : null;
}

/** Entries of one Settings tab, in catalog order. */
export function catalogTab(tab: number): CatalogEntry[] {
  return CONNECTOR_CATALOG.filter((e) => e.tab === tab);
}

/**
 * Pinned-host check: when the catalog pins provider hosts, a configured
 * base URL must be https on one of them (exact host or a subdomain of a
 * pinned host). Entries without pinned hosts rely on pinned-https SSRF
 * resolution at call time. Returns an error detail or null.
 */
export function pinnedHostError(entry: CatalogEntry | null, baseUrl: unknown): string | null {
  if (!entry || entry.allowed_hosts.length === 0) return null;
  if (typeof baseUrl !== 'string' || !baseUrl) return null;
  let url: URL;
  try { url = new URL(baseUrl); } catch { return 'The base URL is not a valid URL.'; }
  if (url.protocol !== 'https:') return 'Only an https base URL is allowed.';
  if (url.username || url.password) return 'A pinned provider URL must not carry credentials.';
  if (url.port && url.port !== '443') return 'A pinned provider URL must use the standard https port.';
  const host = url.hostname.toLowerCase();
  const ok = entry.allowed_hosts.some((h) => host === h || host.endsWith(`.${h}`));
  return ok ? null
    : `The base URL host must be one of the pinned ${entry.display_name} hosts (${entry.allowed_hosts.join(', ')}).`;
}

/* ---- Acceptance verdict (folded from #4319 connector-acceptance) ---- */

export type AcceptancePhase = 'cold_start' | 'live_test' | 'round_trip' | 'diff_review' | 'heartbeat' | 'restore_drill';
export const ACCEPTANCE_PHASES: readonly AcceptancePhase[] = [
  'cold_start', 'live_test', 'round_trip', 'diff_review', 'heartbeat', 'restore_drill',
];
export const EVIDENCE_MAX_AGE_DAYS = 30;

export interface AcceptanceEvidence {
  connector: string; phase: AcceptancePhase; ok: boolean; at: string;
  detail: string; recordedBy: string;
}
export interface ConnectorVerdict { key: string; accepted: boolean; blockers: string[] }
export interface AcceptanceVerdict {
  accepted: boolean; connectors: ConnectorVerdict[]; unknownConnectors: string[];
}

/**
 * Fail-closed acceptance over the one catalog (#4319): a connector is
 * accepted only when cold_start, live_test, round_trip, diff_review,
 * heartbeat and restore_drill evidence all passed, in order, fresh, with
 * a named recorder and a concrete detail. Missing, failed, future,
 * out-of-order, stale, secret-bearing, generic or unknown-connector
 * evidence blocks acceptance and names the blocker.
 */
export function evaluateAcceptance(
  evidence: readonly AcceptanceEvidence[],
  now: Date = new Date(),
  registry: readonly CatalogEntry[] = CONNECTOR_CATALOG,
): AcceptanceVerdict {
  const known = new Set(registry.map((c) => c.id));
  const unknownConnectors = [...new Set(
    evidence.map((e) => e.connector).filter((k) => !known.has(k)))].sort();
  const maxAgeMs = EVIDENCE_MAX_AGE_DAYS * 24 * 3600_000;
  const connectors = registry.map((connector) => {
    const blockers: string[] = [];
    let previousAt = -Infinity;
    for (const phase of ACCEPTANCE_PHASES) {
      const rows = evidence
        .filter((e) => e.connector === connector.id && e.phase === phase)
        .sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
      const latest = rows[rows.length - 1];
      if (!latest) { blockers.push(`${phase}:missing`); continue; }
      const at = Date.parse(latest.at);
      if (!Number.isFinite(at)) { blockers.push(`${phase}:invalid_timestamp`); continue; }
      if (!latest.ok) { blockers.push(`${phase}:failed`); continue; }
      if (!latest.detail?.trim() || latest.detail.trim().length < 20
        || !latest.recordedBy?.trim()) { blockers.push(`${phase}:incomplete_evidence`); continue; }
      if (/(sk-[A-Za-z0-9]{16,}|-----BEGIN|password\s*[:=]\s*\S+|api[_-]?key\s*[:=]\s*\S+)/i.test(latest.detail)
        || /POST\s+\/sync\b|generic sync|fake webhook|mock response/i.test(latest.detail)) {
        blockers.push(`${phase}:invalid_evidence`); continue;
      }
      if (at > now.getTime() + 5 * 60_000) { blockers.push(`${phase}:future`); continue; }
      if (now.getTime() - at > maxAgeMs) { blockers.push(`${phase}:stale`); continue; }
      if (at < previousAt) { blockers.push(`${phase}:out_of_order`); continue; }
      previousAt = at;
    }
    return { key: connector.id, accepted: blockers.length === 0, blockers };
  });
  return {
    accepted: registry.length > 0 && unknownConnectors.length === 0 && connectors.every((c) => c.accepted),
    connectors, unknownConnectors,
  };
}
