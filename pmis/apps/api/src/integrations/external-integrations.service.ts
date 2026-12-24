import { Inject, Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { createHash, createHmac, createPrivateKey, hkdfSync, randomUUID, sign as cryptoSign, timingSafeEqual } from 'node:crypto';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { RateLimiter } from '../auth/rate-limiter';
import { decryptSecret, encryptSecret, parseEncKey } from '../common/totp';
import { makeVault } from './framework/secret-vault'; // 9991: one vault for every connector secret (own line)
import { adoptedConfigShape } from './framework/integration-framework.service';
import { runDbDoor } from '../platform/db-door';
import { mapDbError } from '../common/db-errors';
import { ProblemException, problems } from '../common/problem';
import { parse } from '../common/zod';
import { APP_CONFIG, AppConfig } from '../config/config';
import { DbService } from '../db/db.service';
import { applyContext, jobContext } from '../common/context';
import { checkWebhookUrl, requestPinnedHttpsBody, resolveWebhookUrl } from './outbound.service';
import { StorageService } from '../documents/storage.service';
import {
  buildOcspRequest, buildTimestampRequest, parseCrl, parseOcspResponse, parsePemCertificates,
  parsePemCertificatesChecked, parseTimestampResponse, runTrustEngineSelfTest,
  verifyCadesAttached, verifyCertificateChain, verifyPadesSignature,
} from '../engines/document-esign';
import { DEFAULT_DISPLAY_NAME } from '../settings/system-identifier';
import { checkWebhookUrl, requestPinnedHttps, requestPinnedHttpsBody, resolveWebhookUrl, retryAfterOf, type ResolvedWebhookUrl } from './pinned-https';
import { adaptiveBackoffSeconds } from './self-healing/suppression';
import { buildGoogleMeetEvent, googleMeetCalendarPath, googleMeetMissing, googleMeetSendUpdates, googleMeetTokenBody, parseGoogleMeetEvent, GOOGLE_MEET_HOSTS } from './google-meet'; // 99989
import { gated } from '../jobs/job-gate';
import { connectorTemplate, evaluateSmokeGate, expiryState } from './framework/connector-templates'; // 99979
import { pmoConnectorSeenKey } from '../automation-tower/engine-adapters';

type Json = Record<string, unknown>;
const EXT_KINDS = ['scim', 'esign', 'erp', 'jira', 'release', 'teams', 'slack', 'zoom', 'google_meet', 'sharepoint', 'onedrive'] as const;
/** Kinds whose sealed secret is a JSON envelope entered part by part in Settings. */
const ENVELOPE_SECRET_KEYS: Partial<Record<ExtKind, string[]>> = {
  slack: ['webhook_url', 'bot_token', 'signing_secret'],
  zoom: ['client_secret', 'webhook_secret_token'],
};
export type ExtKind = (typeof EXT_KINDS)[number];

const reason = z.string().trim().min(3).max(1000);
const httpsUrl = z.string().trim().max(500).refine((v) => /^https:\/\/[^/\s]+/.test(v), 'An https URL.');
const configSchema = z.object({
  base_url: httpsUrl.optional(),
  provider: z.enum(['docusign', 'dropbox_sign', 'generic']).optional(),
  // E-sign provider auth (migration 12314): the DocuSign account ID / Dropbox Sign account ID, the
  // sign-in mode, and the OAuth fields (client id, token URL, scope, JWT user id, validation URL).
  esign_account_id: z.string().trim().min(1).max(200).optional(),
  esign_auth_mode: z.enum(['bearer', 'oauth_client_credentials', 'oauth_jwt']).optional(),
  esign_oauth_client_id: z.string().trim().min(1).max(200).optional(),
  esign_oauth_token_url: httpsUrl.optional(),
  esign_oauth_scope: z.string().trim().min(1).max(300).optional(),
  esign_oauth_user_id: z.string().trim().min(1).max(200).optional(),
  esign_userinfo_url: httpsUrl.optional(),
  // Envelope lifecycle (migration 12314): provider paths for the signed-copy download, the
  // provider-side void and reminders; {external_id} is substituted. Webhook timestamp tolerance.
  esign_download_path: z.string().trim().regex(/^\/[A-Za-z0-9/_{}-]{0,200}$/).optional(),
  esign_void_path: z.string().trim().regex(/^\/[A-Za-z0-9/_{}-]{0,200}$/).optional(),
  esign_reminder_path: z.string().trim().regex(/^\/[A-Za-z0-9/_{}-]{0,200}$/).optional(),
  esign_webhook_tolerance_seconds: z.number().int().min(30).max(3600).optional(),
  // Trust activation (quota 3): certificates / RFC 3161 TSA / PAdES / CAdES / OCSP / CRL.
  // The admin enters these in Settings; TSA/responder credentials ride the one sealed
  // secret envelope (tsa_username/tsa_password, ocsp_username/ocsp_password), never env.
  trust_ca_pem: z.string().trim().max(20000).optional(),
  trust_intermediate_pem: z.string().trim().max(20000).optional(),
  trust_require_chain: z.boolean().optional(),
  trust_tsa_url: httpsUrl.optional(),
  trust_tsa_policy_oid: z.string().trim().regex(/^[0-9]+(\.[0-9]+)+$/).max(100).optional(),
  trust_require_timestamp: z.boolean().optional(),
  trust_pades_enabled: z.boolean().optional(),
  trust_cades_enabled: z.boolean().optional(),
  trust_ocsp_url: httpsUrl.optional(),
  trust_require_ocsp: z.boolean().optional(),
  trust_crl_url: httpsUrl.optional(),
  trust_require_crl: z.boolean().optional(),
  project_key: z.string().trim().regex(/^[A-Z][A-Z0-9_]{1,19}$/).optional(),
  system_name: z.string().trim().min(1).max(120).optional(),
  company_code: z.string().trim().min(1).max(60).optional(),
  issuer: z.string().trim().min(1).max(200).optional(),
  direction: z.enum(['two_way', 'inbound', 'outbound']).optional(),
  conflict_policy: z.enum(['manual', 'external_wins', 'local_wins']).optional(),
  sync_interval_minutes: z.number().int().min(5).max(1440).optional(),
  push_path: z.string().trim().regex(/^\/[A-Za-z0-9/_-]{0,200}$/).optional(),
  workspace_name: z.string().trim().min(1).max(200).optional(),
  test_path: z.string().trim().regex(/^\/[A-Za-z0-9/_?=&.-]{0,300}$/).optional(),
  channel: z.string().trim().min(1).max(200).optional(),
  // Google Meet (99989): ids are data, client_secret/refresh_token live in the sealed envelope.
  client_id: z.string().trim().min(1).max(300).optional(),
  calendar_id: z.string().trim().min(1).max(320).optional(),
  organizer_email: z.string().trim().email().max(320).optional(),
  send_updates: z.enum(['all', 'externalOnly', 'none']).optional(),
  timezone: z.string().trim().min(1).max(100).optional(),
  team_name: z.string().trim().min(1).max(200).optional(),
  auth_mode: z.enum(['server_to_server', 'oauth', 'client_credentials', 'delegated_refresh']).optional(),
  account_id: z.string().trim().min(1).max(200).optional(),
  host_email: z.string().trim().max(320).optional(),
  api_base_url: httpsUrl.optional(),
  oauth_base_url: httpsUrl.optional(),
  auto_create_on_meeting: z.boolean().optional(),
  decision_notify: z.boolean().optional(),
  recording_enabled: z.boolean().optional(),
  transcript_enabled: z.boolean().optional(),
  waiting_room: z.boolean().optional(),
  join_before_host: z.boolean().optional(),
  mute_upon_entry: z.boolean().optional(),
  approval_type: z.number().int().min(0).max(2).optional(),
  registration_required: z.boolean().optional(),
  ...adoptedConfigShape,
  // Teams Graph (99986) + Google Meet (99989) + Microsoft 365 files (99966): ids are data,
  // secrets live in the sealed secret envelope. Sovereign clouds are an enum, never a free URL.
  notify_on: z.array(z.enum(['task_created', 'task_completed', 'task_overdue', 'record_submitted', 'record_approved', 'sla_breach', 'release_published', 'meeting_created', 'meeting_cancelled', 'meeting_decision', 'minutes_ready', 'recording_ready', 'transcript_ready'])).max(20).optional(),
  message_format: z.enum(['card', 'text']).optional(),
  graph_enabled: z.boolean().optional(),
  tenant_id: z.string().trim().min(1).max(200).optional(),
  organizer_upn: z.string().trim().email().max(320).optional(),
  team_id: z.string().trim().min(1).max(200).optional(),
  channel_id: z.string().trim().min(1).max(500).optional(),
  cloud: z.enum(['global', 'us_gov', 'gcc', 'gcc_high', 'dod', 'china']).optional(),
  auto_create_meetings: z.boolean().optional(),
  sync_recording: z.boolean().optional(),
  sync_transcript: z.boolean().optional(),
  apply_transcript_as_minutes: z.boolean().optional(),
  post_decisions: z.boolean().optional(),
  post_minutes: z.boolean().optional(),
  record_automatically: z.boolean().optional(),
  allow_transcription: z.boolean().optional(),
  lobby_bypass: z.enum(['organizer', 'organization', 'organizationAndFederated', 'everyone', 'invited']).optional(),
  site_hostname: z.string().trim().regex(/^[A-Za-z0-9.-]+$/).max(253).optional(),
  site_path: z.string().trim().regex(/^\/[A-Za-z0-9/_-]*$/).max(500).optional(),
  drive_id: z.string().trim().min(1).max(512).optional(),
  user_principal_name: z.string().trim().email().max(320).optional(),
  root_folder: z.string().trim().max(500).optional(),
  decision_folder: z.string().trim().max(200).optional(),
  auto_link_on_decision: z.boolean().optional(),
  sharing_scope: z.enum(['anonymous', 'organization', 'users']).optional(),
  sharing_type: z.enum(['view', 'edit', 'embed']).optional(),
  max_upload_mb: z.number().int().min(1).max(100).optional(),
  file_events: z.array(z.enum(['decision_created', 'document_linked', 'file_uploaded', 'file_shared', 'file_copied'])).max(10).optional(),
  oauth_redirect_uri: httpsUrl.optional(),
  // SharePoint/OneDrive libraries, default folders and two-way sync rules (point 22).
  library_name: z.string().trim().min(1).max(200).optional(),
  sync_enabled: z.boolean().optional(),
  sync_delete_propagation: z.boolean().optional(),
  sync_folder: z.string().trim().max(500).optional(),
  sync_max_items: z.number().int().min(1).max(1000).optional(),
  project_folder_template: z.string().trim().min(1).max(300).optional(),
  record_folder_template: z.string().trim().min(1).max(300).optional(),
  register_folder_template: z.string().trim().min(1).max(300).optional(),
  default_subfolders: z.string().trim().min(1).max(500).optional(),
  // Connector activation framework (99979): deployment choice, template,
  // credential expiry watch, webhook notification URL, Meet import/sync.
  deployment_mode: z.enum(['cloud', 'embedded', 'self_hosted']).optional(),
  template_key: z.string().trim().regex(/^[a-z][a-z0-9_-]{1,60}$/).optional(),
  secret_expires_at: z.string().trim().max(40).optional(),
  webhook_notification_url: httpsUrl.optional(),
  sync_attendance: z.boolean().optional(),
  import_window_days: z.number().int().min(1).max(365).optional(),
}).strict();
const settingBody = z.object({
  enabled: z.boolean(),
  config: configSchema.default({}),
  secret: z.string().min(16).max(4000).optional(),
  clear_secret: z.boolean().default(false),
  reason,
}).strict();
const scimBody = z.object({
  externalId: z.string().trim().min(1).max(512).optional(),
  userName: z.string().trim().min(1).max(320),
  displayName: z.string().trim().max(200).optional(),
  active: z.boolean().default(true),
  emails: z.array(z.object({ value: z.string().trim().max(320), primary: z.boolean().optional() }).passthrough()).max(10).optional(),
}).passthrough();
const scimPatchBody = z.object({
  Operations: z.array(z.object({
    op: z.string().trim().max(20),
    path: z.string().trim().max(120).optional(),
    value: z.unknown().optional(),
  }).passthrough()).min(1).max(50),
}).passthrough();
const envelopeBody = z.object({
  subject: z.string().trim().min(1).max(300),
  document_ref: z.string().trim().min(1).max(1000),
  record_register: z.string().trim().regex(/^[a-z][a-z_]{1,30}$/).optional(),
  record_id: z.string().uuid().optional(),
  signers: z.array(z.object({
    name: z.string().trim().min(1).max(200),
    email: z.string().trim().email().max(320),
    role: z.string().trim().max(60).optional(),
    user_id: z.string().uuid().optional(),
  }).strict()).min(1).max(20),
  // Envelope lifecycle (migration 12314): routing/quorum/deadline/reminders, scope for the
  // per-party/project/document-type/role policy + adapter, approval level of the journey.
  routing_mode: z.enum(['sequential', 'parallel']).optional(),
  quorum: z.number().int().min(1).max(20).optional(),
  requirement: z.enum(['mandatory', 'optional', 'conditional']).optional(),
  assurance_level: z.number().int().min(0).max(3).optional(),
  expiry_days: z.number().int().min(1).max(365).optional(),
  reminder_interval_hours: z.number().int().min(1).max(720).optional(),
  max_reminders: z.number().int().min(0).max(20).optional(),
  party_ref: z.string().trim().min(1).max(200).optional(),
  project_ref: z.string().trim().min(1).max(200).optional(),
  document_type_code: z.string().trim().min(1).max(200).optional(),
  policy_role: z.string().trim().min(1).max(200).optional(),
  approval_level: z.string().trim().min(1).max(80).optional(),
  document_sha256: z.string().trim().regex(/^[0-9a-f]{64}$/i).optional(),
  source_file_id: z.string().uuid().optional(),
  // Steering-committee binding (#4050): one frozen decision version + fingerprints.
  // The database enforces all-or-none, document_sha256 = decision fingerprint, a
  // slot:/record:steering_decisions: reference and one live envelope per decision.
  steering_decision_id: z.string().uuid().optional(),
  steering_submission_id: z.string().uuid().optional(),
  steering_decision_sha256: z.string().trim().regex(/^[0-9a-f]{64}$/i).optional(),
  steering_evidence_pack_sha256: z.string().trim().regex(/^[0-9a-f]{64}$/i).optional(),
  reason,
}).strict();
const voidBody = z.object({
  second_approver_id: z.string().uuid().optional(),
  reason,
}).strict();
const supersedeBody = envelopeBody.partial().extend({ reason }).strict();
const adapterBody = z.object({
  scope_kind: z.enum(['global', 'party', 'project', 'document_type', 'role']).default('global'),
  scope_id: z.string().trim().max(200).optional(),
  provider: z.enum(['docusign', 'dropbox_sign', 'generic']),
  enabled: z.boolean().default(false),
  config: configSchema.default({}),
  secret: z.string().min(8).max(4000).optional(),
  clear_secret: z.boolean().default(false),
  reason,
}).strict();
const policyBody = z.object({
  scope_kind: z.enum(['global', 'party', 'project', 'document_type', 'role']).default('global'),
  scope_id: z.string().trim().max(200).optional(),
  enabled: z.boolean().optional(),
  requirement: z.enum(['mandatory', 'optional', 'conditional']).optional(),
  assurance_level: z.number().int().min(0).max(3).optional(),
  routing_mode: z.enum(['sequential', 'parallel']).optional(),
  quorum: z.number().int().min(1).max(20).optional(),
  expiry_days: z.number().int().min(1).max(365).optional(),
  reminder_interval_hours: z.number().int().min(1).max(720).optional(),
  max_reminders: z.number().int().min(0).max(20).optional(),
  void_requires_second: z.boolean().optional(),
  approval_level: z.string().trim().min(1).max(80).optional(),
  auto_send: z.boolean().optional(),
  escalate_after_reminders: z.number().int().min(0).max(20).optional(),
  auto_supersede_on_expiry: z.boolean().optional(),
  auto_resend_max: z.number().int().min(0).max(5).optional(),
  reason,
}).strict();
const testSendBody = z.object({ reason }).strict();
const linkBody = z.object({
  entity_type: z.enum(['task', 'record', 'site', 'contractor', 'invoice', 'document']),
  local_id: z.string().trim().min(1).max(200),
  external_id: z.string().trim().min(1).max(512),
  external_key: z.string().trim().max(200).optional(),
  direction: z.enum(['two_way', 'inbound', 'outbound']).default('two_way'),
  local_version: z.string().max(200).optional(),
  external_version: z.string().max(200).optional(),
  payload: z.record(z.string(), z.unknown()).default({}),
  reason,
}).strict();
const pushBody = z.object({ payload: z.record(z.string(), z.unknown()).default({}), reason }).strict();
const releaseBody = z.object({
  name: z.string().trim().min(1).max(200),
  version_label: z.string().trim().min(1).max(80),
  status: z.enum(['planned', 'in_progress', 'released', 'archived']).default('planned'),
  target_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  notes: z.string().max(2000).default(''),
  reason,
}).strict();
const releaseItemBody = z.object({
  item_type: z.enum(['task', 'record', 'site', 'manual']),
  item_ref: z.string().trim().min(1).max(300),
  title: z.string().max(300).default(''),
  status: z.enum(['included', 'done', 'deferred', 'removed']).default('included'),
  reason,
}).strict();
const NOTIFY_EVENTS = ['task_created', 'task_completed', 'task_overdue', 'record_submitted', 'record_approved', 'sla_breach', 'release_published', 'meeting_created', 'meeting_cancelled', 'meeting_decision', 'minutes_ready', 'recording_ready', 'transcript_ready'] as const;
const notifyBody = z.object({
  event_type: z.enum(NOTIFY_EVENTS),
  entity_type: z.enum(['task', 'record', 'site', 'contractor', 'invoice', 'document']).optional(),
  local_id: z.string().trim().min(1).max(200).optional(),
  title: z.string().trim().min(1).max(300),
  text: z.string().trim().max(2000).default(''),
  reason,
}).strict();


const reasonBody = z.object({ reason }).strict();
const TEAMS_CLOUDS = {
  global: { authority: 'https://login.microsoftonline.com', graph: 'https://graph.microsoft.com/v1.0', scope: 'https://graph.microsoft.com/.default' },
  us_gov: { authority: 'https://login.microsoftonline.us', graph: 'https://graph.microsoft.us/v1.0', scope: 'https://graph.microsoft.us/.default' },
  china: { authority: 'https://login.partner.microsoftonline.cn', graph: 'https://microsoftgraph.chinacloudapi.cn/v1.0', scope: 'https://microsoftgraph.chinacloudapi.cn/.default' },
} as const;
type TeamsCloud = keyof typeof TEAMS_CLOUDS;

/** The Graph calendar event for a Connect meeting: invitees, Teams online meeting, recording switches. */
export function buildTeamsGraphEvent(config: Json, meeting: Json, participants: Json[]): Json {
  const tz = typeof config.timezone === 'string' && config.timezone ? config.timezone : 'UTC';
  const attendees = participants
    .filter((p) => typeof p.email === 'string' && p.email.includes('@') && p.role !== 'organizer')
    .map((p) => ({
      emailAddress: { address: p.email as string, name: typeof p.name === 'string' ? p.name : (p.email as string) },
      type: p.role === 'optional' ? 'optional' : 'required',
    }));
  return {
    subject: String(meeting.title ?? 'Meeting'),
    body: { contentType: 'text', content: String(meeting.body ?? '') },
    start: { dateTime: String(meeting.starts_at ?? ''), timeZone: tz },
    end: { dateTime: String(meeting.ends_at ?? ''), timeZone: tz },
    location: typeof meeting.location === 'string' && meeting.location ? { displayName: meeting.location } : undefined,
    attendees,
    isOnlineMeeting: true,
    onlineMeetingProvider: 'teamsForBusiness',
    onlineMeeting: {
      recordAutomatically: config.record_automatically === true,
      allowTranscription: config.allow_transcription !== false,
      lobbyBypassSettings: { scope: typeof config.lobby_bypass === 'string' ? config.lobby_bypass : 'organization' },
    },
  };
}

/** What Graph activation still needs; empty means the admin only flips the toggle. */
export function teamsGraphMissing(config: Json, env: Json): string[] {
  const missing: string[] = [];
  if (config.graph_enabled !== true) missing.push('graph_enabled');
  if (typeof config.tenant_id !== 'string' || !config.tenant_id) missing.push('tenant_id');
  if (typeof config.client_id !== 'string' || !/^[0-9a-fA-F-]{36}$/.test(config.client_id)) missing.push('client_id');
  if (typeof config.organizer_upn !== 'string' || !config.organizer_upn) missing.push('organizer_upn');
  if (typeof env.client_secret !== 'string' || !env.client_secret) missing.push('client_secret');
  return missing;
}

const zoomMeetingBody = z.object({
  connect_meeting_id: z.string().uuid().optional(),
  entity_type: z.enum(['task', 'record', 'site', 'contractor', 'invoice', 'document', 'decision', 'meeting']).optional(),
  local_id: z.string().trim().min(1).max(200).optional(),
  topic: z.string().trim().min(1).max(200),
  agenda: z.string().max(2000).default(''),
  starts_at: z.string().datetime({ offset: true }),
  duration_minutes: z.number().int().min(1).max(1440).default(60),
  timezone: z.string().trim().min(1).max(100).optional(),
  host_email: z.string().trim().max(320).optional(),
  dedup_key: z.string().trim().min(1).max(512).optional(),
  invites: z.array(z.object({
    email: z.string().trim().email().max(320),
    name: z.string().trim().max(200).default(''),
    role: z.enum(['organizer', 'required', 'optional']).default('required'),
  }).strict()).max(200).default([]),
  reason,
}).strict();

const PUBLIC_LIMIT = 120;

/**
 * TEST2-09 (B09) key order for integration secrets: [active, ...read-only fallbacks]. The active
 * key is the dedicated INTEGRATION_ENC_KEY when set, else an HKDF domain-separated derivation
 * from TOTP_ENC_KEY — never the TOTP key itself. Fallbacks (derived, then the pre-fix TOTP key)
 * exist only so rows written before this fix still read. Null when a configured key is malformed.
 * NOTE: the HKDF label is a key-derivation constant; changing it would orphan stored secrets.
 */
export function integrationEncKeys(totpEncKey: string, integrationEncKey?: string): Buffer[] | null {
  const totp = parseEncKey(totpEncKey);
  if (!totp) return null;
  const derived = Buffer.from(hkdfSync('sha256', totp, Buffer.alloc(0), 'pmis-external-integrations', 32));
  if (!integrationEncKey) return [derived, totp];
  const dedicated = parseEncKey(integrationEncKey);
  if (!dedicated) return null;
  return [dedicated, derived, totp];
}

/**
 * FT-27/FT-39/FT-34/FT-42/FT-43 (migration 4296): SCIM provisioning, e-signature through a configured
 * provider, two-way ERP and tracker sync, and release management. External integrations are OFF by default:
 * a System Admin enables each one in Settings with its config and secret (stored encrypted, never returned).
 * SCIM and the webhooks authenticate with that secret; outbound calls only go to the admin-configured https
 * Team chat (migration 9619): channel messages (MessageCard) and inbound channel events. The
 * stored secret is a JSON envelope {"webhook_url", "security_token?", "bot_token?", "signing_secret?"}; the webhook URL is the
 * credential, so it never sits in config.
 * Channel chat (migration 9986): channel messages (Block Kit) and inbound channel events, via
 * the incoming webhook or the bot API. The stored secret is a JSON envelope {"webhook_url",
 * "bot_token?", "signing_secret?"}; the webhook URL is the credential, so it never sits in config.
 * base URL after the same public-address check the outbound webhooks use.
 * E-sign provider auth + test-send (migration 12314): the provider fields (account id, sign-in mode, OAuth
 * client id / token URL / scope / JWT user id, validation URL) are config; the secret slot holds the API key
 * or bearer token as plain text, or a JSON envelope {"api_key", "oauth_client_secret?"} when an OAuth mode
 * needs a client secret (or RSA key) as well. Test-send validates the credentials without sending anything.
 */
@Injectable()
export class ExternalIntegrationsService implements OnApplicationBootstrap, OnModuleDestroy {
  /**
   * One request to an admin-configured provider URL, connected only to the addresses that
   * passed the public-address check in the same attempt (Strix 2026-12-18): checkWebhookUrl
   * alone leaves a DNS-rebinding window because fetch resolves the name again at connect
   * time, and these requests carry provider secrets. Redirects are never followed.
   */
  private async pinnedFetch(url: string, init: { method?: string; headers?: Record<string, string>; body?: string | Buffer; signal?: unknown; redirect?: unknown } = {}):
    Promise<{ status: number; ok: boolean; headers: { get: (name: string) => string | null }; json: () => Promise<Json>; text: () => Promise<string>; arrayBuffer: () => Promise<ArrayBuffer> }> {
    const resolved = await resolveWebhookUrl(url);
    if ('error' in resolved) throw new Error(`provider URL refused: ${resolved.error}`);
    // AUTO-01: adaptive backoff on a 429/503 provider answer (Retry-After
    // honoured, bounded; a long window returns the 429 to the caller and
    // its queue/circuit instead of blocking the request).
    let res = await requestPinnedHttpsBody(resolved.target, {
      method: init.method ?? 'GET', headers: init.headers ?? {}, body: init.body,
      timeoutMs: 20_000, maxResponseBytes: 25 * 1024 * 1024,
    });
    for (let attempt = 0; (res.status === 429 || res.status === 503) && attempt < 2; attempt += 1) {
      const wait = adaptiveBackoffSeconds(
        { backoff_base_seconds: 1, backoff_max_seconds: 30 }, attempt,
        retryAfterOf(res.headers) ?? null, url);
      if (wait > 10) break;
      await new Promise((r) => { const t = setTimeout(r, wait * 1000); t.unref?.(); });
      res = await requestPinnedHttpsBody(resolved.target, {
        method: init.method ?? 'GET', headers: init.headers ?? {}, body: init.body,
        timeoutMs: 20_000, maxResponseBytes: 25 * 1024 * 1024,
      });
    }
    const text = res.body.toString('utf8');
    return {
      status: res.status, ok: res.status >= 200 && res.status < 300,
      headers: { get: (name: string) => { const v = res.headers[name.toLowerCase()]; return Array.isArray(v) ? (v[0] ?? null) : (v ?? null); } },
      json: async () => JSON.parse(text) as Json,
      text: async () => text,
      arrayBuffer: async () => res.body.buffer.slice(res.body.byteOffset, res.body.byteOffset + res.body.byteLength) as ArrayBuffer,
    };
  }

  private readonly log = new Logger('ExternalIntegrations');
  private teamsTimer: NodeJS.Timeout | undefined;
  private maintenanceTimer: NodeJS.Timeout | undefined;
  private teamsDispatchInflight = false;
  private zoomTimer: NodeJS.Timeout | undefined;
  private zoomBusy: Promise<unknown> | null = null;

  constructor(
    private readonly db: DbService,
    private readonly limiter: RateLimiter,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly storage: StorageService,
  ) {}

  private encKeys(): Buffer[] {
    const keys = integrationEncKeys(this.config.totpEncKey, this.config.integrationEncKey);
    if (!keys) throw new ProblemException(500, 'internal_error', { detail: 'The integration secret key is not configured.' });
    return keys;
  }

  /** The key new integration secrets encrypt under: INTEGRATION_ENC_KEY when set, else the derived key. */
  /**
   * Automatic Zoom queue worker (job_registry code zoom_sync, seeded ON): after a System Admin
   * enables Zoom, queued Connect meetings and decision links are processed with no manual step.
   * The manual endpoint stays as an admin override; both paths claim rows atomically, so a row
   * is never processed twice. Off/unconfigured Zoom is a silent no-op, never an error loop.
   */
  onApplicationBootstrap(): void {
    if (!this.config.jobsEnabled) return;
    this.zoomTimer = setInterval(() => {
      void gated(this.db, 'zoom_sync', () => this.zoomQueueTick())
        .catch((e: unknown) => this.log.warn(`zoom_sync failed: ${e instanceof Error ? e.message : 'error'}`));
    }, 60_000);
    this.zoomTimer.unref();
    // 99986 scheduler: queued Teams events and automatic meetings drain every minute once the
    // admin has activated the kind; no button press is part of activation. Off in tests.
    this.teamsTimer = setInterval(() => void this.teamsDispatchSystem(), 60_000);
    this.teamsTimer.unref();
    // 99979 connector maintenance (job_registry connector_maintenance, hourly):
    // webhook subscription renewal, credential expiry alerts, Connect retention.
    this.maintenanceTimer = setInterval(() => {
      void gated(this.db, 'connector_maintenance', () => this.connectorMaintenance())
        .catch((e: unknown) => this.log.warn(`connector_maintenance failed: ${e instanceof Error ? e.message : 'error'}`));
    }, 3_600_000);
    this.maintenanceTimer.unref();
  }

  async onModuleDestroy(): Promise<void> {
    if (this.zoomTimer) clearInterval(this.zoomTimer);
    this.zoomTimer = undefined;
    if (this.teamsTimer) clearInterval(this.teamsTimer);
    this.teamsTimer = undefined;
    if (this.maintenanceTimer) clearInterval(this.maintenanceTimer);
    this.maintenanceTimer = undefined;
    if (this.zoomBusy) await this.zoomBusy.catch(() => undefined);
  }

  private async zoomQueueTick(): Promise<void> {
    if (this.zoomBusy) return;
    const s = await this.setting('zoom', true);
    if (!s.enabled || !s.secret) return;
    this.zoomBusy = this.zoomProcessQueue({ reason: 'Automatic Zoom queue processing (zoom_sync).' }, true);
    try { await this.zoomBusy; } finally { this.zoomBusy = null; }
  }

  /** Zoom door: the signed zoom_sync job in the background, the signed-in admin otherwise. */
  private doorZoom(sql: Prisma.Sql, job: boolean): Promise<Json> {
    return job ? this.doorJob(sql, 'zoom_sync') : this.door(sql);
  }

  /**
   * Release publish transport (9991): pinned https only — the target was
   * resolved once and every address validated public, redirects are never
   * followed, so the sealed secret cannot be steered to a private/internal
   * host by a second DNS answer (SSRF/DNS rebinding). Tests stub this seam.
   */
  private releaseTransport: (target: ResolvedWebhookUrl, secret: string, body: string) => Promise<number> =
    (target, secret, body) => requestPinnedHttps(target, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${secret}` },
      body,
      timeoutMs: 10_000,
    });

  private encKey(): Buffer {
    return this.encKeys()[0]!;
  }

  /** Decrypt a stored integration secret through the active key, then the read-only fallbacks. */
  private decryptStored(kind: ExtKind, enc: string): string {
    let lastError: unknown = null;
    for (const key of this.encKeys()) {
      try {
        return decryptSecret(key, `ext:${kind}`, enc).toString('utf8');
      } catch (e) {
        lastError = e;
      }
    }
    throw lastError instanceof Error ? lastError : new Error('unreadable integration secret');
  }

  private door(sql: Prisma.Sql): Promise<Json> {
    // Public endpoints run without a request transaction, so the door
    // runs in its own transaction there (see platform/db-door).
    return runDbDoor(this.db, 'ext_int', sql, {}, true);
  }

  /**
   * A public door the database opens only for its signed job (door rule: no person on these
   * endpoints, so the signed job name is the proof). The bearer token / webhook signature
   * check runs first in requireScim / requireWebhook.
   */
  private async doorJob(sql: Prisma.Sql, job: string): Promise<Json> {
    if (this.db.inRequestTx) {
      // These doors sit on public endpoints; a request transaction never reaches them.
      throw new ProblemException(500, 'internal_error', { detail: 'A public integration door was called inside a request transaction.' });
    }
    try {
      return await this.db.client.$transaction(async (tx) => {
        await applyContext(tx, jobContext(job));
        const rows = await tx.$queryRaw<{ r: Json | null }[]>(sql);
        return rows[0]?.r ?? {};
      });
    } catch (e) {
      if (e instanceof ProblemException) throw e;
      const p = mapDbError(e);
      if (!p) throw e;
      throw p;
    }
  }

  private kind(raw: string): ExtKind {
    if (!(EXT_KINDS as readonly string[]).includes(raw)) throw problems.notFound();
    return raw as ExtKind;
  }

  /**
   * The stored setting with the secret decrypted. `verify` is for the public SCIM and webhook checks (no person, no request transaction): they read it in a
   * transaction of their own with the signed job context ext_verify, which is the only proof ext_setting_for accepts without a signed-in person.
   * Signed-in callers use their request transaction and need the integration write right (checked in the database).
   */
  /** Refresh pmo_connectors.last_seen_at on a proven-healthy connector. */
  private async touchConnectorSeen(kind: string): Promise<void> {
    const seenKey = pmoConnectorSeenKey(kind);
    if (!seenKey) return;
    await this.door(Prisma.sql`SELECT pmo_connector_seen(${seenKey}::text) AS j`).catch(() => undefined);
  }

  private async setting(kind: ExtKind, verify = false): Promise<{ enabled: boolean; config: Json; secret: string | null }> {
    const q = (tx: Prisma.TransactionClient) =>
      tx.$queryRaw<{ r: Json }[]>(Prisma.sql`SELECT ext_setting_for(${kind}::text) AS r`);
    let rows: { r: Json }[];
    try {
      rows = verify
        ? await this.db.client.$transaction(async (tx) => {
            await applyContext(tx, jobContext('ext_verify'));
            return q(tx);
          })
        : await q(this.db.tx);
    } catch (e) {
      if (e instanceof ProblemException) throw e;
      const p = mapDbError(e);
      if (!p) throw e;
      throw p;
    }
    const r = rows[0]?.r ?? {};
    const secret = this.decryptStoredSecret(kind, r);
    return { enabled: r.enabled === true, config: (r.config as Json) ?? {}, secret };
  }

  private decryptStoredSecret(kind: ExtKind, r: Json): string | null {
    if (typeof r.secret_enc !== 'string' || !r.secret_enc) return null;
    try {
      return makeVault(this.config.fileEnc, this.encKey()).decrypt(kind, r.secret_enc); // 9991 vault; legacy v1 readable
    } catch {
      throw new ProblemException(500, 'internal_error', { detail: 'The stored integration secret cannot be read.' });
    }
  }

  /** Framework access for sibling connectors (Microsoft 365 files, migration 99966): the stored
   *  setting with its decrypted secret, and the audited database door. Same checks as internal use. */
  integrationSetting(kind: ExtKind): Promise<{ enabled: boolean; config: Json; secret: string | null }> {
    return this.setting(kind);
  }

  integrationDoor(sql: Prisma.Sql): Promise<Json> {
    return this.door(sql);
  }

  /** Scheduled-job access (migration 99966): the signed m365_files job reads the setting
   *  through its own database door; no person and no request transaction are involved. */
  async integrationSettingForJob(kind: ExtKind, job: string): Promise<{ enabled: boolean; config: Json; secret: string | null }> {
    const r = await this.doorJob(Prisma.sql`SELECT m365_job_setting(${kind}::text) AS r`, job);
    const secret = this.decryptStoredSecret(kind, r);
    return { enabled: r.enabled === true, config: (r.config as Json) ?? {}, secret };
  }

  integrationDoorJob(sql: Prisma.Sql, job: string): Promise<Json> {
    return this.doorJob(sql, job);
  }

  // ---- Settings (System Admin) ----
  async listSettings(): Promise<Json> {
    return this.door(Prisma.sql`SELECT ext_settings_json() AS r`);
  }

  /** Any trust service entered in Settings (explicit switch or entered data). */
  private trustConfigured(config: Json): boolean {
    return config.trust_pades_enabled === true || config.trust_cades_enabled === true
      || ['trust_ca_pem', 'trust_intermediate_pem', 'trust_tsa_url', 'trust_ocsp_url', 'trust_crl_url']
        .some((k) => typeof config[k] === 'string' && (config[k] as string).trim().length > 0)
      || ['trust_require_chain', 'trust_require_timestamp', 'trust_require_ocsp', 'trust_require_crl']
        .some((k) => config[k] === true);
  }

  /**
   * Trust activation gate: a PEM bundle that cannot be read is refused on every
   * save (never silently skipped), and enabling with a require_* switch needs
   * the data that switch enforces, so activation cannot pass and fail later.
   */
  private validateTrustConfig(config: Json, enabled: boolean): void {
    const need = (path: string, message: string) =>
      problems.validation([{ path, code: 'invalid', message }]);
    for (const field of ['trust_ca_pem', 'trust_intermediate_pem'] as const) {
      const pem = config[field];
      if (typeof pem === 'string' && pem.trim().length > 0) {
        const checked = parsePemCertificatesChecked(pem);
        if (checked.invalidBlocks > 0 || checked.strayText || checked.certificates.length === 0) {
          throw need(`/config/${field}`,
            'This certificate bundle cannot be read. Paste complete PEM certificate blocks only.');
        }
      }
    }
    if (!enabled) return;
    const has = (k: string) => typeof config[k] === 'string' && (config[k] as string).trim().length > 0;
    if (config.trust_require_chain === true && !has('trust_ca_pem')) {
      throw need('/config/trust_ca_pem', 'A CA certificate bundle is required when chain verification is required.');
    }
    if (config.trust_require_timestamp === true && !has('trust_tsa_url')) {
      throw need('/config/trust_tsa_url', 'A TSA URL is required when a timestamp is required.');
    }
    if (config.trust_require_ocsp === true && !has('trust_ocsp_url')) {
      throw need('/config/trust_ocsp_url', 'An OCSP responder URL is required when OCSP is required.');
    }
    if (config.trust_require_crl === true && !has('trust_crl_url')) {
      throw need('/config/trust_crl_url', 'A CRL URL is required when CRL checking is required.');
    }
    if ((config.trust_require_ocsp === true || config.trust_require_crl === true) && !has('trust_ca_pem')) {
      throw need('/config/trust_ca_pem', 'A CA certificate bundle is required for OCSP/CRL revocation checking.');
    }
    if (config.trust_require_timestamp === true && !has('trust_ca_pem')) {
      throw need('/config/trust_ca_pem',
        'A CA certificate bundle is required when a timestamp is required, so the TSA signer chains to an entered anchor.');
    }
    if (config.trust_require_timestamp === true
        && config.trust_pades_enabled === false && config.trust_cades_enabled === false) {
      throw need('/config/trust_pades_enabled',
        'A required timestamp is enforced on the landed signature, so PAdES or CAdES verification must stay on.');
    }
  }

  /**
   * Merge a partial credential rotation over the stored sealed envelope: only the known keys
   * are accepted, an empty string removes that one credential, and the merged envelope is what
   * gets sealed again, so rotating one part never silently drops the others. A non-envelope
   * secret or an unknown key is a 422 naming the field; clear_secret wipes the whole envelope.
   */
  private async mergedEnvelopeSecret(kind: ExtKind, keys: string[], incoming: string): Promise<string> {
    let parsed: unknown;
    try { parsed = JSON.parse(incoming); } catch { parsed = null; }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw problems.validation([{ path: '/secret', code: 'invalid', message: `Enter each ${kind} credential in its own field.` }]);
    }
    const bad = Object.entries(parsed as Json).filter(([k, v]) => !keys.includes(k) || typeof v !== 'string' || v.length > 2000);
    if (bad.length) {
      throw problems.validation(bad.map(([k]) => ({ path: `/secret/${k}`, code: 'invalid', message: `Unknown or invalid ${kind} credential: ${k}.` })));
    }
    const cur = await this.setting(kind);
    let merged: Json = {};
    if (cur.secret) {
      try { merged = { ...this.secretEnvelope(cur.secret) }; } catch { merged = {}; }
    }
    for (const k of keys) {
      const v = (parsed as Json)[k];
      if (typeof v !== 'string') continue;
      if (v.trim()) merged[k] = v.trim(); else delete merged[k];
    }
    if (kind === 'slack' && typeof merged.webhook_url === 'string'
      && !/^https:\/\/[^/\s]+/.test(merged.webhook_url)) {
      throw problems.validation([{ path: '/secret/webhook_url', code: 'invalid', message: 'The Slack incoming-webhook URL must be an https URL.' }]);
    }
    if (!Object.keys(merged).length) {
      throw problems.validation([{ path: '/secret', code: 'invalid', message: `No ${kind} credential remains; use clear secret to delete the stored secret.` }]);
    }
    return JSON.stringify(merged);
  }

  async saveSetting(rawKind: string, raw: unknown): Promise<Json> {
    const kind = this.kind(rawKind);
    const b = parse(settingBody, raw);
    // Envelope kinds: a partial rotation merges over the sealed envelope, and activation is
    // checked against the effective envelope (new, merged or stored), never the payload alone.
    const envelopeKeys = ENVELOPE_SECRET_KEYS[kind];
    let secretText = b.secret;
    let effectiveEnv: Json = {};
    if (envelopeKeys) {
      if (b.clear_secret) {
        effectiveEnv = {};
      } else if (b.secret) {
        secretText = await this.mergedEnvelopeSecret(kind, envelopeKeys, b.secret);
        effectiveEnv = JSON.parse(secretText) as Json;
      } else {
        const cur = await this.setting(kind);
        effectiveEnv = cur.secret ? this.secretEnvelope(cur.secret) : {};
      }
    }
    if (kind === 'esign') this.validateTrustConfig(b.config as Json, b.enabled);
    // E-sign may be enabled trust-only (PAdES/CAdES/chain/TSA/OCSP/CRL entered in
    // Settings, no provider): sending still needs a provider base URL + secret.
    if (b.enabled && ((kind === 'erp' || kind === 'jira') && !b.config.base_url
        || kind === 'esign' && !b.config.base_url && !this.trustConfigured(b.config as Json))) {
      throw problems.validation([{ path: '/config/base_url', code: 'invalid', message: 'A base URL is required to enable this integration.' }]);
    }
    if (b.enabled && kind === 'jira' && !b.config.project_key) {
      throw problems.validation([{ path: '/config/project_key', code: 'invalid', message: 'A project key is required to enable this integration.' }]);
    }
    if (b.enabled && (kind === 'sharepoint' || kind === 'onedrive')) {
      // Activation only: every value the Graph connector needs is entered here by the admin.
      const missing: { path: string; code: string; message: string }[] = [];
      if (!b.config.tenant_id) missing.push({ path: '/config/tenant_id', code: 'invalid', message: 'A tenant ID is required to enable this integration.' });
      if (!b.config.client_id) missing.push({ path: '/config/client_id', code: 'invalid', message: 'A client ID is required to enable this integration.' });
      if (kind === 'sharepoint' && !b.config.drive_id && !(b.config.site_hostname && b.config.site_path)) {
        missing.push({ path: '/config/site_hostname', code: 'invalid', message: 'A site hostname and site path (or a drive ID) are required to enable SharePoint.' });
      }
      if (kind === 'onedrive' && !b.config.drive_id && !b.config.user_principal_name
        && b.config.auth_mode !== 'delegated_refresh') {
        missing.push({ path: '/config/user_principal_name', code: 'invalid', message: 'A drive owner (or a drive ID) is required to enable OneDrive.' });
      }
      if (missing.length > 0) throw problems.validation(missing);
    }
    if (b.enabled && kind === 'teams' && b.config.graph_enabled && b.config.client_id && !/^[0-9a-fA-F-]{36}$/.test(b.config.client_id)) {
      throw problems.validation([{ path: '/config/client_id', code: 'invalid', message: 'A Teams Graph client_id must be a GUID.' }]);
    }
    if (b.enabled && kind === 'slack' && !b.config.channel) {
      throw problems.validation([{ path: '/config/channel', code: 'invalid', message: 'A channel is required to enable this integration.' }]);
    }
    if (b.enabled && kind === 'slack' && !effectiveEnv.webhook_url && !effectiveEnv.bot_token) {
      throw problems.validation([{ path: '/secret/webhook_url', code: 'invalid', message: 'A Slack incoming-webhook URL or bot token is required to enable this integration.' }]);
    }
    if (b.enabled && kind === 'zoom' && !b.config.client_id) {
      throw problems.validation([{ path: '/config/client_id', code: 'invalid', message: 'A Zoom client_id is required to enable this integration.' }]);
    }
    if (b.enabled && kind === 'zoom' && (b.config.auth_mode ?? 'server_to_server') === 'server_to_server' && !b.config.account_id) {
      throw problems.validation([{ path: '/config/account_id', code: 'invalid', message: 'A Zoom account_id is required for server-to-server OAuth.' }]);
    }
    if (b.enabled && kind === 'zoom' && !effectiveEnv.client_secret) {
      throw problems.validation([{ path: '/secret/client_secret', code: 'invalid', message: 'A Zoom client_secret is required to enable this integration.' }]);
    }
    if (b.enabled && kind === 'teams' && !b.config.channel) {
      throw problems.validation([{ path: '/config/channel', code: 'invalid', message: 'A channel is required to enable this integration.' }]);
    }
    if (b.enabled && kind === 'esign' && b.config.base_url) {
      // Provider-specific auth (migration 12314): an OAuth mode needs the fields that mode needs, and
      // the JWT mode is DocuSign-only (Dropbox Sign has no JWT grant).
      const provider = b.config.provider ?? 'generic';
      const mode = b.config.esign_auth_mode ?? 'bearer';
      const need = (path: string, message: string) => problems.validation([{ path, code: 'invalid', message }]);
      if (mode === 'oauth_client_credentials' || mode === 'oauth_jwt') {
        if (!b.config.esign_oauth_client_id) throw need('/config/esign_oauth_client_id', 'An OAuth client ID is required for this sign-in mode.');
        if (!b.config.esign_oauth_token_url) throw need('/config/esign_oauth_token_url', 'An OAuth token URL is required for this sign-in mode.');
      }
      if (mode === 'oauth_jwt') {
        if (provider !== 'docusign') throw need('/config/esign_auth_mode', 'The JWT sign-in mode is only available for DocuSign.');
        if (!b.config.esign_oauth_user_id) throw need('/config/esign_oauth_user_id', 'A DocuSign user ID is required for the JWT sign-in mode.');
      }
      if (provider === 'docusign' && mode !== 'bearer' && !b.config.esign_account_id) {
        throw need('/config/esign_account_id', 'An account ID is required for this provider and sign-in mode.');
      }
    }
    if (b.enabled && kind === 'esign' && b.config.base_url && !b.secret) {
      // A provider link without its sealed secret can never send or test green:
      // enabling it would claim activation the admin has not actually entered.
      const stored = b.clear_secret ? null
        : ((await this.listSettings()).items as Json[] | undefined)?.find((i) => i.kind === kind);
      if (!stored || stored.has_secret !== true) {
        throw problems.validation([{ path: '/secret', code: 'invalid',
          message: 'A provider secret is required to enable e-sign with a provider base URL.' }]);
      }
    }
    // Teams {webhook_url, security_token, client_secret} and Google Meet
    // {client_secret, refresh_token} secrets are envelopes in the one sealed slot
    // (framework vault, 9991): a partial rotation from the screen (one password
    // field filled) merges over the stored envelope, so rotating one field never
    // wipes the others. Enabling/activating names every missing field.
    let secretToStore = secretText;
    const envelopeFields = kind === 'teams'
      ? (['webhook_url', 'security_token', 'client_secret'] as const)
      : kind === 'google_meet' ? (['client_secret', 'refresh_token'] as const) : null;
    const activating = kind === 'teams' ? b.config.graph_enabled === true : b.enabled;
    if (envelopeFields && (b.secret || activating)) {
      const existing = await this.setting(kind);
      const existingEnv = existing.secret ? this.secretEnvelope(existing.secret) : {};
      let env: Json = b.clear_secret && !b.secret ? {} : existingEnv;
      if (b.secret) {
        let incoming: Json;
        try {
          incoming = this.secretEnvelope(b.secret);
        } catch {
          throw problems.validation([{ path: '/secret', code: 'invalid', message: `The ${kind === 'teams' ? 'Teams' : 'Google Meet'} secret must be a JSON envelope.` }]);
        }
        // Only the known envelope fields may be carried or written: an unknown or
        // prototype-polluting key in a submitted (or previously stored) envelope is
        // dropped, never stored. A field absent from the submission keeps its stored
        // value (partial rotation); a field submitted empty is cleared.
        env = {};
        for (const k of envelopeFields) {
          const stored = existingEnv[k];
          if (typeof stored === 'string' && stored) env[k] = stored;
          if (k in incoming) {
            const v = incoming[k];
            if (typeof v === 'string' && v) env[k] = v;
            else delete env[k];
          }
        }
        secretToStore = JSON.stringify(env);
      }
      if (kind === 'teams' && b.config.graph_enabled) {
        // Graph activation is data-only: every required field is named, nothing is
        // guessed. The client secret must exist after this save (new, merged, or
        // already stored and not being cleared).
        const missing = teamsGraphMissing(b.config as Json, env);
        if (missing.length) {
          throw problems.validation(missing.map((m) => ({
            path: m === 'client_secret' ? '/secret/client_secret' : `/config/${m}`,
            code: 'invalid', message: `${m} is required to enable Teams Graph.`,
          })));
        }
      }
      if (kind === 'google_meet' && b.enabled) {
        const missing = googleMeetMissing(b.config as Json, env);
        if (missing.length) {
          throw problems.validation(missing.map((m) => ({
            path: m === 'client_secret' || m === 'refresh_token' ? `/secret/${m}` : `/config/${m}`,
            code: 'invalid', message: `${m} is required to enable Google Meet.`,
          })));
        }
      }
    }
    const enc = !b.clear_secret && secretToStore ? makeVault(this.config.fileEnc, this.encKey()).encrypt(kind, secretToStore) : null; // 9991 vault envelope
    const saved = await this.door(Prisma.sql`SELECT ext_setting_save(${kind}::text, ${b.enabled}::boolean,
      ${JSON.stringify(b.config)}::jsonb, ${enc}::text, ${b.clear_secret}::boolean, ${b.reason}::text) AS r`);
    if (kind === 'zoom') {
      // Any Zoom save invalidates the cached access token, so a rotated or deleted credential
      // never keeps working from memory; a full delete also wipes the stored OAuth token and
      // pending states, so re-configuring in oauth mode cannot resurrect the old connection.
      this.zoomTokenCache = null;
      if (b.clear_secret) {
        await this.door(Prisma.sql`SELECT zoom_oauth_clear(${b.reason}::text) AS r`);
      }
    }
    return saved;
  }

  /**
   * Full delete of one integration setting/link (reason, audited): the config
   * and the sealed secret are wiped and the integration is off, read back to
   * prove nothing resurrects. For e-sign every per-scope adapter config/secret
   * is wiped too, so no adapter override can bring the link back. Envelope and
   * test history stay as audit evidence; policies (governance, no link data)
   * are untouched.
   */
  async deleteSetting(rawKind: string, raw: unknown): Promise<Json> {
    const kind = this.kind(rawKind);
    const b = parse(testSendBody, raw);
    await this.door(Prisma.sql`SELECT ext_setting_save(${kind}::text, ${false}::boolean,
      ${JSON.stringify({})}::jsonb, ${null}::text, ${true}::boolean, ${b.reason}::text) AS r`);
    let adaptersCleared = 0;
    if (kind === 'esign') {
      const adapters = await this.listEsignAdapters();
      for (const item of ((adapters.items as Json[]) ?? [])) {
        await this.door(Prisma.sql`SELECT esign_adapter_save(${JSON.stringify({
          scope_kind: item.scope_kind, scope_id: item.scope_id ?? '',
          provider: item.provider, enabled: false, config: {},
        })}::jsonb, ${null}::text, ${true}::boolean, ${b.reason}::text) AS r`);
        adaptersCleared++;
      }
    }
    const list = await this.listSettings();
    const item = ((list.items as Json[]) ?? []).find((i) => i.kind === kind);
    const config = (item?.config as Json) ?? {};
    if (!item || item.enabled !== false || item.has_secret !== false
        || Object.keys(config).length !== 0) {
      throw new ProblemException(500, 'internal_error', {
        detail: 'The integration setting could not be deleted completely.',
      });
    }
    if (kind === 'esign') {
      const adapters = await this.listEsignAdapters();
      const left = ((adapters.items as Json[]) ?? []).filter((a) =>
        a.enabled !== false || a.has_secret !== false
        || Object.keys((a.config as Json) ?? {}).length !== 0);
      if (left.length > 0) {
        throw new ProblemException(500, 'internal_error', {
          detail: 'An e-sign adapter could not be deleted completely.',
        });
      }
    }
    return {
      kind, deleted: true, enabled: false, config: {}, has_secret: false,
      adapters_cleared: adaptersCleared,
    };
  }

  // ---- SCIM (FT-27): bearer token is the configured secret ----
  private async requireScim(authHeader: string | undefined, ip: string | null): Promise<void> {
    const wait = await this.limiter.hit(`scim:ip:${ip ?? 'unknown'}`, PUBLIC_LIMIT);
    if (wait) throw problems.rateLimited(wait);
    const s = await this.setting('scim', true);
    const given = /^Bearer (\S+)$/.exec(authHeader ?? '')?.[1] ?? '';
    const ok = s.enabled && s.secret !== null && given.length === s.secret.length
      && timingSafeEqual(Buffer.from(given), Buffer.from(s.secret));
    if (!ok) throw problems.unauthenticated('SCIM is off or the bearer token does not match.');
  }

  private scimResource(r: Json): Json {
    return {
      schemas: ['urn:ietf:params:scim:schemas:core:2.0:User'],
      id: r.id, externalId: r.external_id, userName: r.user_name, displayName: r.display_name,
      active: r.active, emails: [{ value: r.email, primary: true }],
      meta: { resourceType: 'User', created: r.created_at, lastModified: r.updated_at },
    };
  }

  async scimUpsert(auth: string | undefined, ip: string | null, raw: unknown): Promise<Json> {
    await this.requireScim(auth, ip);
    const b = parse(scimBody, raw);
    const email = (b.emails?.find((e) => e.primary)?.value ?? b.emails?.[0]?.value ?? b.userName).trim().toLowerCase();
    const payload = {
      external_id: b.externalId ?? b.userName, user_name: b.userName, email,
      display_name: b.displayName ?? '', active: b.active, attrs: {},
    };
    const r = await this.doorJob(Prisma.sql`SELECT scim_upsert(${JSON.stringify(payload)}::jsonb) AS r`, 'scim_inbound');
    return this.scimResource(r);
  }

  async scimGet(auth: string | undefined, ip: string | null, id: string): Promise<Json> {
    await this.requireScim(auth, ip);
    return this.scimResource(await this.doorJob(Prisma.sql`SELECT scim_get(${id}::text) AS r`, 'scim_inbound'));
  }

  async scimList(auth: string | undefined, ip: string | null, filter: string | undefined): Promise<Json> {
    await this.requireScim(auth, ip);
    const email = /userName eq "([^"]+)"/.exec(filter ?? '')?.[1] ?? null;
    const r = await this.doorJob(Prisma.sql`SELECT scim_list(${email}::text) AS r`, 'scim_inbound');
    const items = ((r.items as Json[]) ?? []).map((i) => this.scimResource(i));
    return {
      schemas: ['urn:ietf:params:scim:api:messages:2.0:ListResponse'],
      totalResults: items.length, startIndex: 1, itemsPerPage: items.length, Resources: items,
    };
  }

  /** SCIM PATCH (the deprovision/reactivate form Entra ID sends): replace/add of active, displayName, userName, emails. */
  async scimPatch(auth: string | undefined, ip: string | null, id: string, raw: unknown): Promise<Json> {
    await this.requireScim(auth, ip);
    const b = parse(scimPatchBody, raw);
    const cur = await this.doorJob(Prisma.sql`SELECT scim_get(${id}::text) AS r`, 'scim_inbound');
    const next: Json = {
      external_id: cur.external_id, user_name: cur.user_name, email: cur.email,
      display_name: cur.display_name, active: cur.active, attrs: {},
    };
    const apply = (path: string, value: unknown): void => {
      const p = path.toLowerCase();
      if (p === 'active') next.active = value === true || value === 'true';
      else if (p === 'displayname' && typeof value === 'string') next.display_name = value;
      else if (p === 'username' && typeof value === 'string' && value.trim()) next.user_name = value.trim();
      else if (p.startsWith('emails') && Array.isArray(value)) {
        const first = value.find((e) => e && typeof e === 'object' && typeof (e as Json).value === 'string') as Json | undefined;
        if (first) next.email = String(first.value).trim().toLowerCase();
      }
    };
    for (const operation of b.Operations) {
      if (!['replace', 'add'].includes(operation.op.toLowerCase())) continue;
      if (operation.path) apply(operation.path, operation.value);
      else if (operation.value && typeof operation.value === 'object') {
        for (const [k, v] of Object.entries(operation.value as Json)) apply(k, v);
      }
    }
    const r = await this.doorJob(Prisma.sql`SELECT scim_upsert(${JSON.stringify(next)}::jsonb) AS r`, 'scim_inbound');
    return this.scimResource(r);
  }

  async scimDeactivate(auth: string | undefined, ip: string | null, id: string): Promise<Json> {
    await this.requireScim(auth, ip);
    return this.scimResource(await this.doorJob(Prisma.sql`SELECT scim_deactivate(${id}::text) AS r`, 'scim_inbound'));
  }

  async scimGroups(auth: string | undefined, ip: string | null): Promise<Json> {
    await this.requireScim(auth, ip);
    const r = await this.doorJob(Prisma.sql`SELECT scim_groups_json() AS r`, 'scim_inbound');
    const items = ((r.items as Json[]) ?? []).map((g) => ({
      schemas: ['urn:ietf:params:scim:schemas:core:2.0:Group'],
      id: g.id, displayName: g.display_name,
      members: ((g.members as string[]) ?? []).map((m) => ({ value: m })),
    }));
    return {
      schemas: ['urn:ietf:params:scim:api:messages:2.0:ListResponse'],
      totalResults: items.length, startIndex: 1, itemsPerPage: items.length, Resources: items,
    };
  }

  // ---- E-signature (FT-39) ----
  async createEnvelope(raw: unknown): Promise<Json> {
    const b = parse(envelopeBody, raw);
    const s = await this.setting('esign');
    const payload = { ...b, provider: (s.config.provider as string) ?? 'generic' };
    const env = await this.door(Prisma.sql`SELECT esign_create(${JSON.stringify(payload)}::jsonb, ${b.reason}::text) AS r`);
    // Full automation: policy auto_send raises and sends in one step; no manual send click.
    const snapshot = (env.policy_snapshot as Json) ?? {};
    if (snapshot.auto_send === true && typeof env.id === 'string' && env.status === 'draft') {
      return this.sendEnvelope(env.id);
    }
    return env;
  }

  async listEnvelopes(): Promise<Json> {
    return this.door(Prisma.sql`SELECT esign_list() AS r`);
  }

  async getEnvelope(id: string): Promise<Json> {
    parse(z.string().uuid(), id);
    return this.door(Prisma.sql`SELECT esign_get(${id}::uuid) AS r`);
  }

  /**
   * The e-sign secret is the provider API key / bearer token as plain text, or a JSON envelope
   * {"api_key": "...", "oauth_client_secret": "..."} when an OAuth mode needs a client secret as well
   * (the RSA private key for the JWT grant). Same envelope idea as Team chat (migration 9619).
   * The envelope is never returned or logged.
   */
  private esignSecrets(raw: string | null): { apiKey: string | null; oauthClientSecret: string | null; webhookSecret: string | null; tsaUsername: string | null; tsaPassword: string | null; ocspUsername: string | null; ocspPassword: string | null } {
    if (!raw) return { apiKey: null, oauthClientSecret: null, webhookSecret: null, tsaUsername: null, tsaPassword: null, ocspUsername: null, ocspPassword: null };
    try {
      const parsed: unknown = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const env = parsed as Json;
        return {
          apiKey: typeof env.api_key === 'string' ? env.api_key : null,
          oauthClientSecret: typeof env.oauth_client_secret === 'string' ? env.oauth_client_secret : null,
          webhookSecret: typeof env.webhook_secret === 'string' && env.webhook_secret ? env.webhook_secret : null,
          tsaUsername: typeof env.tsa_username === 'string' ? env.tsa_username : null,
          tsaPassword: typeof env.tsa_password === 'string' ? env.tsa_password : null,
          ocspUsername: typeof env.ocsp_username === 'string' ? env.ocsp_username : null,
          ocspPassword: typeof env.ocsp_password === 'string' ? env.ocsp_password : null,
        };
      }
    } catch { /* Not JSON: the whole secret is the API key. */ }
    return { apiKey: raw, oauthClientSecret: null, webhookSecret: null, tsaUsername: null, tsaPassword: null, ocspUsername: null, ocspPassword: null };
  }

  /**
   * Provider-specific auth for e-sign (migration 12314). Bearer mode keeps the current behaviour for
   * generic providers (Authorization: Bearer); Dropbox Sign takes HTTP Basic with the API key as the
   * username; DocuSign takes the bearer access token. The OAuth modes exchange the configured
   * credentials for an access token first (client-credentials grant, or the DocuSign JWT grant: an
   * RS256 JWT, iss = client id, sub = configured user id, aud = token-URL origin) and then use it as
   * a bearer token. Returns the header value, or an error string the caller records without ever
   * exposing the secret or the token.
   */
  private async resolveEsignAuth(config: Json, secrets: { apiKey: string | null; oauthClientSecret: string | null }):
      Promise<{ header: string | null; error: string | null }> {
    const provider = (config.provider as string) ?? 'generic';
    const mode = (config.esign_auth_mode as string) ?? 'bearer';
    if (mode === 'bearer') {
      if (!secrets.apiKey) return { header: null, error: 'integration is not fully configured' };
      if (provider === 'dropbox_sign') {
        return { header: `Basic ${Buffer.from(`${secrets.apiKey}:`, 'utf8').toString('base64')}`, error: null };
      }
      return { header: `Bearer ${secrets.apiKey}`, error: null };
    }
    const clientId = config.esign_oauth_client_id as string | undefined;
    const tokenUrl = config.esign_oauth_token_url as string | undefined;
    const clientSecret = secrets.oauthClientSecret ?? secrets.apiKey;
    if (!clientId || !tokenUrl || !clientSecret) return { header: null, error: 'integration is not fully configured' };
    let params: URLSearchParams;
    if (mode === 'oauth_jwt') {
      // DocuSign JWT grant: the assertion is signed before any network call, so a bad key is reported
      // even when the token URL itself is unreachable.
      const userId = config.esign_oauth_user_id as string | undefined;
      if (!userId) return { header: null, error: 'integration is not fully configured' };
      let aud: string;
      try {
        aud = new URL(tokenUrl).origin;
      } catch {
        return { header: null, error: 'provider token URL cannot be read' };
      }
      const now = Math.floor(Date.now() / 1000);
      const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' }), 'utf8').toString('base64url');
      const payload = Buffer.from(JSON.stringify({
        iss: clientId, sub: userId, aud, iat: now, exp: now + 3600,
        scope: (config.esign_oauth_scope as string) ?? 'signature impersonation',
      }), 'utf8').toString('base64url');
      const signingInput = `${header}.${payload}`;
      let signature: string;
      try {
        // RS256 JWT assertion signing (not password hashing): sign with the provider private key.
        signature = cryptoSign('sha256', Buffer.from(signingInput, 'utf8'), createPrivateKey(clientSecret)).toString('base64url');
      } catch {
        return { header: null, error: 'provider signing key cannot be read' };
      }
      params = new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion: `${signingInput}.${signature}`,
      });
    } else {
      params = new URLSearchParams({
        grant_type: 'client_credentials', client_id: clientId, client_secret: clientSecret,
        ...(typeof config.esign_oauth_scope === 'string' ? { scope: config.esign_oauth_scope } : {}),
      });
    }
    const bad = await checkWebhookUrl(tokenUrl);
    if (bad) return { header: null, error: `provider URL refused: ${bad}` };
    try {
      const res = await this.pinnedFetch(tokenUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: params.toString(),
        signal: AbortSignal.timeout(10_000),
        redirect: 'error',
      });
      const body = (await res.json().catch(() => ({}))) as Json;
      if (!res.ok) return { header: null, error: `provider answered ${res.status}` };
      const token = body.access_token;
      if (typeof token !== 'string' || !token) return { header: null, error: 'provider returned no access token' };
      return { header: `Bearer ${token}`, error: null };
    } catch {
      return { header: null, error: 'provider request failed' };
    }
  }

  /**
   * The config + secret an envelope must use (migration 12314): its scope adapter when one was
   * resolved at creation (adapter config over the global setting, adapter secret when stored),
   * otherwise the global esign setting. `job` reads through the signed job door for callbacks.
   */
  private async esignAdapterConfig(envelopeId: string, job?: string):
      Promise<{ config: Json; secret: string | null; adapterEnabled: boolean | null }> {
    const s = await this.setting('esign', job !== undefined);
    const q = Prisma.sql`SELECT esign_adapter_for(${envelopeId}::uuid) AS r`;
    const a = job ? await this.doorJob(q, job) : await this.door(q);
    let secret = s.secret;
    if (typeof a.secret_enc === 'string' && a.secret_enc) {
      try {
        secret = decryptSecret(this.encKey(), 'ext:esign:adapter', a.secret_enc).toString('utf8');
      } catch {
        throw new ProblemException(500, 'internal_error', { detail: 'The stored adapter secret cannot be read.' });
      }
    }
    return {
      config: { ...s.config, ...((a.config as Json) ?? {}) },
      secret,
      adapterEnabled: typeof a.adapter_enabled === 'boolean' ? a.adapter_enabled : null,
    };
  }

  private esignPath(template: string, externalId: string): string {
    return template.replace('{external_id}', encodeURIComponent(externalId));
  }

  /** One authenticated provider call for void/reminder/download; returns an error class, never a secret. */
  private async esignProviderCall(config: Json, secret: string | null, method: string,
      path: string, body?: Json): Promise<{ ok: boolean; error: string | null; bytes?: Buffer; contentType?: string }> {
    if (typeof config.base_url !== 'string') return { ok: false, error: 'integration is not fully configured' };
    const url = `${config.base_url.replace(/\/$/, '')}${path}`;
    const bad = await checkWebhookUrl(url);
    if (bad) return { ok: false, error: `provider URL refused: ${bad}` };
    const auth = await this.resolveEsignAuth(config, this.esignSecrets(secret));
    if (auth.error || !auth.header) return { ok: false, error: auth.error ?? 'integration is not fully configured' };
    try {
      const res = await this.pinnedFetch(url, {
        method,
        headers: { Authorization: auth.header, ...(body ? { 'Content-Type': 'application/json' } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {}),
        signal: AbortSignal.timeout(15_000),
        redirect: 'error',
      });
      if (!res.ok) return { ok: false, error: `provider answered ${res.status}` };
      if (method === 'GET') {
        const bytes = Buffer.from(await res.arrayBuffer());
        if (bytes.length === 0 || bytes.length > 25 * 1024 * 1024) {
          return { ok: false, error: 'signed document size is not acceptable' };
        }
        return { ok: true, error: null, bytes, contentType: res.headers.get('content-type') ?? 'application/pdf' };
      }
      return { ok: true, error: null };
    } catch {
      return { ok: false, error: 'provider request failed' };
    }
  }

  /** Sends a draft envelope through the configured provider; a provider failure keeps it a draft with the error. */
  async sendEnvelope(id: string): Promise<Json> {
    parse(z.string().uuid(), id);
    const env = await this.getEnvelope(id);
    if (env.status !== 'draft' || (typeof env.external_id === 'string' && env.external_id)) {
      throw new ProblemException(409, 'conflict', {
        detail: 'This envelope was already sent to the provider; a second send is refused.',
      });
    }
    const s = await this.setting('esign');
    const adapter = await this.esignAdapterConfig(id);
    if (!s.enabled || adapter.adapterEnabled === false || !adapter.secret
        || typeof adapter.config.base_url !== 'string') {
      throw new ProblemException(403, 'action_forbidden', { detail: 'E-signature is off for this scope. A System Admin enables it in Settings first.' });
    }
    const { externalId, error } = await this.esignPush(id, env, adapter);
    return this.door(Prisma.sql`SELECT esign_mark_sent(${id}::uuid, ${externalId}::text, ${error}::text) AS r`);
  }


  /**
   * The one provider push behind both sends (signed-in person and sweep job): same URL
   * refusal, same provider auth, same envelope payload, same error classes. The caller
   * records the outcome through its own door (person or signed job).
   */
  private async esignPush(id: string, env: Json,
      adapter: { config: Json; secret: string | null }): Promise<{ externalId: string | null; error: string | null }> {
    const url = `${(adapter.config.base_url as string).replace(/\/$/, '')}${(adapter.config.push_path as string) ?? '/envelopes'}`;
    const bad = await checkWebhookUrl(url);
    if (bad) return { externalId: null, error: `provider URL refused: ${bad}` };
    const auth = await this.resolveEsignAuth(adapter.config, this.esignSecrets(adapter.secret));
    if (auth.error || !auth.header) {
      return { externalId: null, error: auth.error ?? 'integration is not fully configured' };
    }
    try {
      const res = await this.pinnedFetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: auth.header, 'Idempotency-Key': id },
        body: JSON.stringify({
          envelope_id: id, idempotency_key: id,
          provider: env.provider ?? (adapter.config.provider as string) ?? 'generic',
          account_id: (adapter.config.esign_account_id as string) ?? null,
          subject: env.subject, document_ref: env.document_ref, signers: env.signers,
          routing_mode: env.routing_mode, quorum: env.quorum,
          requirement: env.requirement, assurance_level: env.assurance_level,
          approval_level: env.approval_level, document_sha256: env.document_sha256,
          record_register: env.record_register, record_id: env.record_id,
          steering_decision_id: env.steering_decision_id ?? null,
          steering_submission_id: env.steering_submission_id ?? null,
          steering_decision_sha256: env.steering_decision_sha256 ?? null,
          steering_evidence_pack_sha256: env.steering_evidence_pack_sha256 ?? null,
        }),
        signal: AbortSignal.timeout(10_000),
        redirect: 'error',
      });
      const body = (await res.json().catch(() => ({}))) as Json;
      if (!res.ok) return { externalId: null, error: `provider answered ${res.status}` };
      const externalId = typeof body.id === 'string' ? body.id
        : typeof body.envelope_id === 'string' ? body.envelope_id : null;
      return { externalId, error: externalId ? null : 'provider returned no envelope id' };
    } catch {
      return { externalId: null, error: 'provider request failed' };
    }
  }

  /** The endpoint test-send validates against: the admin-configured URL, or the provider default. */
  private esignValidationUrl(config: Json): string | null {
    if (typeof config.esign_userinfo_url === 'string' && config.esign_userinfo_url) return config.esign_userinfo_url;
    const provider = (config.provider as string) ?? 'generic';
    if (provider === 'dropbox_sign') return 'https://api.hellosign.com/v3/account';
    if (provider === 'docusign') {
      const tokenUrl = config.esign_oauth_token_url as string | undefined;
      if (typeof tokenUrl === 'string' && tokenUrl) {
        try {
          return `${new URL(tokenUrl).origin}/oauth/userinfo`;
        } catch {
          return null;
        }
      }
      return null;
    }
    return null;
  }

  private hostOf(url: string): string {
    try {
      return new URL(url).host;
    } catch {
      return '';
    }
  }

  /** The provider account id when the provider answer carries one (evidence next to the configured id). */
  private providerAccountId(provider: string, body: Json): string | null {
    if (provider === 'docusign') {
      const accounts = body.accounts;
      if (Array.isArray(accounts) && accounts[0] && typeof accounts[0] === 'object') {
        const id = (accounts[0] as Json).account_id;
        return typeof id === 'string' ? id : null;
      }
      return null;
    }
    if (provider === 'dropbox_sign') {
      const account = body.account;
      if (account && typeof account === 'object') {
        const id = (account as Json).account_id;
        return typeof id === 'string' ? id : null;
      }
      return null;
    }
    return null;
  }

  /**
   * Test-send (migration 12314): validates the configured provider credentials WITHOUT sending an
   * envelope. It resolves the provider auth exactly as sendEnvelope does, then calls the provider's
   * account/userinfo endpoint with a GET and records the run in esign_test_runs (provider, sign-in
   * mode, account id, endpoint host, result). No envelope is created, no document is sent, and no
   * secret or token is ever returned or logged.
   */

  /**
   * Trust activation test (quota 3): every configured trust service is probed
   * server-side with the entered data and the sealed credentials — CA bundle
   * parses and is in date, the RFC 3161 TSA timestamps a probe hash and the
   * token imprint binds, OCSP answers for the CA certificate, the CRL fetches
   * and its signature verifies against the CA. A required service that fails
   * fails the whole test (fail closed); an unconfigured optional service is
   * reported as off, never silently assumed.
   */
  private async trustActivationTest(config: Json, secret: string | null): Promise<{ ok: boolean; checks: Json[] }> {
    const checks: Json[] = [];
    const secrets = this.esignSecrets(secret);
    const caChecked = typeof config.trust_ca_pem === 'string' && config.trust_ca_pem.trim()
      ? parsePemCertificatesChecked(config.trust_ca_pem) : null;
    const intChecked = typeof config.trust_intermediate_pem === 'string' && config.trust_intermediate_pem.trim()
      ? parsePemCertificatesChecked(config.trust_intermediate_pem) : null;
    const roots = caChecked?.certificates ?? [];
    const intermediates = intChecked?.certificates ?? [];
    const pemBroken = [caChecked, intChecked].some((c) =>
      c !== null && (c.invalidBlocks > 0 || c.strayText || c.certificates.length === 0));
    const requireChain = config.trust_require_chain === true;
    if (pemBroken) {
      checks.push({ service: 'certificates', ok: false, detail: 'a configured certificate bundle cannot be read; paste complete PEM certificate blocks only' });
    } else if (roots.length > 0) {
      const expired = [...roots, ...intermediates].filter((c) => new Date(c.validTo) <= new Date());
      checks.push({ service: 'certificates', ok: expired.length === 0, detail: expired.length ? 'a configured CA certificate is expired' : `${roots.length} anchor(s), ${intermediates.length} intermediate(s) parsed`, anchors: roots.map((c) => c.subject) });
    } else if (requireChain) checks.push({ service: 'certificates', ok: false, detail: 'chain verification is required but no CA bundle is entered' });
    else checks.push({ service: 'certificates', ok: true, detail: 'off (no CA bundle entered)' });
    // Real cryptographic self-test (positive + tampered-negative), never a fixed ok.
    const selfTest = runTrustEngineSelfTest();
    checks.push(config.trust_pades_enabled === false
      ? { service: 'pades', ok: true, detail: 'off in settings' }
      : { service: 'pades', ok: selfTest.pades.ok, detail: selfTest.pades.detail });
    checks.push(config.trust_cades_enabled === false
      ? { service: 'cades', ok: true, detail: 'off in settings' }
      : { service: 'cades', ok: selfTest.cades.ok, detail: selfTest.cades.detail });
    const basic = (u: string | null, pw: string | null): Record<string, string> => (u && pw ? { Authorization: `Basic ${Buffer.from(`${u}:${pw}`, 'utf8').toString('base64')}` } : {});
    if (typeof config.trust_tsa_url === 'string') {
      const probe = createHash('sha256').update(`trust-tsa-test:${new Date().toISOString()}`).digest();
      const bad = await checkWebhookUrl(config.trust_tsa_url);
      if (bad) checks.push({ service: 'rfc3161_tsa', ok: false, detail: `TSA URL refused: ${bad}` });
      else {
        try {
          const res = await this.pinnedFetch(config.trust_tsa_url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/timestamp-query', ...basic(secrets.tsaUsername, secrets.tsaPassword) },
            body: buildTimestampRequest(probe, BigInt(Date.now()), typeof config.trust_tsa_policy_oid === 'string' ? config.trust_tsa_policy_oid : undefined),
            signal: AbortSignal.timeout(15_000), redirect: 'error',
          });
          if (!res.ok) checks.push({ service: 'rfc3161_tsa', ok: false, detail: `TSA answered ${res.status}` });
          else {
            const verdict = parseTimestampResponse(Buffer.from(await res.arrayBuffer()), probe, { roots, intermediates });
            checks.push({ service: 'rfc3161_tsa', ok: verdict.verified, detail: verdict.detail, gen_time: verdict.gen_time ?? null, policy: verdict.policy ?? null });
          }
        } catch { checks.push({ service: 'rfc3161_tsa', ok: false, detail: 'TSA request failed' }); }
      }
    } else if (config.trust_require_timestamp === true) checks.push({ service: 'rfc3161_tsa', ok: false, detail: 'timestamp is required but no TSA URL is entered' });
    else checks.push({ service: 'rfc3161_tsa', ok: true, detail: 'off (no TSA URL entered)' });
    if (typeof config.trust_ocsp_url === 'string') {
      if (roots.length === 0) checks.push({ service: 'ocsp', ok: false, detail: 'OCSP needs the CA bundle to build the request' });
      else {
        const bad = await checkWebhookUrl(config.trust_ocsp_url);
        if (bad) checks.push({ service: 'ocsp', ok: false, detail: `OCSP URL refused: ${bad}` });
        else {
          try {
            const res = await this.pinnedFetch(config.trust_ocsp_url, {
              method: 'POST',
              headers: { 'Content-Type': 'application/ocsp-request', ...basic(secrets.ocspUsername, secrets.ocspPassword) },
              body: buildOcspRequest(roots[0]!, roots[0]!),
              signal: AbortSignal.timeout(15_000), redirect: 'error',
            });
            if (!res.ok) checks.push({ service: 'ocsp', ok: false, detail: `OCSP responder answered ${res.status}` });
            else {
              const verdict = parseOcspResponse(Buffer.from(await res.arrayBuffer()),
                { leaf: roots[0]!, issuer: roots[0]! });
              checks.push({ service: 'ocsp', ok: verdict.ok, detail: verdict.detail });
            }
          } catch { checks.push({ service: 'ocsp', ok: false, detail: 'OCSP request failed' }); }
        }
      }
    } else if (config.trust_require_ocsp === true) checks.push({ service: 'ocsp', ok: false, detail: 'OCSP is required but no responder URL is entered' });
    else checks.push({ service: 'ocsp', ok: true, detail: 'off (no responder URL entered)' });
    if (typeof config.trust_crl_url === 'string') {
      if (roots.length === 0) checks.push({ service: 'crl', ok: false, detail: 'CRL verification needs the CA bundle' });
      else {
        const bad = await checkWebhookUrl(config.trust_crl_url);
        if (bad) checks.push({ service: 'crl', ok: false, detail: `CRL URL refused: ${bad}` });
        else {
          try {
            const res = await this.pinnedFetch(config.trust_crl_url, { method: 'GET', signal: AbortSignal.timeout(15_000), redirect: 'error' });
            if (!res.ok) checks.push({ service: 'crl', ok: false, detail: `CRL endpoint answered ${res.status}` });
            else {
              const verdict = parseCrl(Buffer.from(await res.arrayBuffer()), roots[0]!);
              checks.push({ service: 'crl', ok: verdict.ok, detail: verdict.detail, revoked: verdict.revoked_serials.length, next_update: verdict.next_update ?? null });
            }
          } catch { checks.push({ service: 'crl', ok: false, detail: 'CRL request failed' }); }
        }
      }
    } else if (config.trust_require_crl === true) checks.push({ service: 'crl', ok: false, detail: 'CRL is required but no CRL URL is entered' });
    else checks.push({ service: 'crl', ok: true, detail: 'off (no CRL URL entered)' });
    return { ok: checks.every((c) => c.ok === true), checks };
  }

  /**
   * Connection test before AND after activation: the entered provider and
   * trust data are probed exactly as stored, on or off, and the run is
   * recorded either way. The trust services are tested independently of the
   * provider (a provider failure or a trust-only setup still gets every trust
   * check), and nothing is sent. The setting read is write-gated in the
   * database, so a viewer is refused before any probe runs.
   */
  async testEsign(raw: unknown): Promise<Json> {
    const b = parse(testSendBody, raw);
    const s = await this.setting('esign');
    const provider = (s.config.provider as string) ?? 'generic';
    const mode = (s.config.esign_auth_mode as string) ?? 'bearer';
    const accountId = (s.config.esign_account_id as string) ?? null;
    const trust = await this.trustActivationTest(s.config, s.secret);
    const providerConfigured = typeof s.config.base_url === 'string' && !!s.secret;
    const url = this.esignValidationUrl(s.config);
    const trustHost = ['trust_tsa_url', 'trust_ocsp_url', 'trust_crl_url']
      .map((k) => s.config[k]).find((v) => typeof v === 'string') as string | undefined;
    const host = url ? this.hostOf(url)
      : typeof s.config.base_url === 'string' ? this.hostOf(s.config.base_url)
      : trustHost ? this.hostOf(trustHost) : 'local-trust';
    let providerCheck: { ok: boolean | null; detail: string } = {
      ok: null,
      detail: this.trustConfigured(s.config)
        ? 'provider not configured; trust services tested on their own'
        : 'provider not configured',
    };
    let providerAccountId: string | null = null;
    if (typeof s.config.base_url === 'string' && !s.secret) {
      providerCheck = { ok: false, detail: 'provider base URL is entered but no secret is stored' };
    } else if (providerConfigured) {
      const auth = await this.resolveEsignAuth(s.config, this.esignSecrets(s.secret));
      if (auth.error || !auth.header) {
        providerCheck = { ok: false, detail: auth.error ?? 'integration is not fully configured' };
      } else if (!url) {
        providerCheck = { ok: false, detail: 'no validation endpoint configured for this provider' };
      } else {
        const bad = await checkWebhookUrl(url);
        if (bad) providerCheck = { ok: false, detail: `provider URL refused: ${bad}` };
        else {
          try {
            const res = await this.pinnedFetch(url, {
              method: 'GET',
              headers: { Authorization: auth.header },
              signal: AbortSignal.timeout(10_000),
              redirect: 'error',
            });
            const body = (await res.json().catch(() => ({}))) as Json;
            if (!res.ok) providerCheck = { ok: false, detail: `provider answered ${res.status}` };
            else {
              providerCheck = { ok: true, detail: 'provider validation endpoint answered' };
              providerAccountId = this.providerAccountId(provider, body);
            }
          } catch {
            providerCheck = { ok: false, detail: 'provider request failed' };
          }
        }
      }
    }
    const ok = trust.ok && providerCheck.ok !== false
      && (providerCheck.ok === true || this.trustConfigured(s.config));
    const error = ok ? null
      : providerCheck.ok === false ? providerCheck.detail
      : !trust.ok ? 'trust activation test failed'
      : 'nothing is configured to test yet';
    const recorded = await this.door(Prisma.sql`SELECT esign_test_record(${JSON.stringify({
      provider, auth_mode: mode, account_id: providerAccountId ?? accountId,
      endpoint_host: host, ok, error,
    })}::jsonb, ${b.reason}::text) AS r`);
    return { ...recorded, enabled: s.enabled, provider_check: providerCheck, trust_checks: trust.checks };
  }

  async listEsignTests(): Promise<Json> {
    return this.door(Prisma.sql`SELECT esign_tests_json() AS r`);
  }

  /**
   * Provider webhook (migration 12314): HMAC over `<timestamp>.<raw body>` when the provider
   * sends X-Timestamp (tolerance from settings, default 300s), otherwise over the raw body;
   * the secret is the dedicated webhook_secret when configured, else the provider secret.
   * Forged or stale calls are 401 and never reach the database. The idempotency key is the
   * provider delivery id when sent, else the hash of the signed bytes; the database records
   * one event per key, returns duplicates unchanged, and rejects late/out-of-order calls.
   * A completed envelope with landing pending downloads the signed copy through the adapter
   * and lands it exactly once as a slot version. Disabling the provider blocks new work only:
   * a signed callback for an existing envelope is still verified and processed.
   */
  async esignCallback(rawBody: Buffer | undefined, signature: string | undefined,
      timestamp: string | undefined, delivery: string | undefined, body: Json,
      ip: string | null): Promise<Json> {
    const wait = await this.limiter.hit(`ext-webhook:esign:ip:${ip ?? 'unknown'}`, PUBLIC_LIMIT);
    if (wait) throw problems.rateLimited(wait);
    const s = await this.setting('esign', true);
    if (!s.secret) throw problems.unauthenticated('This integration is off.');
    const secrets = this.esignSecrets(s.secret);
    const webhookSecret = secrets.webhookSecret ?? secrets.apiKey ?? s.secret;
    const raw = rawBody ?? Buffer.alloc(0);
    let signed: Buffer = raw;
    if (timestamp !== undefined && timestamp !== '') {
      const ts = Number(timestamp);
      const tolerance = typeof s.config.esign_webhook_tolerance_seconds === 'number'
        ? s.config.esign_webhook_tolerance_seconds : 300;
      if (!Number.isFinite(ts) || Math.abs(Date.now() / 1000 - ts) > tolerance) {
        throw problems.unauthenticated('The webhook timestamp is stale.');
      }
      signed = Buffer.concat([Buffer.from(`${timestamp}.`, 'utf8'), raw]);
    }
    const given = (signature ?? '').trim().toLowerCase().replace(/^sha256=/, '');
    const expected = createHmac('sha256', webhookSecret).update(signed).digest('hex');
    const ok = /^[0-9a-f]{64}$/.test(given)
      && timingSafeEqual(Buffer.from(given, 'hex'), Buffer.from(expected, 'hex'));
    if (!ok) throw problems.unauthenticated('The webhook signature does not match.');
    const payloadHash = createHash('sha256').update(raw).digest('hex');
    const payload = {
      ...body,
      _provider: typeof body.provider === 'string' ? body.provider
        : (s.config.provider as string) ?? 'generic',
      _idempotency_key: delivery && delivery.trim() ? delivery.trim() : payloadHash,
      _payload_hash: payloadHash,
    };
    const env = await this.doorJob(
      Prisma.sql`SELECT esign_callback(${JSON.stringify(payload)}::jsonb) AS r`, 'esign_callback');
    if (env.status === 'completed' && env.landing_status === 'pending'
        && typeof env.id === 'string' && typeof env.external_id === 'string') {
      const landed = await this.landSignedCopy(env.id, env.external_id);
      return { ...env, ...landed };
    }
    return env;
  }

  /**
   * Trust enforcement on a verified landed signature: every require_* switch
   * the admin set is checked against the signer certificate and the entered
   * endpoints (chain to the CA bundle, RFC 3161 timestamp presence + TSA
   * entered, OCSP good, CRL signature + signer not revoked + CRL in date).
   * Any failure is returned as the landing error and the copy stays pending,
   * so fixing Settings and retrying lands it; nothing unverified is claimed.
   */
  private async trustLandingError(config: Json, secret: string | null,
      signerPem: string | undefined, hasTimestamp: boolean): Promise<string | null> {
    const secrets = this.esignSecrets(secret);
    const basic = (u: string | null, pw: string | null): Record<string, string> =>
      (u && pw ? { Authorization: `Basic ${Buffer.from(`${u}:${pw}`, 'utf8').toString('base64')}` } : {});
    if (config.trust_require_timestamp === true) {
      if (!hasTimestamp) return 'timestamp is required but the signature carries no timestamp token';
      if (typeof config.trust_tsa_url !== 'string') return 'timestamp is required but no TSA URL is entered';
    }
    const needSigner = config.trust_require_chain === true
      || config.trust_require_ocsp === true || config.trust_require_crl === true;
    if (!needSigner) return null;
    const leaf = signerPem ? parsePemCertificates(signerPem)[0] : undefined;
    if (!leaf) return 'no signer certificate in the signature';
    const caChecked = typeof config.trust_ca_pem === 'string' && config.trust_ca_pem.trim()
      ? parsePemCertificatesChecked(config.trust_ca_pem) : null;
    const intChecked = typeof config.trust_intermediate_pem === 'string' && config.trust_intermediate_pem.trim()
      ? parsePemCertificatesChecked(config.trust_intermediate_pem) : null;
    if ([caChecked, intChecked].some((c) => c !== null
        && (c.invalidBlocks > 0 || c.strayText || c.certificates.length === 0))) {
      return 'a configured certificate bundle cannot be read';
    }
    const roots = caChecked?.certificates ?? [];
    const intermediates = intChecked?.certificates ?? [];
    if (config.trust_require_chain === true) {
      const verdict = verifyCertificateChain(leaf, intermediates, roots);
      if (!verdict.verified) return `chain: ${verdict.detail}`;
    }
    const issuer = [...intermediates, ...roots].find((c) => c.subject === leaf.issuer);
    if (config.trust_require_ocsp === true) {
      if (typeof config.trust_ocsp_url !== 'string') return 'OCSP is required but no responder URL is entered';
      if (!issuer) return 'OCSP issuer certificate is not in the configured bundle';
      const bad = await checkWebhookUrl(config.trust_ocsp_url);
      if (bad) return `OCSP URL refused: ${bad}`;
      try {
        const res = await this.pinnedFetch(config.trust_ocsp_url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/ocsp-request', ...basic(secrets.ocspUsername, secrets.ocspPassword) },
          body: buildOcspRequest(leaf, issuer),
          signal: AbortSignal.timeout(15_000), redirect: 'error',
        });
        if (!res.ok) return `OCSP responder answered ${res.status}`;
        const verdict = parseOcspResponse(Buffer.from(await res.arrayBuffer()), { leaf, issuer });
        if (!verdict.ok) return verdict.detail;
      } catch { return 'OCSP request failed'; }
    }
    if (config.trust_require_crl === true) {
      if (typeof config.trust_crl_url !== 'string') return 'CRL is required but no CRL URL is entered';
      const ca = issuer ?? roots[0];
      if (!ca) return 'CRL verification needs the CA bundle';
      const bad = await checkWebhookUrl(config.trust_crl_url);
      if (bad) return `CRL URL refused: ${bad}`;
      try {
        const res = await this.pinnedFetch(config.trust_crl_url, {
          method: 'GET', signal: AbortSignal.timeout(15_000), redirect: 'error',
        });
        if (!res.ok) return `CRL endpoint answered ${res.status}`;
        const verdict = parseCrl(Buffer.from(await res.arrayBuffer()), ca);
        if (!verdict.ok) return verdict.detail;
        const serial = leaf.serialNumber.toUpperCase().replace(/^0+/, '');
        if (verdict.revoked_serials.some((r) => r.replace(/^0+/, '') === serial)) {
          return 'signer certificate is revoked on the CRL';
        }
        if (verdict.next_update) {
          const m = /^(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})Z$/.exec(verdict.next_update)
            ?? /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})Z$/.exec(verdict.next_update);
          if (m) {
            const year = m[1]!.length === 2 ? 2000 + Number(m[1]) : Number(m[1]);
            const next = Date.UTC(year, Number(m[2]) - 1, Number(m[3]),
              Number(m[4]), Number(m[5]), Number(m[6]));
            if (next <= Date.now()) return 'CRL is out of date (nextUpdate passed)';
          }
        }
      } catch { return 'CRL request failed'; }
    }
    return null;
  }

  /** Downloads the signed copy through the envelope adapter and lands it once (12314). */
  private async landSignedCopy(envelopeId: string, externalId: string): Promise<Json> {
    const adapter = await this.esignAdapterConfig(envelopeId, 'esign_callback');
    const template = adapter.config.esign_download_path as string | undefined;
    if (!template) return { landing_status: 'pending', landing_error: 'no download path configured' };
    const got = await this.esignProviderCall(adapter.config, adapter.secret, 'GET',
      this.esignPath(template, externalId));
    if (!got.ok || !got.bytes) {
      return { landing_status: 'pending', landing_error: got.error };
    }
    const sha256 = createHash('sha256').update(got.bytes).digest('hex');
    const config = adapter.config;
    const anyRequire = ['trust_require_chain', 'trust_require_timestamp',
      'trust_require_ocsp', 'trust_require_crl'].some((k) => config[k] === true);
    const caChecked = typeof config.trust_ca_pem === 'string' && config.trust_ca_pem.trim()
      ? parsePemCertificatesChecked(config.trust_ca_pem) : null;
    const intChecked = typeof config.trust_intermediate_pem === 'string' && config.trust_intermediate_pem.trim()
      ? parsePemCertificatesChecked(config.trust_intermediate_pem) : null;
    if (anyRequire && [caChecked, intChecked].some((c) => c !== null
        && (c.invalidBlocks > 0 || c.strayText || c.certificates.length === 0))) {
      return { landing_status: 'pending', landing_error: 'a configured certificate bundle cannot be read' };
    }
    const anchors = {
      roots: caChecked?.certificates ?? [],
      intermediates: intChecked?.certificates ?? [],
    };
    const isPdf = got.bytes.subarray(0, 5).toString('latin1') === '%PDF-';
    // PAdES for a signed PDF, CAdES (attached CMS) for a .p7s signed copy: the
    // admin switch for that format decides whether crypto verification runs,
    // and a required trust check can never be satisfied by a switched-off
    // verifier (fail closed, landing stays pending for a Settings fix).
    let verified = false;
    let detail: string;
    let signerPem: string | undefined;
    let hasTimestamp = false;
    if (isPdf) {
      if (config.trust_pades_enabled === false) {
        if (anyRequire) {
          return { landing_status: 'pending', landing_error: 'PAdES verification is off in settings but trust requirements are set' };
        }
        detail = 'PAdES verification off in settings; landed without crypto verification';
      } else {
        const pades = verifyPadesSignature(got.bytes, {
          requireTimestamp: config.trust_require_timestamp === true, anchors,
        });
        verified = pades.verified;
        detail = pades.detail;
        signerPem = pades.signer_certificate_pem;
        hasTimestamp = pades.has_timestamp === true;
      }
    } else if (config.trust_cades_enabled === false) {
      if (anyRequire) {
        return { landing_status: 'pending', landing_error: 'CAdES verification is off in settings but trust requirements are set' };
      }
      detail = 'CAdES verification off in settings; landed without crypto verification';
    } else {
      const cades = verifyCadesAttached(got.bytes, {
        requireTimestamp: config.trust_require_timestamp === true, anchors,
      });
      verified = cades.verified;
      detail = cades.detail;
      signerPem = cades.signer_certificate_pem;
      hasTimestamp = cades.has_timestamp === true;
    }
    if (anyRequire) {
      if (!verified) {
        return { landing_status: 'pending', landing_error: `trust requirements are set but the signature did not verify: ${detail}` };
      }
      const trustError = await this.trustLandingError(config, adapter.secret, signerPem, hasTimestamp);
      if (trustError) return { landing_status: 'pending', landing_error: trustError };
      detail = `${detail}; trust requirements enforced (chain/timestamp/OCSP/CRL as set)`;
    }
    // Deterministic key: a retried landing overwrites the same object, never orphans.
    const ext = isPdf ? 'pdf' : 'p7s';
    const key = `esign/${envelopeId}/signed.${ext}`;
    await this.storage.store.put(key, got.bytes);
    return this.doorJob(Prisma.sql`SELECT esign_land(${envelopeId}::uuid,
      ${JSON.stringify({
        storage_key: key, original_name: `signed.${ext}`,
        mime_type: got.contentType ?? (isPdf ? 'application/pdf' : 'application/pkcs7-signature'),
        size_bytes: got.bytes.length, sha256, ext,
        pdf_crypto_verified: verified, pdf_crypto_detail: detail,
      })}::jsonb) AS r`, 'esign_callback');
  }

  // ---- Envelope lifecycle doors (migration 12314) ----
  async voidEnvelope(id: string, raw: unknown): Promise<Json> {
    parse(z.string().uuid(), id);
    const b = parse(voidBody, raw);
    const env = await this.door(Prisma.sql`SELECT esign_void(${id}::uuid, ${b.reason}::text,
      ${b.second_approver_id ?? null}::uuid) AS r`);
    let providerVoid: string | null = null;
    if (typeof env.external_id === 'string' && env.external_id) {
      const adapter = await this.esignAdapterConfig(id);
      const template = adapter.config.esign_void_path as string | undefined;
      if (template) {
        const r = await this.esignProviderCall(adapter.config, adapter.secret, 'POST',
          this.esignPath(template, env.external_id), { reason: b.reason });
        providerVoid = r.ok ? 'ok' : r.error;
      }
    }
    return { ...env, provider_void: providerVoid };
  }

  async supersedeEnvelope(id: string, raw: unknown): Promise<Json> {
    parse(z.string().uuid(), id);
    const b = parse(supersedeBody, raw);
    const { reason, ...overrides } = b;
    return this.door(Prisma.sql`SELECT esign_supersede(${id}::uuid,
      ${JSON.stringify(overrides)}::jsonb, ${reason}::text) AS r`);
  }

  async verifyEnvelope(id: string): Promise<Json> {
    parse(z.string().uuid(), id);
    return this.door(Prisma.sql`SELECT esign_verify(${id}::uuid) AS r`);
  }

  async listEnvelopeEvents(id: string): Promise<Json> {
    parse(z.string().uuid(), id);
    return this.door(Prisma.sql`SELECT esign_events_json(${id}::uuid) AS r`);
  }

  /**
   * Expiry + reminder + escalation sweep (migration 12314). Runs automatically every hour
   * from the JobsService policy tick as the signed esign_sweep job; the endpoint is the same
   * pass on demand. Due reminders go to the provider, pending landings are retried, and an
   * auto-superseded replacement round is sent at once: no manual middle step anywhere.
   */
  async sweepEnvelopes(job = false): Promise<Json> {
    const q = Prisma.sql`SELECT esign_sweep() AS r`;
    const r = job ? await this.doorJob(q, 'esign_sweep') : await this.door(q);
    const reminders = (r.reminders as Json[]) ?? [];
    for (const item of reminders) {
      if (typeof item.id !== 'string' || typeof item.external_id !== 'string') continue;
      const adapter = await this.esignAdapterConfig(item.id);
      const template = adapter.config.esign_reminder_path as string | undefined;
      if (!template) { item.provider_reminder = 'not_configured'; continue; }
      const sent = await this.esignProviderCall(adapter.config, adapter.secret, 'POST',
        this.esignPath(template, item.external_id), { reminder_count: item.reminder_count });
      item.provider_reminder = sent.ok ? 'ok' : sent.error;
    }
    for (const item of ((r.landing_pending as Json[]) ?? [])) {
      if (typeof item.id === 'string' && typeof item.external_id === 'string') {
        const landed = await this.landSignedCopy(item.id, item.external_id);
        item.landing_status = landed.landing_status;
      }
    }
    for (const item of ((r.auto_superseded as Json[]) ?? [])) {
      if (typeof item.id !== 'string') continue;
      try {
        const sent = await this.sendEnvelopeAsJob(item.id);
        item.sent_status = sent.status;
      } catch {
        item.sent_status = 'draft';
      }
    }
    return r;
  }

  /** Sends an auto-raised replacement round from the sweep job (no signed-in person). */
  private async sendEnvelopeAsJob(id: string): Promise<Json> {
    const env = await this.doorJob(
      Prisma.sql`SELECT esign_get(${id}::uuid) AS r`, 'esign_sweep').catch(() => null);
    const adapter = await this.esignAdapterConfig(id, 'esign_sweep');
    if (!env || env.status !== 'draft'
        || (typeof env.external_id === 'string' && env.external_id)
        || adapter.adapterEnabled === false || !adapter.secret
        || typeof adapter.config.base_url !== 'string') {
      return { status: typeof env?.status === 'string' ? env.status : 'draft' };
    }
    const { externalId, error } = await this.esignPush(id, env, adapter);
    return this.doorJob(Prisma.sql`SELECT esign_mark_sent(${id}::uuid,
      ${externalId}::text, ${error}::text) AS r`, 'esign_sweep');
  }

  async listEsignAdapters(): Promise<Json> {
    return this.door(Prisma.sql`SELECT esign_adapters_json() AS r`);
  }

  async saveEsignAdapter(raw: unknown): Promise<Json> {
    const b = parse(adapterBody, raw);
    // Same trust gate as the global setting, on the merged config the adapter
    // will actually run with (adapter values over the global setting).
    const global = await this.setting('esign');
    this.validateTrustConfig({ ...global.config, ...(b.config as Json) }, b.enabled);
    const enc = b.secret
      ? encryptSecret(this.encKey(), 'ext:esign:adapter', Buffer.from(b.secret, 'utf8')) : null;
    const payload = {
      scope_kind: b.scope_kind, scope_id: b.scope_id ?? '', provider: b.provider,
      enabled: b.enabled, config: b.config,
    };
    return this.door(Prisma.sql`SELECT esign_adapter_save(${JSON.stringify(payload)}::jsonb,
      ${enc}::text, ${b.clear_secret}::boolean, ${b.reason}::text) AS r`);
  }

  async listEsignPolicies(): Promise<Json> {
    return this.door(Prisma.sql`SELECT esign_policies_json() AS r`);
  }

  async saveEsignPolicy(raw: unknown): Promise<Json> {
    const b = parse(policyBody, raw);
    const { reason, ...payload } = b;
    return this.door(Prisma.sql`SELECT esign_policy_save(
      ${JSON.stringify({ ...payload, scope_id: b.scope_id ?? '' })}::jsonb, ${reason}::text) AS r`);
  }

  // ---- Two-way sync (FT-34 ERP, FT-42 tracker) ----
  private syncKind(raw: string): 'erp' | 'jira' {
    if (raw !== 'erp' && raw !== 'jira') throw problems.notFound();
    return raw;
  }

  async saveLink(rawKind: string, raw: unknown): Promise<Json> {
    const system = this.syncKind(rawKind);
    const b = parse(linkBody, raw);
    const payload = { ...b, system };
    return this.door(Prisma.sql`SELECT sync_link_save(${JSON.stringify(payload)}::jsonb, ${b.reason}::text) AS r`);
  }

  async listLinks(rawKind: string): Promise<Json> {
    const system = this.syncKind(rawKind);
    return this.door(Prisma.sql`SELECT sync_links_json(${system}::text) AS r`);
  }

  /** Pushes one link to the provider and records the result; the event log is the audit trail. */
  async pushLink(rawKind: string, linkId: string, raw: unknown): Promise<Json> {
    const system = this.syncKind(rawKind);
    parse(z.string().uuid(), linkId);
    const b = parse(pushBody, raw);
    const ev = await this.door(Prisma.sql`SELECT sync_event_outbound(${linkId}::uuid, ${randomUUID()}::text,
      ${JSON.stringify(b.payload)}::jsonb, ${b.reason}::text) AS r`);
    const s = await this.setting(system);
    let error: string | null = null;
    if (!s.secret || typeof s.config.base_url !== 'string') {
      error = 'integration is not fully configured';
    } else {
      const url = `${s.config.base_url.replace(/\/$/, '')}${(s.config.push_path as string) ?? '/sync'}`;
      const resolved = await resolveWebhookUrl(url);
      if ('error' in resolved) error = `provider URL refused: ${resolved.error}`;
      else {
        try {
          const res = await requestPinnedHttpsBody(resolved.target, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${s.secret}` },
            body: JSON.stringify({
              system, entity_type: ev.entity_type, local_id: ev.local_id,
              external_id: ev.external_id, external_key: ev.external_key, payload: b.payload,
              ...(system === 'jira' ? { project_key: s.config.project_key } : { company_code: s.config.company_code }),
            }),
            timeoutMs: 10_000, maxResponseBytes: 1_000_000,
          });
          if (res.status < 200 || res.status >= 300) error = `provider answered ${res.status}`;
        } catch {
          error = 'provider request failed';
        }
      }
    }
    const marked = await this.door(Prisma.sql`SELECT sync_event_mark(${ev.event_id as string}::uuid,
      ${error ? 'failed' : 'sent'}::text, ${error ?? 'pushed'}::text) AS r`);
    return { ...ev, ...marked };
  }

  private async requireWebhook(kind: ExtKind, rawBody: Buffer | undefined, signature: string | undefined, ip: string | null): Promise<void> {
    const wait = await this.limiter.hit(`ext-webhook:${kind}:ip:${ip ?? 'unknown'}`, PUBLIC_LIMIT);
    if (wait) throw problems.rateLimited(wait);
    const s = await this.setting(kind, true);
    if (!s.enabled || !s.secret) throw problems.unauthenticated('This integration is off.');
    const given = (signature ?? '').trim().toLowerCase().replace(/^sha256=/, '');
    const expected = createHmac('sha256', s.secret).update(rawBody ?? Buffer.alloc(0)).digest('hex');
    const ok = /^[0-9a-f]{64}$/.test(given) && timingSafeEqual(Buffer.from(given, 'hex'), Buffer.from(expected, 'hex'));
    if (!ok) throw problems.unauthenticated('The webhook signature does not match.');
  }

  async syncWebhook(rawKind: string, rawBody: Buffer | undefined, signature: string | undefined,
    delivery: string | undefined, body: Json, ip: string | null): Promise<Json> {
    const system = this.syncKind(rawKind);
    await this.requireWebhook(system, rawBody, signature, ip);
    const payload = {
      system,
      event_type: typeof body.event_type === 'string' ? body.event_type : 'update',
      external_id: body.external_id, external_key: body.external_key,
      entity_type: body.entity_type, local_id: body.local_id,
      external_version: body.external_version, base_version: body.base_version,
      // Replay closure: the dedup key is bound to the signed bytes, never to the unsigned delivery header.
      dedup_key: createHash('sha256').update(rawBody ?? Buffer.alloc(0)).digest('hex'),
      payload: (body.payload as Json) ?? {},
    };
    return this.doorJob(Prisma.sql`SELECT sync_event_inbound(${JSON.stringify(payload)}::jsonb) AS r`, 'sync_inbound');
  }

  /**
   * The stored secret is one JSON envelope so the webhook URL and the inbound credentials both stay
   * encrypted in the single secret slot (never returned): {"webhook_url", "bot_token?", "signing_secret?"}.
   */
  private secretEnvelope(raw: string | null): Json {
    if (!raw) throw new ProblemException(500, 'internal_error', { detail: 'The stored integration secret cannot be read.' });
    try {
      const parsed: unknown = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('not an object');
      return parsed as Json;
    } catch {
      throw new ProblemException(500, 'internal_error', { detail: 'The stored integration secret cannot be read.' });
    }
  }

  // ---- Team chat (migration 9619) ----
  private teamsCard(config: Json, b: { event_type: string; entity_type?: string; local_id?: string; title: string; text: string }): Json {
    const where = b.entity_type ? `${b.entity_type}${b.local_id ? ` ${b.local_id}` : ''}` : DEFAULT_DISPLAY_NAME;
    if (config.message_format === 'text') return { text: `${b.title}\n${b.text}` };
    return {
      '@type': 'MessageCard', '@context': 'https://schema.org/extensions', summary: b.title, themeColor: '0078D4',
      sections: [{ activityTitle: b.title, activitySubtitle: `${b.event_type} · ${where}`, text: b.text }],
    };
  }

  /** One Slack post: bot API when a bot token is set, else the incoming webhook. Returns the provider error and message id, never throws. */
  private async slackPost(
    s: { config: Json }, webhookUrl: string, botToken: string,
    b: { event_type: string; title: string; text: string },
  ): Promise<{ error: string | null; externalId: string | null }> {
    if (!botToken) {
      return { error: await this.slackWebhookPost(webhookUrl, this.slackBlocks(s.config, b)), externalId: null };
    }
    const apiBase = (typeof s.config.base_url === 'string' ? s.config.base_url : 'https://slack.com/api').replace(/\/$/, '');
    const url = `${apiBase}/chat.postMessage`;
    const bad = await checkWebhookUrl(url);
    if (bad) return { error: `provider URL refused: ${bad}`, externalId: null };
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${botToken}` },
        body: JSON.stringify({ channel: s.config.channel, ...(this.slackBlocks(s.config, b) as Json) }),
        signal: AbortSignal.timeout(10_000),
        redirect: 'error',
      });
      const data = (await res.json().catch(() => ({}))) as Json;
      if (!res.ok || data.ok !== true) return { error: `provider answered ${res.status}`, externalId: null };
      return { error: null, externalId: typeof data.ts === 'string' ? data.ts : null };
    } catch {
      return { error: 'provider request failed', externalId: null };
    }
  }

  /** Posts one notification to the configured channel; a provider failure keeps the message queued with the error. */
  /** Record the Smoke Test Gate outcome on the unified framework (99979):
   *  adopt the kind, evaluate the template checks, stamp health + audit. */
  private async recordSmoke(kind: ExtKind, checks: { name: string; ok: boolean; detail: string }[],
    reasonText: string): Promise<Json> {
    const template = connectorTemplate(kind);
    if (!template) return { ok: checks.every((c) => c.ok), checks };
    const gate = evaluateSmokeGate(template, checks);
    try {
      await this.door(Prisma.sql`SELECT intfw_ext_adopt(${kind}::text, ${reasonText}::text) AS r`);
      const recorded = await this.door(Prisma.sql`SELECT intfw_smoke_record(${kind}::text,
        ${gate.ok}::boolean, ${JSON.stringify({ checks, missing_checks: gate.missing_checks,
          failed_checks: gate.failed_checks,
          summary: gate.ok ? 'smoke gate passed' : `failed: ${[...gate.failed_checks, ...gate.missing_checks].join(', ')}` })}::jsonb,
        ${null}::text, ${reasonText}::text) AS r`);
      return { ok: gate.ok, checks, missing_checks: gate.missing_checks,
        failed_checks: gate.failed_checks, connection: recorded };
    } catch {
      // The provider test result stands even if the framework mirror is not
      // adopted yet; the gate outcome is still returned, never hidden.
      return { ok: gate.ok, checks, missing_checks: gate.missing_checks, failed_checks: gate.failed_checks };
    }
  }

  /** Hourly connector maintenance (99979): renew Teams webhook subscriptions
   *  before they expire, alert on expiring credentials, sweep Connect retention. */
  async connectorMaintenance(): Promise<void> {
    const job = (sql: Prisma.Sql) => this.doorJob(sql, 'connector_maintenance');
    await job(Prisma.sql`SELECT intfw_expiry_check(${'connector maintenance expiry watch'}::text) AS r`)
      .catch(() => undefined);
    await job(Prisma.sql`SELECT connect_retention_sweep(${'connector maintenance retention'}::text) AS r`)
      .catch(() => undefined);
    // Teams subscriptions expiring within a day are renewed automatically.
    try {
      const s = await this.setting('teams', true);
      if (s.enabled && s.secret && s.config.graph_enabled && s.config.webhook_notification_url) {
        await this.teamsSubscriptionsEnsure('Automatic webhook subscription renewal (connector_maintenance).', true);
      }
    } catch (e) {
      this.log.warn(`teams subscription renewal failed: ${e instanceof Error ? e.message : 'error'}`);
    }
  }

  async teamsNotify(raw: unknown): Promise<Json> {
    const b = parse(notifyBody, raw);
    const s = await this.setting('teams');
    if (!s.enabled || !s.secret) {
      throw new ProblemException(403, 'action_forbidden', { detail: 'Team chat is off. A System Admin enables it in Settings first.' });
    }
    const env = this.secretEnvelope(s.secret);
    const webhookUrl = typeof env.webhook_url === 'string' ? env.webhook_url : '';
    const graphChannel = teamsGraphMissing(s.config, env).length === 0
      && typeof s.config.team_id === 'string' && typeof s.config.channel_id === 'string';
    if (!graphChannel && !/^https:\/\/[^/\s]+/.test(webhookUrl)) {
      throw problems.validation([{ path: '/config/webhook_url', code: 'invalid', message: 'A Teams incoming-webhook URL or Graph team/channel ids are required.' }]);
    }
    const allowed = (s.config.notify_on as string[] | undefined) ?? [...NOTIFY_EVENTS];
    if (!allowed.includes(b.event_type)) {
      throw problems.validation([{ path: '/event_type', code: 'invalid', message: 'This event type is not enabled for Team chat.' }]);
    }
    const created = await this.door(Prisma.sql`SELECT teams_message_create(${JSON.stringify({
      channel: s.config.channel, team_name: s.config.team_name, entity_type: b.entity_type,
      local_id: b.local_id, event_type: b.event_type, title: b.title, text: b.text,
      dedup_key: randomUUID(), payload: {},
    })}::jsonb, ${b.reason}::text) AS r`);
    const error = graphChannel
      ? await this.teamsPostChannel(s.config, env, b.title, b.text)
      : await this.teamsPostWebhook(s.config, env, b);
    return this.door(Prisma.sql`SELECT teams_message_mark(${created.id as string}::uuid,
      ${error ? 'failed' : 'sent'}::text, ${error ?? 'posted'}::text) AS r`);
  }

  async teamsMessages(): Promise<Json> {
    return this.door(Prisma.sql`SELECT teams_messages_json() AS r`);
  }

  /** Verifies a Teams outgoing-webhook call: HMAC-SHA256 over the raw body with the security token. */
  private async requireTeamsWebhook(authHeader: string | undefined, rawBody: Buffer | undefined, ip: string | null): Promise<void> {
    const wait = await this.limiter.hit(`ext-webhook:teams:ip:${ip ?? 'unknown'}`, PUBLIC_LIMIT);
    if (wait) throw problems.rateLimited(wait);
    const s = await this.setting('teams', true);
    const env = s.secret ? this.secretEnvelope(s.secret) : {};
    const token = typeof env.security_token === 'string' ? env.security_token : '';
    if (!s.enabled || !token) throw problems.unauthenticated('This integration is off.');
    const given = (authHeader ?? '').trim().replace(/^HMAC /i, '');
    const expected = createHmac('sha256', token).update(rawBody ?? Buffer.alloc(0)).digest('base64');
    const ok = given.length === expected.length
      && timingSafeEqual(Buffer.from(given), Buffer.from(expected));
    if (!ok) throw problems.unauthenticated('The webhook signature does not match.');
  }

  /** Graph subscription validation handshake: echo the validationToken plain. */
  teamsSubscriptionValidate(token: string | undefined): string {
    if (!token || token.length > 500) throw problems.validation([
      { path: '/validationToken', code: 'invalid', message: 'validationToken is required.' }]);
    return token;
  }

  async teamsWebhook(authHeader: string | undefined, rawBody: Buffer | undefined, body: Json, ip: string | null): Promise<Json> {
    // Graph change notifications (99999 subscriptions) carry clientState, not
    // the outgoing-webhook HMAC: verify it against the sealed envelope proof.
    const notifications = Array.isArray(body.value) ? body.value as Json[] : null;
    if (notifications) {
      const s = await this.setting('teams', true);
      const env = s.secret ? this.secretEnvelope(s.secret) : {};
      const expected = createHash('sha256')
        .update(`teams-sub:${String(s.config.tenant_id)}:${String(env.client_secret ?? '')}`).digest('hex');
      const results: Json[] = [];
      for (const n of notifications.slice(0, 50)) {
        const given = typeof n.clientState === 'string' ? n.clientState : '';
        if (!s.enabled || given.length !== expected.length
          || !timingSafeEqual(Buffer.from(given), Buffer.from(expected))) {
          throw problems.unauthenticated('The subscription clientState does not match.');
        }
        const resource = typeof n.resource === 'string' ? n.resource : '';
        results.push(await this.doorJob(Prisma.sql`SELECT teams_event_inbound(${JSON.stringify({
          channel: typeof s.config.channel === 'string' ? s.config.channel : null,
          team_name: typeof s.config.team_name === 'string' ? s.config.team_name : null,
          entity_type: null, local_id: null,
          event_type: resource.includes('getAllRecordings') ? 'recording_ready'
            : resource.includes('getAllTranscripts') ? 'transcript_ready' : 'message',
          title: 'Teams subscription notification', text: resource,
          dedup_key: createHash('sha256').update(JSON.stringify(n)).digest('hex'),
          payload: n,
        })}::jsonb) AS r`, 'teams_inbound'));
      }
      return { ok: true, notifications: results.length };
    }
    await this.requireTeamsWebhook(authHeader, rawBody, ip);
    const payload = {
      channel: typeof body.channelName === 'string' ? body.channelName : typeof body.channel === 'string' ? body.channel : null,
      team_name: typeof body.teamName === 'string' ? body.teamName : null,
      entity_type: typeof body.entity_type === 'string' ? body.entity_type : null,
      local_id: typeof body.local_id === 'string' ? body.local_id : null,
      event_type: typeof body.event_type === 'string' ? body.event_type : 'message',
      title: typeof body.title === 'string' ? body.title : '',
      text: typeof body.text === 'string' ? body.text : '',
      // Replay closure: the dedup key is bound to the signed bytes, never to an unsigned header.
      dedup_key: createHash('sha256').update(rawBody ?? Buffer.alloc(0)).digest('hex'),
      payload: body,
    };
    return this.doorJob(Prisma.sql`SELECT teams_event_inbound(${JSON.stringify(payload)}::jsonb) AS r`, 'teams_inbound');
  }

  // ---- Teams Graph (99986): OAuth client-credentials, meetings, recordings, transcripts ----
  private teamsTokenCache = new Map<string, { token: string; expiresAt: number }>();

  private teamsCloud(config: Json): (typeof TEAMS_CLOUDS)[TeamsCloud] {
    const cloud = typeof config.cloud === 'string' && config.cloud in TEAMS_CLOUDS ? (config.cloud as TeamsCloud) : 'global';
    return TEAMS_CLOUDS[cloud];
  }

  /** Client-credentials token for the configured tenant/app; cached in memory only, never stored or logged. */
  private async teamsToken(config: Json, env: Json): Promise<string> {
    const cloud = this.teamsCloud(config);
    const key = `${cloud.authority}|${String(config.tenant_id)}|${String(config.client_id)}`;
    const hit = this.teamsTokenCache.get(key);
    if (hit && hit.expiresAt > Date.now() + 60_000) return hit.token;
    const url = `${cloud.authority}/${encodeURIComponent(String(config.tenant_id))}/oauth2/v2.0/token`;
    const bad = await checkWebhookUrl(url);
    if (bad) throw new Error(`authority URL refused: ${bad}`);
    const res = await this.pinnedFetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'client_credentials',
        client_id: String(config.client_id),
        client_secret: String(env.client_secret),
        scope: cloud.scope,
      }).toString(),
      signal: AbortSignal.timeout(15_000),
      redirect: 'error',
    });
    const body = (await res.json().catch(() => ({}))) as Json;
    if (!res.ok || typeof body.access_token !== 'string') {
      throw new Error(`token request answered ${res.status}${typeof body.error === 'string' ? ` (${body.error})` : ''}`);
    }
    const ttl = typeof body.expires_in === 'number' ? body.expires_in : 3600;
    this.teamsTokenCache.set(key, { token: body.access_token, expiresAt: Date.now() + ttl * 1000 });
    return body.access_token;
  }

  /** One Graph call; returns parsed JSON (or text) and throws a sanitised error (status + code only). */
  private async teamsGraph(config: Json, env: Json, method: string, path: string, payload?: Json, accept = 'application/json'): Promise<Json> {
    const cloud = this.teamsCloud(config);
    const url = `${cloud.graph}${path}`;
    const bad = await checkWebhookUrl(url);
    if (bad) throw new Error(`graph URL refused: ${bad}`);
    const token = await this.teamsToken(config, env);
    const res = await this.pinnedFetch(url, {
      method,
      headers: { Authorization: `Bearer ${token}`, Accept: accept, ...(payload ? { 'Content-Type': 'application/json' } : {}) },
      body: payload ? JSON.stringify(payload) : undefined,
      signal: AbortSignal.timeout(20_000),
      redirect: 'error',
    });
    if (accept !== 'application/json') {
      const text = await res.text().catch(() => '');
      if (!res.ok) throw new Error(`graph answered ${res.status}`);
      return { text };
    }
    const body = (await res.json().catch(() => ({}))) as Json;
    if (!res.ok) {
      const code = (body.error as Json | undefined)?.code;
      throw new Error(`graph answered ${res.status}${typeof code === 'string' ? ` (${code})` : ''}`);
    }
    return body;
  }

  /** Post one message to the configured Graph channel; returns an error string or null. */
  private async teamsPostChannel(config: Json, env: Json, title: string, text: string): Promise<string | null> {
    try {
      const esc = (v: string) => v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
      await this.teamsGraph(config, env, 'POST',
        `/teams/${encodeURIComponent(String(config.team_id))}/channels/${encodeURIComponent(String(config.channel_id))}/messages`,
        { body: { contentType: 'html', content: `<b>${esc(title)}</b><br/>${esc(text)}` } });
      return null;
    } catch (e) {
      return e instanceof Error ? e.message : 'graph request failed';
    }
  }

  /** Post one message to the configured incoming webhook; returns an error string or null.
   *  The single webhook door for the notify, manual dispatch and scheduler paths. */
  private async teamsPostWebhook(config: Json, env: Json,
    b: { event_type: string; entity_type?: string; local_id?: string; title: string; text: string }): Promise<string | null> {
    const webhookUrl = typeof env.webhook_url === 'string' ? env.webhook_url : '';
    const bad = /^https:\/\/[^/\s]+/.test(webhookUrl) ? await checkWebhookUrl(webhookUrl) : 'no webhook URL configured';
    if (bad) return `provider URL refused: ${bad}`;
    try {
      const res = await this.pinnedFetch(webhookUrl, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(this.teamsCard(config, b)),
        signal: AbortSignal.timeout(10_000), redirect: 'error',
      });
      return res.ok ? null : `provider answered ${res.status}`;
    } catch { return 'provider request failed'; }
  }

  private async teamsGraphSetting(): Promise<{ config: Json; env: Json; missing: string[] }> {
    const s = await this.setting('teams');
    if (!s.enabled || !s.secret) {
      throw new ProblemException(403, 'action_forbidden', { detail: 'Team chat is off. A System Admin enables it in Settings first.' });
    }
    const env = this.secretEnvelope(s.secret);
    return { config: s.config, env, missing: teamsGraphMissing(s.config, env) };
  }

  /** Connection test (System Admin): completeness, token, organizer, team/channel; every result recorded. */
  async teamsTestConnection(raw: unknown): Promise<Json> {
    const b = parse(reasonBody, raw);
    const s = await this.setting('teams');
    const env = s.secret ? this.secretEnvelope(s.secret) : {};
    // The test runs before activation (kind saved but not yet enabled) and after it alike:
    // completeness is about the Graph data, never about the enable toggle, so an admin can
    // prove the tenant/app/organizer/channel before anything goes live.
    const missing = teamsGraphMissing(s.config, env);
    const checks: { name: string; ok: boolean; detail: string }[] = [
      { name: 'settings_complete', ok: missing.length === 0, detail: missing.join(', ') || 'complete' },
      { name: 'activation_state', ok: true, detail: s.enabled ? 'enabled' : 'not yet enabled (pre-activation test)' },
    ];
    if (missing.length === 0) {
      try {
        await this.teamsToken(s.config, env);
        checks.push({ name: 'oauth_token', ok: true, detail: 'client-credentials token issued' });
      } catch (e) {
        checks.push({ name: 'oauth_token', ok: false, detail: e instanceof Error ? e.message : 'token request failed' });
      }
      // Scope proof (99979): each required application permission is proved by
      // its own Graph read; a 403 names the missing scope, never a bare fail.
      const org = encodeURIComponent(String(s.config.organizer_upn));
      const scopeProbes: { scope: string; path: string }[] = [
        { scope: 'Calendars.ReadWrite', path: `/users/${org}/calendars?$select=id,name&$top=1` },
        { scope: 'OnlineMeetings.ReadWrite.All', path: `/users/${org}/onlineMeetings?$top=1` },
        { scope: 'ChannelMessage.Send', path: `/teams/${encodeURIComponent(String(s.config.team_id))}/channels/${encodeURIComponent(String(s.config.channel_id))}?$select=id,displayName` },
      ];
      for (const probe of scopeProbes) {
        try {
          await this.teamsGraph(s.config, env, 'GET', probe.path);
          checks.push({ name: `scope:${probe.scope}`, ok: true, detail: 'permission granted' });
        } catch (e) {
          const msg = e instanceof Error ? e.message : 'graph request failed';
          checks.push({ name: `scope:${probe.scope}`, ok: false,
            detail: /403|Forbidden|Authorization_RequestDenied/i.test(msg)
              ? `missing application permission ${probe.scope} (grant admin consent in Entra ID)`
              : msg });
        }
      }
      try {
        const orgRow = await this.teamsGraph(s.config, env, 'GET', `/users/${org}?$select=id,displayName,userPrincipalName`);
        checks.push({ name: 'organizer', ok: typeof orgRow.id === 'string', detail: String(orgRow.userPrincipalName ?? '') });
      } catch (e) {
        checks.push({ name: 'organizer', ok: false, detail: e instanceof Error ? e.message : 'graph request failed' });
      }
    }
    const ok = checks.every((c) => c.ok === true);
    const recorded = await this.door(Prisma.sql`SELECT teams_connection_record(${JSON.stringify({
      ok, detail: { checks, missing },
    })}::jsonb, ${b.reason}::text) AS r`);
    const smoke = await this.recordSmoke('teams', checks.filter((c) => c.name !== 'activation_state' && c.name !== 'organizer'), b.reason);
    if (ok) await this.touchConnectorSeen('teams');
    return { ok, checks, missing, recorded_at: recorded.created_at, smoke };
  }

  /**
   * Register/renew the Teams Graph webhook subscriptions (99979): channel
   * messages + online-meeting recording/transcript notifications, registered
   * against the admin-entered public notification URL and renewed before
   * expiry by connector_maintenance. clientState is a sealed-envelope-derived
   * proof; only its hash is stored in the subscription register.
   */
  async teamsSubscriptionsEnsure(reasonText: string, job = false): Promise<Json> {
    const s = job ? await this.setting('teams', true) : await this.setting('teams');
    const env = s.secret ? this.secretEnvelope(s.secret) : {};
    const missing = teamsGraphMissing(s.config, env);
    const notificationUrl = typeof s.config.webhook_notification_url === 'string'
      ? s.config.webhook_notification_url : '';
    if (missing.length || !notificationUrl) {
      throw problems.validation([
        ...missing.map((m) => ({ path: `/config/${m}`, code: 'invalid', message: `${m} is required for Teams Graph.` })),
        ...(notificationUrl ? [] : [{ path: '/config/webhook_notification_url', code: 'invalid',
          message: 'The public https webhook notification URL is required to register subscriptions.' }]),
      ]);
    }
    const clientState = createHash('sha256')
      .update(`teams-sub:${String(s.config.tenant_id)}:${String(env.client_secret ?? '')}`).digest('hex');
    const resources = [
      { resource: `/teams/${String(s.config.team_id)}/channels/${String(s.config.channel_id)}/messages`,
        changeType: 'created', event: 'channel_message_created' },
      { resource: `/users/${String(s.config.organizer_upn)}/onlineMeetings/getAllRecordings`,
        changeType: 'created', event: 'online_meeting_recording_ready' },
      { resource: `/users/${String(s.config.organizer_upn)}/onlineMeetings/getAllTranscripts`,
        changeType: 'created', event: 'online_meeting_transcript_ready' },
    ];
    const out: Json[] = [];
    for (const r of resources) {
      const expires = new Date(Date.now() + 2 * 86_400_000).toISOString();
      try {
        const created = await this.teamsGraph(s.config, env, 'POST', '/subscriptions', {
          changeType: r.changeType, notificationUrl, resource: r.resource,
          expirationDateTime: expires, clientState,
        });
        const saved = await (job ? this.doorJob(Prisma.sql`SELECT intfw_subscription_upsert(${JSON.stringify({
          connection_key: 'teams', provider: 'microsoft_teams', resource: r.resource,
          external_id: typeof created.id === 'string' ? created.id : null,
          notification_url: notificationUrl,
          client_state_hash: createHash('sha256').update(clientState).digest('hex'),
          status: 'active',
          expires_at: typeof created.expirationDateTime === 'string' ? created.expirationDateTime : expires,
          payload: { event: r.event },
        })}::jsonb, ${reasonText}::text) AS r`, 'connector_maintenance')
        : this.door(Prisma.sql`SELECT intfw_subscription_upsert(${JSON.stringify({
          connection_key: 'teams', provider: 'microsoft_teams', resource: r.resource,
          external_id: typeof created.id === 'string' ? created.id : null,
          notification_url: notificationUrl,
          client_state_hash: createHash('sha256').update(clientState).digest('hex'),
          status: 'active',
          expires_at: typeof created.expirationDateTime === 'string' ? created.expirationDateTime : expires,
          payload: { event: r.event },
        })}::jsonb, ${reasonText}::text) AS r`));
        out.push({ event: r.event, ok: true, subscription: saved });
      } catch (e) {
        const detail = e instanceof Error ? e.message : 'subscription registration failed';
        await (job ? this.doorJob(Prisma.sql`SELECT intfw_subscription_upsert(${JSON.stringify({
          connection_key: 'teams', provider: 'microsoft_teams', resource: r.resource,
          notification_url: notificationUrl, status: 'failed', last_error: detail,
          payload: { event: r.event },
        })}::jsonb, ${reasonText}::text) AS r`, 'connector_maintenance')
        : this.door(Prisma.sql`SELECT intfw_subscription_upsert(${JSON.stringify({
          connection_key: 'teams', provider: 'microsoft_teams', resource: r.resource,
          notification_url: notificationUrl, status: 'failed', last_error: detail,
          payload: { event: r.event },
        })}::jsonb, ${reasonText}::text) AS r`)).catch(() => undefined);
        out.push({ event: r.event, ok: false, detail });
      }
    }
    return { ok: out.every((x) => x.ok === true), subscriptions: out };
  }

  async teamsSubscriptions(raw: unknown): Promise<Json> {
    const b = parse(reasonBody, raw);
    return this.teamsSubscriptionsEnsure(b.reason);
  }

  /** Create (idempotent) the Teams meeting for a Connect meeting; invitees come from its participants. */
  async teamsMeetingCreate(meetingId: string, raw: unknown): Promise<Json> {
    parse(z.string().uuid(), meetingId);
    const b = parse(reasonBody, raw);
    const { config, env, missing } = await this.teamsGraphSetting();
    if (missing.length) {
      throw problems.validation(missing.map((m) => ({ path: `/config/${m}`, code: 'invalid', message: `${m} is required for Teams Graph.` })));
    }
    const begun = await this.door(Prisma.sql`SELECT teams_meeting_begin(${meetingId}::uuid, ${b.reason}::text) AS r`);
    const link = begun.link as Json;
    if ((link.status === 'created' || link.status === 'synced') && link.graph_event_id) return link;
    const meeting = begun.meeting as Json;
    const participants = (begun.participants as Json[]) ?? [];
    try {
      const event = await this.teamsGraph(config, env, 'POST',
        `/users/${encodeURIComponent(String(config.organizer_upn))}/events`,
        buildTeamsGraphEvent(config, meeting, participants));
      const online = (event.onlineMeeting as Json | undefined) ?? {};
      const joinUrl = typeof online.joinUrl === 'string' ? online.joinUrl : null;
      if (!joinUrl) throw new Error('graph returned no join URL');
      return this.door(Prisma.sql`SELECT teams_meeting_mark(${meetingId}::uuid, ${JSON.stringify({
        status: 'created', graph_event_id: event.id, join_url: joinUrl, organizer_upn: config.organizer_upn,
        payload: { webLink: event.webLink ?? null },
      })}::jsonb, ${b.reason}::text) AS r`);
    } catch (e) {
      return this.door(Prisma.sql`SELECT teams_meeting_mark(${meetingId}::uuid, ${JSON.stringify({
        status: 'failed', error: e instanceof Error ? e.message : 'graph request failed',
      })}::jsonb, ${b.reason}::text) AS r`);
    }
  }

  /** Push title/time/invitee changes to the Graph event (creates it first when no link exists). */
  async teamsMeetingUpdate(meetingId: string, raw: unknown): Promise<Json> {
    parse(z.string().uuid(), meetingId);
    const b = parse(reasonBody, raw);
    const { config, env, missing } = await this.teamsGraphSetting();
    if (missing.length) return { status: 'skipped', missing };
    const begun = await this.door(Prisma.sql`SELECT teams_meeting_begin(${meetingId}::uuid, ${b.reason}::text) AS r`);
    const link = begun.link as Json;
    if (!link.graph_event_id) return this.teamsMeetingCreate(meetingId, raw);
    try {
      await this.teamsGraph(config, env, 'PATCH',
        `/users/${encodeURIComponent(String(config.organizer_upn))}/events/${encodeURIComponent(String(link.graph_event_id))}`,
        buildTeamsGraphEvent(config, begun.meeting as Json, (begun.participants as Json[]) ?? []));
      return this.door(Prisma.sql`SELECT teams_meeting_mark(${meetingId}::uuid, ${JSON.stringify({
        status: 'created', graph_event_id: link.graph_event_id,
      })}::jsonb, ${b.reason}::text) AS r`);
    } catch (e) {
      return this.door(Prisma.sql`SELECT teams_meeting_mark(${meetingId}::uuid, ${JSON.stringify({
        status: 'failed', error: e instanceof Error ? e.message : 'graph request failed',
      })}::jsonb, ${b.reason}::text) AS r`);
    }
  }

  /** Cancel the Graph event; a Graph 404 counts as already cancelled. */
  async teamsMeetingCancel(meetingId: string, raw: unknown): Promise<Json> {
    parse(z.string().uuid(), meetingId);
    const b = parse(reasonBody, raw);
    const link = await this.teamsMeetingGet(meetingId);
    if (link.exists !== true || !link.graph_event_id) return link;
    const { config, env, missing } = await this.teamsGraphSetting();
    if (missing.length) return { ...link, status: 'skipped', missing };
    try {
      await this.teamsGraph(config, env, 'DELETE',
        `/users/${encodeURIComponent(String(config.organizer_upn))}/events/${encodeURIComponent(String(link.graph_event_id))}`);
    } catch (e) {
      if (!(e instanceof Error) || !e.message.includes('404')) {
        return this.door(Prisma.sql`SELECT teams_meeting_mark(${meetingId}::uuid, ${JSON.stringify({
          status: 'failed', error: e instanceof Error ? e.message : 'graph request failed',
        })}::jsonb, ${b.reason}::text) AS r`);
      }
    }
    return this.door(Prisma.sql`SELECT teams_meeting_mark(${meetingId}::uuid, ${JSON.stringify({
      status: 'cancelled',
    })}::jsonb, ${b.reason}::text) AS r`);
  }

  async teamsMeetingGet(meetingId: string): Promise<Json> {
    parse(z.string().uuid(), meetingId);
    return this.door(Prisma.sql`SELECT teams_meeting_get(${meetingId}::uuid) AS r`);
  }

  /** Sync recording, transcript and attendance from Graph into the meeting link (and minutes per switch). */
  async teamsMeetingSync(meetingId: string, raw: unknown): Promise<Json> {
    parse(z.string().uuid(), meetingId);
    const b = parse(reasonBody, raw);
    const { config, env, missing } = await this.teamsGraphSetting();
    if (missing.length) {
      throw problems.validation(missing.map((m) => ({ path: `/config/${m}`, code: 'invalid', message: `${m} is required for Teams Graph.` })));
    }
    const link = await this.teamsMeetingGet(meetingId);
    if (link.exists !== true || !link.join_url) {
      throw new ProblemException(403, 'action_forbidden', { detail: 'No Teams meeting is linked to this meeting yet.' });
    }
    const org = encodeURIComponent(String(config.organizer_upn));
    const out: Json = {};
    try {
      let onlineId = typeof link.graph_meeting_id === 'string' ? link.graph_meeting_id : null;
      if (!onlineId) {
        const filter = encodeURIComponent(`JoinWebUrl eq '${String(link.join_url).replace(/'/g, "''")}'`);
        const found = await this.teamsGraph(config, env, 'GET', `/users/${org}/onlineMeetings?$filter=${filter}`);
        const first = ((found.value as Json[]) ?? [])[0];
        onlineId = typeof first?.id === 'string' ? first.id : null;
        if (!onlineId) throw new Error('graph online meeting not found for the join URL');
        out.graph_meeting_id = onlineId;
      }
      if (config.sync_recording !== false) {
        const recs = await this.teamsGraph(config, env, 'GET', `/users/${org}/onlineMeetings/${encodeURIComponent(onlineId)}/recordings`);
        const rec = ((recs.value as Json[]) ?? [])[0];
        if (typeof rec?.contentUrl === 'string') out.recording_url = rec.contentUrl;
      }
      if (config.sync_transcript !== false) {
        const trs = await this.teamsGraph(config, env, 'GET', `/users/${org}/onlineMeetings/${encodeURIComponent(onlineId)}/transcripts`);
        const tr = ((trs.value as Json[]) ?? [])[0];
        if (typeof tr?.id === 'string') {
          out.transcript_url = typeof tr.transcriptContentUrl === 'string' ? tr.transcriptContentUrl : null;
          const content = await this.teamsGraph(config, env, 'GET',
            `/users/${org}/onlineMeetings/${encodeURIComponent(onlineId)}/transcripts/${encodeURIComponent(tr.id)}/content`, undefined, 'text/vtt');
          if (typeof content.text === 'string' && content.text) out.transcript_text = content.text.slice(0, 500_000);
        }
      }
      const reports = await this.teamsGraph(config, env, 'GET', `/users/${org}/onlineMeetings/${encodeURIComponent(onlineId)}/attendanceReports`);
      const report = ((reports.value as Json[]) ?? [])[0];
      if (typeof report?.id === 'string') {
        const records = await this.teamsGraph(config, env, 'GET',
          `/users/${org}/onlineMeetings/${encodeURIComponent(onlineId)}/attendanceReports/${encodeURIComponent(report.id)}/attendanceRecords`);
        out.attendance = ((records.value as Json[]) ?? []).map((r) => ({
          email: r.emailAddress ?? null, role: r.role ?? null,
          total_seconds: r.totalAttendanceInSeconds ?? null,
        }));
      }
    } catch (e) {
      out.error = e instanceof Error ? e.message : 'graph request failed';
    }
    const synced = await this.door(Prisma.sql`SELECT teams_meeting_sync_mark(${meetingId}::uuid, ${JSON.stringify(out)}::jsonb, ${b.reason}::text) AS r`);
    if (config.post_minutes === true && (out.recording_url || out.transcript_text)) {
      await this.teamsNotify({
        event_type: out.transcript_text ? 'transcript_ready' : 'recording_ready',
        title: 'Meeting recording / transcript ready',
        text: [out.recording_url ? `Recording: ${String(out.recording_url)}` : '', out.transcript_url ? `Transcript: ${String(out.transcript_url)}` : ''].filter(Boolean).join('\n'),
        reason: b.reason,
      }).catch((e: unknown) => {
        this.log.warn(`teams post-minutes notify failed: ${e instanceof Error ? e.message : 'unknown'}`);
      });
    }
    return synced;
  }

  /** Dispatch queued trigger messages and queued automatic meetings (System Admin). */
  async teamsDispatch(raw: unknown): Promise<Json> {
    const b = parse(reasonBody, raw);
    const queued = await this.door(Prisma.sql`SELECT teams_queued(50) AS r`);
    const messages = (queued.messages as Json[]) ?? [];
    const meetingIds = (queued.meeting_ids as string[]) ?? [];
    let sent = 0;
    let failed = 0;
    const s = await this.setting('teams');
    const env = s.secret ? this.secretEnvelope(s.secret) : {};
    const graphChannel = s.enabled && teamsGraphMissing(s.config, env).length === 0
      && typeof s.config.team_id === 'string' && typeof s.config.channel_id === 'string';
    for (const m of messages) {
      let error: string | null;
      if (!s.enabled) error = 'Team chat is off.';
      else if (graphChannel) error = await this.teamsPostChannel(s.config, env, String(m.title ?? ''), String(m.text ?? ''));
      else error = await this.teamsPostWebhook(s.config, env, {
        event_type: String(m.event_type ?? 'meeting_created'),
        title: String(m.title ?? 'Teams event'), text: String(m.text ?? ''),
      });
      if (error === null) sent += 1; else failed += 1;
      await this.door(Prisma.sql`SELECT teams_message_mark(${String(m.id)}::uuid,
        ${error === null ? 'sent' : 'failed'}::text, ${error ?? 'dispatched'}::text) AS r`)
        .catch((e: unknown) => {
          this.log.warn(`teams message mark failed for ${String(m.id)}: ${e instanceof Error ? e.message : 'unknown'}`);
        });
    }
    let meetings = 0;
    let meetingsFailed = 0;
    for (const id of meetingIds) {
      const r = await this.teamsMeetingCreate(id, { reason: b.reason }).catch((e: unknown) => {
        this.log.warn(`teams meeting create failed for ${id}: ${e instanceof Error ? e.message : 'unknown'}`);
        return null;
      });
      if (r && r.status === 'created') meetings += 1; else meetingsFailed += 1;
    }
    return { messages_sent: sent, messages_failed: failed, meetings_created: meetings,
      meetings_failed: meetingsFailed, meetings_queued: meetingIds.length };
  }

  /** One scheduler pass as the signed teams_dispatch job; failures stay on their rows with retry. */
  async teamsDispatchSystem(): Promise<void> {
    if (this.teamsDispatchInflight) return;
    this.teamsDispatchInflight = true;
    try {
      const s = await this.setting('teams', true);
      if (!s.enabled || !s.secret) return;
      const env = this.secretEnvelope(s.secret);
      const queued = await this.doorJob(Prisma.sql`SELECT teams_queued(50) AS r`, 'teams_dispatch');
      const messages = (queued.messages as Json[]) ?? [];
      const meetingIds = (queued.meeting_ids as string[]) ?? [];
      const graphChannel = teamsGraphMissing(s.config, env).length === 0
        && typeof s.config.team_id === 'string' && typeof s.config.channel_id === 'string';
      for (const m of messages) {
        let error: string | null = null;
        if (graphChannel) error = await this.teamsPostChannel(s.config, env, String(m.title ?? ''), String(m.text ?? ''));
        else error = await this.teamsPostWebhook(s.config, env, {
          event_type: String(m.event_type ?? 'meeting_created'),
          title: String(m.title ?? 'Teams event'), text: String(m.text ?? ''),
        });
        await this.doorJob(Prisma.sql`SELECT teams_message_mark_job(${String(m.id)}::uuid,
          ${error === null ? 'sent' : 'failed'}::text, ${error ?? 'dispatched by scheduler'}::text) AS r`, 'teams_dispatch')
          .catch((e: unknown) => {
            this.log.warn(`teams scheduler message mark failed for ${String(m.id)}: ${e instanceof Error ? e.message : 'unknown'}`);
          });
      }
      for (const id of meetingIds) {
        await this.teamsMeetingCreateSystem(id, s.config, env).catch((e: unknown) => {
          this.log.warn(`teams scheduler meeting create failed for ${id}: ${e instanceof Error ? e.message : 'unknown'}`);
        });
      }
    } catch (e) {
      this.log.warn(`teams dispatch scheduler failed: ${e instanceof Error ? e.message : 'unknown'}`);
    } finally {
      this.teamsDispatchInflight = false;
    }
  }

  /** Automatic meeting creation from the scheduler (signed job doors, same Graph call as the button). */
  private async teamsMeetingCreateSystem(meetingId: string, config: Json, env: Json): Promise<void> {
    if (teamsGraphMissing(config, env).length) return;
    const reason = 'Automatic Teams meeting creation (scheduler).';
    const begun = await this.doorJob(Prisma.sql`SELECT teams_meeting_begin(${meetingId}::uuid, ${reason}::text) AS r`, 'teams_dispatch');
    const link = begun.link as Json;
    if ((link.status === 'created' || link.status === 'synced') && link.graph_event_id) return;
    try {
      const event = await this.teamsGraph(config, env, 'POST',
        `/users/${encodeURIComponent(String(config.organizer_upn))}/events`,
        buildTeamsGraphEvent(config, begun.meeting as Json, (begun.participants as Json[]) ?? []));
      const online = (event.onlineMeeting as Json | undefined) ?? {};
      const joinUrl = typeof online.joinUrl === 'string' ? online.joinUrl : null;
      if (!joinUrl) throw new Error('graph returned no join URL');
      await this.doorJob(Prisma.sql`SELECT teams_meeting_mark(${meetingId}::uuid, ${JSON.stringify({
        status: 'created', graph_event_id: event.id, join_url: joinUrl, organizer_upn: config.organizer_upn,
      })}::jsonb, ${reason}::text) AS r`, 'teams_dispatch');
    } catch (e) {
      await this.doorJob(Prisma.sql`SELECT teams_meeting_mark(${meetingId}::uuid, ${JSON.stringify({
        status: 'failed', error: e instanceof Error ? e.message : 'graph request failed',
      })}::jsonb, ${reason}::text) AS r`, 'teams_dispatch').catch((e2: unknown) => {
        this.log.warn(`teams scheduler meeting mark failed for ${meetingId}: ${e2 instanceof Error ? e2.message : 'unknown'}`);
      });
    }
  }

  /** Automatic creation hook for MeetingsService: only when the admin switches say so; never throws. */
  async teamsAutoCreate(meetingId: string): Promise<void> {
    try {
      const s = await this.setting('teams');
      if (!s.enabled || s.config.auto_create_meetings !== true) return;
      await this.teamsMeetingCreate(meetingId, { reason: 'Automatic Teams meeting creation.' });
    } catch (e) {
      // The link row (queued/failed) carries the state; meeting creation itself never fails on
      // Graph, but the failure is logged so a stuck queue is visible to operators.
      this.log.warn(`teams auto-create failed for ${meetingId}: ${e instanceof Error ? e.message : 'unknown'}`);
    }
  }

  async teamsAutoUpdate(meetingId: string): Promise<void> {
    try {
      const link = await this.teamsMeetingGet(meetingId).catch((e: unknown) => {
        this.log.warn(`teams auto-update link read failed for ${meetingId}: ${e instanceof Error ? e.message : 'unknown'}`);
        return null;
      });
      if (link?.exists === true && link.graph_event_id) {
        await this.teamsMeetingUpdate(meetingId, { reason: 'Automatic Teams meeting update.' });
      }
    } catch (e) {
      this.log.warn(`teams auto-update failed for ${meetingId}: ${e instanceof Error ? e.message : 'unknown'}`);
    }
  }

  async teamsAutoCancel(meetingId: string): Promise<void> {
    try {
      await this.teamsMeetingCancel(meetingId, { reason: 'Automatic Teams meeting cancellation.' });
    } catch (e) {
      this.log.warn(`teams auto-cancel failed for ${meetingId}: ${e instanceof Error ? e.message : 'unknown'}`);
    }
  }


  // ---- Channel chat (migration 9986) ----
  private slackBlocks(config: Json, b: { event_type: string; entity_type?: string; local_id?: string; title: string; text: string }): Json {
    const where = b.entity_type ? `${b.entity_type}${b.local_id ? ` ${b.local_id}` : ''}` : 'Sham';
    if (config.message_format === 'text') return { text: `${b.title}\n${b.text}` };
    return {
      blocks: [
        { type: 'header', text: { type: 'plain_text', text: b.title.slice(0, 150), emoji: true } },
        { type: 'section', text: { type: 'mrkdwn', text: `${b.event_type} · ${where}\n${b.text}` } },
      ],
    };
  }

  /** Enabled Slack setting with its webhook/bot credentials; both Slack doors refuse identically when it is off or unconfigured. */
  private async slackSetting(): Promise<{ s: { enabled: boolean; config: Json; secret: string | null }; webhookUrl: string; botToken: string }> {
    const s = await this.setting('slack');
    if (!s.enabled || !s.secret) {
      throw new ProblemException(403, 'action_forbidden', { detail: 'Channel chat is off. A System Admin enables it in Settings first.' });
    }
    const env = this.secretEnvelope(s.secret);
    const webhookUrl = typeof env.webhook_url === 'string' ? env.webhook_url : '';
    const botToken = typeof env.bot_token === 'string' ? env.bot_token : '';
    if (!/^https:\/\/[^/\s]+/.test(webhookUrl) && !botToken) {
      throw problems.validation([{ path: '/config/webhook_url', code: 'invalid', message: 'A Slack incoming-webhook URL or bot token is required.' }]);
    }
    return { s, webhookUrl, botToken };
  }

  /** Posts to the Slack incoming webhook; returns the provider error, or null when Slack accepted the post. */
  private async slackWebhookPost(webhookUrl: string, body: Json): Promise<string | null> {
    const bad = await checkWebhookUrl(webhookUrl);
    if (bad) return `provider URL refused: ${bad}`;
    try {
      const res = await fetch(webhookUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(10_000),
        redirect: 'error',
      });
      return res.ok ? null : `provider answered ${res.status}`;
    } catch {
      return 'provider request failed';
    }
  }

  /** Posts one notification to the configured channel (bot API when a bot token is set, else the incoming webhook). A provider failure keeps the message queued with the error. */
  async slackNotify(raw: unknown): Promise<Json> {
    const b = parse(notifyBody, raw);
    const { s, webhookUrl, botToken } = await this.slackSetting();
    const allowed = (s.config.notify_on as string[] | undefined) ?? [...NOTIFY_EVENTS];
    if (!allowed.includes(b.event_type)) {
      throw problems.validation([{ path: '/event_type', code: 'invalid', message: 'This event type is not enabled for Channel chat.' }]);
    }
    const created = await this.door(Prisma.sql`SELECT slack_message_create(${JSON.stringify({
      channel: s.config.channel, workspace_name: s.config.workspace_name, entity_type: b.entity_type,
      local_id: b.local_id, event_type: b.event_type, title: b.title, text: b.text,
      dedup_key: randomUUID(), payload: {},
    })}::jsonb, ${b.reason}::text) AS r`);
    const { error, externalId } = await this.slackPost(s, webhookUrl, botToken, b);
    return this.door(Prisma.sql`SELECT slack_message_mark(${created.id as string}::uuid,
      ${error ? 'failed' : 'sent'}::text, ${error ?? 'posted'}::text, ${externalId}::text) AS r`);
  }

  /**
   * Connection test (activation criterion): a System Admin presses Test in Settings and the
   * server proves the stored data against Slack itself - auth.test with the bot token, or a
   * real test post through the incoming webhook. The attempt is a slack_messages row
   * (event_type connection_test) marked sent/failed, so the result is audited and visible in
   * the activity log; the secret and token are never returned.
   */
  async slackTestConnection(raw: unknown): Promise<Json> {
    const b = parse(reasonBody, raw);
    const { s, webhookUrl, botToken } = await this.slackSetting();
    const mode = botToken ? 'bot' : 'webhook';
    const created = await this.door(Prisma.sql`SELECT slack_message_create(${JSON.stringify({
      channel: s.config.channel, workspace_name: s.config.workspace_name,
      event_type: 'connection_test', title: 'Connection test',
      text: 'Connection test from Settings.', dedup_key: randomUUID(), payload: { mode },
    })}::jsonb, ${b.reason}::text) AS r`);
    let error: string | null = null;
    let externalId: string | null = null;
    let team: string | null = null;
    if (botToken) {
      const apiBase = (typeof s.config.base_url === 'string' ? s.config.base_url : 'https://slack.com/api').replace(/\/$/, '');
      const url = `${apiBase}/auth.test`;
      const bad = await checkWebhookUrl(url);
      if (bad) error = `provider URL refused: ${bad}`;
      else {
        try {
          const res = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${botToken}` },
            body: '{}',
            signal: AbortSignal.timeout(10_000),
            redirect: 'error',
          });
          const data = (await res.json().catch(() => ({}))) as Json;
          if (!res.ok || data.ok !== true) error = `provider answered ${res.status}`;
          else {
            externalId = typeof data.team_id === 'string' ? data.team_id : null;
            team = typeof data.team === 'string' ? data.team : null;
          }
        } catch {
          error = 'provider request failed';
        }
      }
    } else {
      error = await this.slackWebhookPost(webhookUrl, this.slackBlocks(s.config, {
        event_type: 'connection_test', title: 'Connection test', text: 'Connection test from Settings.',
      }));
    }
    await this.door(Prisma.sql`SELECT slack_message_mark(${created.id as string}::uuid,
      ${error ? 'failed' : 'sent'}::text, ${error ?? 'connection test ok'}::text, ${externalId}::text) AS r`);
    if (error === null) await this.touchConnectorSeen('slack');
    return {
      ok: error === null, mode, message_id: created.id, team,
      checks: [{ name: mode === 'bot' ? 'auth.test' : 'webhook_post', ok: error === null, detail: error ?? 'ok' }],
    };
  }

  /** AUTO-02/04 (12701): drain queued outbound Slack rows (automation suite) as the
   * signed slack_dispatch job; a provider failure marks the row failed with the error. */
  async slackDispatchQueued(): Promise<{ sent: number; failed: number }> {
    let s: { enabled: boolean; config: Json; secret: string | null };
    let webhookUrl: string;
    let botToken: string;
    try {
      ({ s, webhookUrl, botToken } = await this.slackSetting());
    } catch {
      return { sent: 0, failed: 0 };
    }
    const queued = await this.doorJob(Prisma.sql`SELECT slack_queued(50) AS r`, 'slack_dispatch');
    const messages = (queued.messages as Json[]) ?? [];
    let sent = 0;
    let failed = 0;
    for (const m of messages) {
      const b = {
        event_type: String(m.event_type ?? 'sla_breach'),
        title: String(m.title ?? ''), text: String(m.text ?? ''),
      };
      const { error, externalId } = await this.slackPost(s, webhookUrl, botToken, b);
      await this.doorJob(Prisma.sql`SELECT slack_message_mark_job(${String(m.id)}::uuid,
        ${error ? 'failed' : 'sent'}::text, ${error ?? 'dispatched by scheduler'}::text,
        ${externalId}::text) AS r`, 'slack_dispatch').catch(() => undefined);
      if (error) failed += 1; else sent += 1;
    }
    return { sent, failed };
  }

  async slackMessages(): Promise<Json> {
    return this.door(Prisma.sql`SELECT slack_messages_json() AS r`);
  }

  /** Verifies a Slack Events API call: v0 HMAC over 'v0:<timestamp>:<raw body>' with the signing secret. */
  private async requireSlackEvents(signature: string | undefined, timestamp: string | undefined, rawBody: Buffer | undefined, ip: string | null): Promise<void> {
    const wait = await this.limiter.hit(`ext-webhook:slack:ip:${ip ?? 'unknown'}`, PUBLIC_LIMIT);
    if (wait) throw problems.rateLimited(wait);
    const s = await this.setting('slack', true);
    const env = s.secret ? this.secretEnvelope(s.secret) : {};
    const signingSecret = typeof env.signing_secret === 'string' ? env.signing_secret : '';
    if (!s.enabled || !signingSecret) throw problems.unauthenticated('This integration is off.');
    const ts = Number(timestamp ?? '');
    if (!Number.isFinite(ts) || Math.abs(Date.now() / 1000 - ts) > 300) {
      throw problems.unauthenticated('The webhook signature does not match.');
    }
    const base = `v0:${ts}:${(rawBody ?? Buffer.alloc(0)).toString('utf8')}`;
    const expected = `v0=${createHmac('sha256', signingSecret).update(base).digest('hex')}`;
    const given = (signature ?? '').trim().toLowerCase();
    const ok = given.length === expected.length
      && timingSafeEqual(Buffer.from(given), Buffer.from(expected));
    if (!ok) throw problems.unauthenticated('The webhook signature does not match.');
  }

  async slackEvents(rawBody: Buffer | undefined, signature: string | undefined, timestamp: string | undefined, body: Json, ip: string | null): Promise<Json> {
    await this.requireSlackEvents(signature, timestamp, rawBody, ip);
    if (body.type === 'url_verification' && typeof body.challenge === 'string') {
      return { challenge: body.challenge };
    }
    const inner = (body.event as Json) ?? {};
    const payload = {
      channel: typeof inner.channel === 'string' ? inner.channel : null,
      workspace_name: typeof body.team_domain === 'string' ? body.team_domain : null,
      entity_type: typeof inner.entity_type === 'string' ? inner.entity_type : null,
      local_id: typeof inner.local_id === 'string' ? inner.local_id : null,
      event_type: typeof inner.type === 'string' ? inner.type : typeof body.type === 'string' ? body.type : 'event',
      title: '',
      text: typeof inner.text === 'string' ? inner.text : '',
      // Replay closure: the dedup key is bound to the signed bytes, never to an unsigned header.
      dedup_key: createHash('sha256').update(rawBody ?? Buffer.alloc(0)).digest('hex'),
      payload: body,
    };
    return this.doorJob(Prisma.sql`SELECT slack_event_inbound(${JSON.stringify(payload)}::jsonb) AS r`, 'slack_inbound');
  }

  // ---- Zoom (migration 9987) ----
  // Off by default like every external kind: a System Admin enters auth_mode, account_id/client_id
  // (config) and the secret envelope {"client_secret", "webhook_secret_token"} (encrypted, never
  // returned), tests the connection, and flips the toggle. After that data entry it is
  // activation-only: meetings are created through the Zoom API, invites are registered, recordings
  // and transcripts sync back to the meeting minutes, and decisions stay linked through the
  // framework (connect_meeting_id / entity_type + local_id), never through a Zoom-only copy.
  private zoomTokenCache: { token: string; expiresAt: number; key: string; scope?: string } | null = null;

  private zoomConfig(s: { config: Json }): {
    authMode: string; accountId: string; clientId: string; hostEmail: string;
    apiBase: string; oauthBase: string; timezone: string;
  } {
    const str = (k: string, d = '') => (typeof s.config[k] === 'string' && s.config[k] ? (s.config[k] as string) : d);
    return {
      authMode: str('auth_mode', 'server_to_server'),
      accountId: str('account_id'),
      clientId: str('client_id'),
      hostEmail: str('host_email', 'me'),
      apiBase: str('api_base_url', 'https://api.zoom.us').replace(/\/$/, ''),
      oauthBase: str('oauth_base_url', 'https://zoom.us').replace(/\/$/, ''),
      timezone: str('timezone', 'UTC'),
    };
  }

  private async zoomUrlAllowed(url: string): Promise<boolean> {
    // Provider hosts only (incl. vanity subdomains and Zoom for Government): the configured
    // base URLs and provider-supplied download URLs never steer the client secret or the
    // bearer token to an arbitrary public host. pinnedFetch then pins the validated public
    // addresses (SSRF/DNS-rebinding blocked, redirects never followed).
    const u = new URL(url);
    const host = u.hostname.toLowerCase();
    return u.protocol === 'https:'
      && (host === 'zoom.us' || host.endsWith('.zoom.us')
        || host === 'zoomgov.com' || host.endsWith('.zoomgov.com'));
  }

  private async zoomFetch(url: string, init: RequestInit): Promise<Response> {
    if (!(await this.zoomUrlAllowed(url))) {
      throw new ProblemException(422, 'validation_failed', { detail: 'The Zoom base URL was refused.' });
    }
    return this.pinnedFetch(url, init as { method?: string; headers?: Record<string, string>; body?: string }) as unknown as Promise<Response>;
  }

  private async zoomAccessToken(s: { enabled: boolean; config: Json; secret: string | null }, job = false): Promise<string> {
    const cfg = this.zoomConfig(s);
    const cacheKey = `${cfg.authMode}:${cfg.clientId}:${cfg.accountId}`;
    if (this.zoomTokenCache && this.zoomTokenCache.key === cacheKey
      && this.zoomTokenCache.expiresAt > Date.now() + 60_000) {
      return this.zoomTokenCache.token;
    }
    const env = this.secretEnvelope(s.secret);
    const clientSecret = typeof env.client_secret === 'string' ? env.client_secret : '';
    if (!cfg.clientId || !clientSecret) {
      throw problems.validation([{ path: '/config/client_id', code: 'invalid', message: 'Zoom client_id and client_secret are required.' }]);
    }
    const basic = Buffer.from(`${cfg.clientId}:${clientSecret}`).toString('base64');
    let body: URLSearchParams;
    if (cfg.authMode === 'oauth') {
      const stored = await this.doorZoom(Prisma.sql`SELECT zoom_token_read() AS r`, job);
      const enc = typeof stored.token_enc === 'string' ? stored.token_enc : null;
      if (!enc) throw new ProblemException(403, 'action_forbidden', { detail: 'Zoom OAuth is not connected yet. A System Admin connects it in Settings first.' });
      let refresh: string | undefined;
      try {
        const parsed = JSON.parse(decryptSecret(this.encKey(), 'ext:zoom:oauth', enc).toString('utf8')) as Json;
        if (typeof parsed.access_token === 'string' && typeof parsed.expires_at === 'number'
          && parsed.expires_at > Date.now() + 60_000) {
          this.zoomTokenCache = { token: parsed.access_token, expiresAt: parsed.expires_at, key: cacheKey };
          return parsed.access_token;
        }
        refresh = typeof parsed.refresh_token === 'string' ? parsed.refresh_token : '';
      } catch {
        throw new ProblemException(500, 'internal_error', { detail: 'The stored Zoom OAuth token cannot be read.' });
      }
      if (!refresh) throw new ProblemException(403, 'action_forbidden', { detail: 'Zoom OAuth must be reconnected in Settings.' });
      body = new URLSearchParams({ grant_type: 'refresh_token', refresh_token: refresh });
    } else {
      if (!cfg.accountId) {
        throw problems.validation([{ path: '/config/account_id', code: 'invalid', message: 'A Zoom account_id is required for server-to-server OAuth.' }]);
      }
      body = new URLSearchParams({ grant_type: 'account_credentials', account_id: cfg.accountId });
    }
    const res = await this.zoomFetch(`${cfg.oauthBase}/oauth/token`, {
      method: 'POST',
      headers: { Authorization: `Basic ${basic}`, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });
    if (!res.ok) throw new ProblemException(502, 'service_unavailable', { detail: `Zoom OAuth answered ${res.status}.` });
    const data = (await res.json()) as Json;
    const token = typeof data.access_token === 'string' ? data.access_token : '';
    if (!token) throw new ProblemException(502, 'service_unavailable', { detail: 'Zoom OAuth returned no access token.' });
    const expiresAt = Date.now() + (typeof data.expires_in === 'number' ? data.expires_in : 3600) * 1000;
    this.zoomTokenCache = { token, expiresAt, key: cacheKey, scope: typeof data.scope === 'string' ? data.scope : undefined };
    if (cfg.authMode === 'oauth' && typeof data.refresh_token === 'string') {
      const enc = encryptSecret(this.encKey(), 'ext:zoom:oauth', Buffer.from(JSON.stringify({
        access_token: token, refresh_token: data.refresh_token, expires_at: expiresAt, scope: data.scope,
      }), 'utf8'));
      await this.doorZoom(Prisma.sql`SELECT zoom_token_save(${enc}::text, ${'Zoom OAuth token refreshed.'}::text) AS r`, job);
    }
    return token;
  }

  /**
   * Zoom setting with its sealed envelope. Meetings, invites, recordings, attendance, the queue
   * and the webhook refuse while off (403/401). The connection test and the OAuth connect are
   * the doors allowed before activation: configured-but-off is testable/connectable with no
   * 403, while a missing credential is a 422 naming what to save first.
   */
  private async zoomSetting(forTest = false, job = false): Promise<{ enabled: boolean; config: Json; secret: string | null }> {
    const s = await this.setting('zoom', job);
    if (!s.secret) {
      if (forTest) {
        throw problems.validation([{ path: '/secret/client_secret', code: 'invalid', message: 'Save the Zoom client_id and client_secret first, then test the connection.' }]);
      }
      throw new ProblemException(403, 'action_forbidden', { detail: 'Zoom is off. A System Admin enables it in Settings first.' });
    }
    if (!s.enabled && !forTest) {
      throw new ProblemException(403, 'action_forbidden', { detail: 'Zoom is off. A System Admin enables it in Settings first.' });
    }
    return s;
  }

  /** Connection test before and after activation: OAuth token + GET /v2/users/me,
   *  scope proof, webhook secret and expiry state (99979). Never returns secrets. */
  async zoomTestConnection(raw: unknown): Promise<Json> {
    const b = parse(z.object({ reason }).strict(), raw);
    const s = await this.zoomSetting(true);
    const env = this.secretEnvelope(s.secret);
    const cfg = this.zoomConfig(s);
    const checks: { name: string; ok: boolean; detail: string }[] = [
      { name: 'settings_complete',
        ok: Boolean(cfg.clientId && env.client_secret && (cfg.authMode !== 'server_to_server' || cfg.accountId)),
        detail: cfg.clientId && env.client_secret ? 'complete' : 'client_id/client_secret/account_id missing' },
      { name: 'webhook_secret', ok: Boolean(env.webhook_secret_token),
        detail: env.webhook_secret_token ? 'webhook secret stored (HMAC verification armed)' : 'webhook_secret_token missing' },
    ];
    this.zoomTokenCache = null;
    let me: Json = {};
    try {
      const token = await this.zoomAccessToken(s);
      checks.push({ name: 'oauth_token', ok: true, detail: 'token issued' });
      const granted = ((this.zoomTokenCache as { scope?: string } | null)?.scope ?? '').split(/\s+/).filter(Boolean);
      const required = ['meeting:write', 'meeting:read', 'user:read'];
      const missingScopes = granted.length
        ? required.filter((r) => !granted.some((g: string) => g === r || g.startsWith(`${r}:`))) : [];
      checks.push({ name: 'scopes', ok: missingScopes.length === 0,
        detail: granted.length ? (missingScopes.length ? `missing scopes: ${missingScopes.join(', ')}` : granted.join(' '))
          : 'provider did not state scopes; account read proves access' });
      const res = await this.zoomFetch(`${cfg.apiBase}/v2/users/me`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) throw new ProblemException(502, 'service_unavailable', { detail: `Zoom answered ${res.status}.` });
      me = (await res.json()) as Json;
      checks.push({ name: 'account', ok: typeof me.id === 'string', detail: String(me.email ?? me.id ?? '') });
    } catch (e) {
      // Unconnected OAuth (403) and missing credential (422) refuse the test
      // itself, exactly as before; only provider failures become checks.
      if (e instanceof ProblemException && (e.getStatus() === 403 || e.getStatus() === 422)) throw e;
      checks.push({ name: 'account', ok: false, detail: e instanceof Error ? e.message : 'Zoom request failed' });
      if (!checks.some((c) => c.name === 'oauth_token')) {
        checks.push({ name: 'oauth_token', ok: false, detail: e instanceof Error ? e.message : 'token request failed' });
      }
    }
    const expiry = expiryState(typeof s.config.secret_expires_at === 'string' ? s.config.secret_expires_at : null);
    checks.push({ name: 'expiry', ok: expiry !== 'expired', detail: expiry });
    if (checks.every((c) => c.ok)) await this.touchConnectorSeen('zoom');
    const smoke = await this.recordSmoke('zoom', checks.filter((c) => c.name !== 'scopes' && c.name !== 'expiry'), b.reason);
    return {
      ok: checks.every((c) => c.ok), enabled: s.enabled, auth_mode: cfg.authMode,
      user_id: typeof me.id === 'string' ? me.id : null,
      email: typeof me.email === 'string' ? me.email : null,
      account_id: typeof me.account_id === 'string' ? me.account_id : cfg.accountId || null,
      checks, expiry, smoke,
      webhook_url_path: '/api/integrations/zoom/webhook',
    };
  }

  /** Starts user OAuth: returns the Zoom authorize URL; the state is hashed, single-use, expiring. */
  async zoomOauthStart(raw: unknown): Promise<Json> {
    const b = parse(z.object({ redirect_uri: httpsUrl, reason }).strict(), raw);
    const s = await this.zoomSetting(true);
    const cfg = this.zoomConfig(s);
    if (!cfg.clientId) {
      throw problems.validation([{ path: '/config/client_id', code: 'invalid', message: 'A Zoom client_id is required.' }]);
    }
    if (!this.secretEnvelope(s.secret).client_secret) {
      throw problems.validation([{ path: '/secret/client_secret', code: 'invalid', message: 'A Zoom client_secret is required.' }]);
    }
    const state = randomUUID() + randomUUID();
    const stateHash = createHash('sha256').update(state).digest('hex');
    await this.door(Prisma.sql`SELECT zoom_oauth_state_create(${stateHash}::text, ${b.reason}::text) AS r`);
    const q = new URLSearchParams({
      response_type: 'code', client_id: cfg.clientId, redirect_uri: b.redirect_uri, state,
    });
    return { authorize_url: `${cfg.oauthBase}/oauth/authorize?${q.toString()}` };
  }

  /** Public OAuth callback: consumes the state, exchanges the code, stores the token encrypted. */
  async zoomOauthCallback(query: { code?: string; state?: string; redirect_uri?: string }, ip: string | null): Promise<Json> {
    const wait = await this.limiter.hit(`zoom-oauth:ip:${ip ?? 'unknown'}`, PUBLIC_LIMIT);
    if (wait) throw problems.rateLimited(wait);
    if (!query.code || !query.state || !query.redirect_uri) throw problems.validation([
      { path: '/code', code: 'invalid', message: 'code, state and redirect_uri are required.' }]);
    const stateHash = createHash('sha256').update(query.state).digest('hex');
    await this.doorJob(Prisma.sql`SELECT zoom_oauth_state_consume(${stateHash}::text) AS r`, 'zoom_oauth');
    const s = await this.setting('zoom', true);
    if (!s.secret) throw problems.unauthenticated('This integration is not configured.');
    const cfg = this.zoomConfig(s);
    const env = this.secretEnvelope(s.secret);
    const clientSecret = typeof env.client_secret === 'string' ? env.client_secret : '';
    if (!cfg.clientId || !clientSecret) throw problems.unauthenticated('This integration is not configured.');
    const basic = Buffer.from(`${cfg.clientId}:${clientSecret}`).toString('base64');
    const res = await this.zoomFetch(`${cfg.oauthBase}/oauth/token`, {
      method: 'POST',
      headers: { Authorization: `Basic ${basic}`, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'authorization_code', code: query.code, redirect_uri: query.redirect_uri,
      }).toString(),
    });
    if (!res.ok) throw new ProblemException(502, 'service_unavailable', { detail: `Zoom OAuth answered ${res.status}.` });
    const data = (await res.json()) as Json;
    if (typeof data.access_token !== 'string') {
      throw new ProblemException(502, 'service_unavailable', { detail: 'Zoom OAuth returned no access token.' });
    }
    const enc = encryptSecret(this.encKey(), 'ext:zoom:oauth', Buffer.from(JSON.stringify({
      access_token: data.access_token,
      refresh_token: typeof data.refresh_token === 'string' ? data.refresh_token : null,
      expires_at: Date.now() + (typeof data.expires_in === 'number' ? data.expires_in : 3600) * 1000,
      scope: data.scope,
    }), 'utf8'));
    this.zoomTokenCache = null;
    return this.doorJob(
      Prisma.sql`SELECT zoom_token_save(${enc}::text, ${'Zoom OAuth connected.'}::text) AS r`, 'zoom_oauth');
  }

  async zoomMeetings(): Promise<Json> {
    return this.door(Prisma.sql`SELECT zoom_meetings_json() AS r`);
  }

  /** Creates a Zoom meeting through the API, registers invites, and links it to Connect/the entity. */
  async zoomCreateMeeting(raw: unknown, job = false): Promise<Json> {
    const b = parse(zoomMeetingBody, raw);
    const s = await this.zoomSetting(false, job);
    const cfg = this.zoomConfig(s);
    // Preflight the token before any row exists: an unconnected OAuth (403) or a refused
    // credential must refuse the create itself, never leave a 'failed' meeting behind.
    await this.zoomAccessToken(s, job);
    const created = await this.doorZoom(Prisma.sql`SELECT zoom_meeting_create(${JSON.stringify({
      connect_meeting_id: b.connect_meeting_id, entity_type: b.entity_type, local_id: b.local_id,
      topic: b.topic, agenda: b.agenda, starts_at: b.starts_at,
      duration_minutes: b.duration_minutes, timezone: b.timezone ?? cfg.timezone,
      host_email: b.host_email ?? cfg.hostEmail,
      // Deterministic dedup for a Connect meeting: the manual endpoint and the queue worker
      // resolve to the same Zoom meeting row, never two meetings for one Connect meeting.
      dedup_key: b.dedup_key ?? (b.connect_meeting_id ? `connect:${b.connect_meeting_id}` : randomUUID()),
      payload: {},
    })}::jsonb, ${b.reason}::text) AS r`, job);
    // Dedup: only the atomic claim holder may call the provider. A concurrent caller with the
    // same dedup_key (worker x manual endpoint, or a retried request) gets the existing row:
    // scheduled with its join link, or 'creating' while the claim holder is still calling Zoom.
    if (created.claimed === false) return created;
    const id = created.id as string;
    let error: string | null = null;
    let zoomId = '';
    let joinUrl: string | undefined;
    let startUrl: string | undefined;
    try {
      const token = await this.zoomAccessToken(s, job);
      const host = encodeURIComponent(b.host_email ?? cfg.hostEmail);
      const res = await this.zoomFetch(`${cfg.apiBase}/v2/users/${host}/meetings`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          topic: b.topic, type: 2, start_time: b.starts_at,
          duration: b.duration_minutes, timezone: b.timezone ?? cfg.timezone, agenda: b.agenda,
          settings: {
            host_video: true, participant_video: true,
            join_before_host: s.config.join_before_host === true,
            waiting_room: s.config.waiting_room !== false,
            mute_upon_entry: s.config.mute_upon_entry !== false,
            approval_type: typeof s.config.approval_type === 'number' ? s.config.approval_type : 2,
            auto_recording: s.config.recording_enabled === true ? 'cloud' : 'none',
          },
        }),
      });
      if (!res.ok) error = `provider answered ${res.status}`;
      else {
        const data = (await res.json()) as Json;
        zoomId = typeof data.id === 'number' || typeof data.id === 'string' ? String(data.id) : '';
        joinUrl = typeof data.join_url === 'string' ? data.join_url : undefined;
        startUrl = typeof data.start_url === 'string' ? data.start_url : undefined;
        if (!zoomId || !joinUrl) error = 'provider returned no meeting id or join URL';
      }
    } catch (e) {
      error = e instanceof ProblemException ? 'provider request refused' : 'provider request failed';
    }
    const marked = await this.doorZoom(Prisma.sql`SELECT zoom_meeting_mark(${id}::uuid, ${JSON.stringify({
      status: error ? 'failed' : 'scheduled', zoom_meeting_id: zoomId || undefined,
      join_url: joinUrl, start_url: startUrl, note: error ?? 'created through the Zoom API',
    })}::jsonb) AS r`, job);
    if (!error && zoomId) {
      for (const invite of b.invites) {
        await this.zoomInvite(id, zoomId, invite, b.reason, s, job);
      }
      return this.doorZoom(Prisma.sql`SELECT zoom_meetings_json() AS r`, job)
        .then((all) => ((all.items as Json[]).find((m) => m.id === id) ?? marked));
    }
    return marked;
  }

  private async zoomInvite(meetingRowId: string, zoomId: string,
    invite: { email: string; name: string; role: string }, reasonText: string,
    s: { enabled: boolean; config: Json; secret: string | null }, job = false): Promise<Json> {
    const cfg = this.zoomConfig(s);
    let status: string;
    let registrantId: string | undefined;
    let joinUrl: string | undefined;
    let note = 'invited through the Zoom API';
    try {
      const token = await this.zoomAccessToken(s, job);
      const [first, ...rest] = invite.name.trim().split(/\s+/);
      const res = await this.zoomFetch(
        `${cfg.apiBase}/v2/meetings/${encodeURIComponent(zoomId)}/registrants`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            email: invite.email, first_name: first || invite.email, last_name: rest.join(' '),
          }),
        });
      if (!res.ok) { status = 'failed'; note = `provider answered ${res.status}`; }
      else {
        const data = (await res.json()) as Json;
        registrantId = typeof data.registrant_id === 'string' ? data.registrant_id : undefined;
        joinUrl = typeof data.join_url === 'string' ? data.join_url : undefined;
        status = registrantId ? 'registered' : 'invited';
      }
    } catch {
      status = 'failed';
      note = 'provider request failed';
    }
    return this.doorZoom(Prisma.sql`SELECT zoom_invite_record(${JSON.stringify({
      zoom_meeting_id: meetingRowId, email: invite.email, name: invite.name, role: invite.role,
      status, registrant_id: registrantId, join_url: joinUrl, note,
    })}::jsonb, ${reasonText}::text) AS r`, job);
  }

  /** Adds invites to an existing Zoom meeting row (registrants through the API). */
  async zoomAddInvites(meetingRowId: string, raw: unknown): Promise<Json> {
    const b = parse(z.object({
      invites: zoomMeetingBody.shape.invites, reason,
    }).strict(), raw);
    const s = await this.zoomSetting();
    const all = await this.zoomMeetings();
    const meeting = (all.items as Json[]).find((m) => m.id === meetingRowId);
    if (!meeting || typeof meeting.zoom_meeting_id !== 'string' || !meeting.zoom_meeting_id) {
      throw problems.notFound();
    }
    for (const invite of b.invites) {
      await this.zoomInvite(meetingRowId, meeting.zoom_meeting_id, invite, b.reason, s);
    }
    const after = await this.zoomMeetings();
    return (after.items as Json[]).find((m) => m.id === meetingRowId) ?? {};
  }

  /** Cancels the Zoom meeting through the API and records the result. */
  async zoomCancelMeeting(meetingRowId: string, raw: unknown): Promise<Json> {
    parse(z.object({ reason }).strict(), raw);
    const s = await this.zoomSetting();
    const cfg = this.zoomConfig(s);
    const all = await this.zoomMeetings();
    const meeting = (all.items as Json[]).find((m) => m.id === meetingRowId);
    if (!meeting) throw problems.notFound();
    let error: string | null = null;
    if (typeof meeting.zoom_meeting_id === 'string' && meeting.zoom_meeting_id) {
      try {
        const token = await this.zoomAccessToken(s);
        const res = await this.zoomFetch(
          `${cfg.apiBase}/v2/meetings/${encodeURIComponent(meeting.zoom_meeting_id)}`,
          { method: 'DELETE', headers: { Authorization: `Bearer ${token}` } });
        if (!res.ok && res.status !== 404) error = `provider answered ${res.status}`;
      } catch {
        error = 'provider request failed';
      }
    }
    return this.door(Prisma.sql`SELECT zoom_meeting_mark(${meetingRowId}::uuid, ${JSON.stringify({
      status: error ? 'failed' : 'cancelled', note: error ?? 'cancelled through the Zoom API',
    })}::jsonb) AS r`);
  }

  /** Shared prologue of the two per-meeting Zoom syncs: audited reason, setting, config,
   *  the local meeting row with its Zoom id, and a provider token. */
  private async zoomSyncContext(meetingRowId: string, raw: unknown) {
    const b = parse(z.object({ reason }).strict(), raw);
    const s = await this.zoomSetting();
    const cfg = this.zoomConfig(s);
    const all = await this.zoomMeetings();
    const meeting = (all.items as Json[]).find((m) => m.id === meetingRowId);
    if (!meeting || typeof meeting.zoom_meeting_id !== 'string' || !meeting.zoom_meeting_id) {
      throw problems.notFound();
    }
    const token = await this.zoomAccessToken(s);
    return { b, s, cfg, zoomMeetingId: meeting.zoom_meeting_id, token };
  }

  /** Syncs cloud recordings + transcript for one meeting into zoom_artifacts (the minutes source). */
  async zoomSyncArtifacts(meetingRowId: string, raw: unknown): Promise<Json> {
    const { b, s, cfg, zoomMeetingId, token } = await this.zoomSyncContext(meetingRowId, raw);
    const res = await this.zoomFetch(
      `${cfg.apiBase}/v2/meetings/${encodeURIComponent(zoomMeetingId)}/recordings`,
      { headers: { Authorization: `Bearer ${token}` } });
    if (!res.ok) throw new ProblemException(502, 'service_unavailable', { detail: `Zoom answered ${res.status}.` });
    const data = (await res.json()) as Json;
    const files = Array.isArray(data.recording_files) ? (data.recording_files as Json[]) : [];
    let synced = 0;
    for (const f of files) {
      const fileType = typeof f.file_type === 'string' ? f.file_type : '';
      const kind = fileType === 'TRANSCRIPT' ? 'transcript'
        : fileType === 'CHAT' ? 'chat' : 'recording';
      if (kind === 'transcript' && s.config.transcript_enabled === false) continue;
      if (kind === 'recording' && s.config.recording_enabled === false) continue;
      let transcriptText: string | undefined;
      const downloadUrl = typeof f.download_url === 'string' ? f.download_url : undefined;
      if (kind === 'transcript' && downloadUrl) {
        try {
          const dl = await this.zoomFetch(downloadUrl, { headers: { Authorization: `Bearer ${token}` } });
          if (dl.ok) transcriptText = (await dl.text()).slice(0, 200_000);
        } catch { /* the artifact row still records the file; text sync retries on the next run */ }
      }
      await this.door(Prisma.sql`SELECT zoom_artifact_record(${JSON.stringify({
        zoom_meeting_id: meetingRowId, zoom_meeting_ref: zoomMeetingId, kind,
        zoom_file_id: typeof f.id === 'string' ? f.id : undefined, file_type: fileType,
        download_url: downloadUrl, transcript_text: transcriptText, status: 'available',
        dedup_key: `zoom:${zoomMeetingId}:${typeof f.id === 'string' ? f.id : fileType}`,
        payload: { recording_type: f.recording_type, file_size: f.file_size },
      })}::jsonb, ${b.reason}::text) AS r`);
      synced += 1;
    }
    return { ok: true, synced, meeting_id: meetingRowId };
  }

  /** Syncs actual attendance (past-meeting participants) into zoom_attendance for the minutes. */
  async zoomSyncAttendance(meetingRowId: string, raw: unknown): Promise<Json> {
    const { b, cfg, zoomMeetingId, token } = await this.zoomSyncContext(meetingRowId, raw);
    const res = await this.zoomFetch(
      `${cfg.apiBase}/v2/past_meetings/${encodeURIComponent(zoomMeetingId)}/participants?page_size=300`,
      { headers: { Authorization: `Bearer ${token}` } });
    if (!res.ok) throw new ProblemException(502, 'service_unavailable', { detail: `Zoom answered ${res.status}.` });
    const data = (await res.json()) as Json;
    const participants = Array.isArray(data.participants) ? (data.participants as Json[]) : [];
    let synced = 0;
    for (const part of participants) {
      const email = typeof part.user_email === 'string' ? part.user_email : '';
      const join = typeof part.join_time === 'string' ? part.join_time : '';
      const key = String(part.id ?? part.user_id ?? `${email}:${join}`);
      await this.door(Prisma.sql`SELECT zoom_attendance_record(${JSON.stringify({
        zoom_meeting_id: meetingRowId, zoom_meeting_ref: zoomMeetingId,
        participant_key: key, email: email || undefined,
        name: typeof part.name === 'string' ? part.name : undefined,
        join_time: join || undefined,
        leave_time: typeof part.leave_time === 'string' ? part.leave_time : undefined,
        duration_seconds: typeof part.duration === 'number' ? part.duration : undefined,
        source: 'api', dedup_key: `zoom-att:${zoomMeetingId}:${key}`,
        payload: { status: part.status, registrant_id: part.registrant_id },
      })}::jsonb, ${b.reason}::text) AS r`);
      synced += 1;
    }
    return { ok: true, synced, meeting_id: meetingRowId };
  }

  /**
   * Processes the trigger queue through the framework (automatic zoom_sync worker, or the manual
   * admin endpoint as an override): create_meeting builds the Zoom meeting for
   * the queued Connect meeting; decision_link binds the decision to its Zoom meeting row. Nothing
   * queued is dropped: a transient failure is retried with backoff (5 attempts), and every
   * row ends processed or terminally failed with a note.
   */
  async zoomProcessQueue(raw: unknown, job = false): Promise<Json> {
    const b = parse(z.object({ reason }).strict(), raw);
    await this.zoomSetting(false, job);
    // Atomic claim (SKIP LOCKED): the automatic worker and the manual endpoint can race, but a
    // queued meeting/decision row is claimed by exactly one of them, so it is never sent twice.
    const claimed = await this.doorZoom(Prisma.sql`SELECT zoom_queue_claim(${50}::integer) AS r`, job);
    const queue = (claimed.items as Json[] | undefined) ?? [];
    let processed = 0;
    let failed = 0;
    let retried = 0;
    for (const q of queue) {
      try {
        if (q.kind === 'create_meeting') {
          const payload = (q.payload as Json) ?? {};
          // Queue payloads carry the database timestamptz text (+00:00 offset); normalize to
          // ISO UTC so the create schema and the provider both receive one canonical form.
          const startsMs = typeof payload.starts_at === 'string' ? Date.parse(payload.starts_at) : Number.NaN;
          const starts = Number.isFinite(startsMs) ? new Date(startsMs).toISOString() : new Date().toISOString();
          const ends = typeof payload.ends_at === 'string' ? Date.parse(payload.ends_at) : Number.NaN;
          const duration = Number.isFinite(ends)
            ? Math.max(1, Math.min(1440, Math.round((ends - Date.parse(starts)) / 60_000))) : 60;
          const made = await this.zoomCreateMeeting({
            connect_meeting_id: typeof q.connect_meeting_id === 'string' ? q.connect_meeting_id : undefined, entity_type: 'meeting',
            local_id: typeof q.connect_meeting_id === 'string' ? q.connect_meeting_id : undefined, topic: String(payload.topic ?? 'Meeting'),
            agenda: String(payload.agenda ?? ''), starts_at: starts, duration_minutes: duration,
            invites: [],
            dedup_key: typeof q.connect_meeting_id === 'string' && q.connect_meeting_id
              ? `connect:${q.connect_meeting_id}` : `queue:${String(q.id)}`,
            reason: b.reason,
          }, job);
          if (made.status === 'failed' || made.status === 'creating') {
            throw new Error(made.status === 'creating' ? 'create in progress elsewhere'
              : `create failed: ${String(made.note ?? 'unknown')}`);
          }
        } else if (q.kind === 'decision_link') {
          // Write the link row (one per decision), bound to the Zoom meeting when it exists.
          // Steering-committee decisions never reach this queue: bridge E (#4050) owns them
          // through the outbound steering_decision event; the enqueue trigger skips them.
          await this.doorZoom(Prisma.sql`SELECT zoom_decision_link(${JSON.stringify({
            decision_id: q.decision_id, connect_meeting_id: q.connect_meeting_id,
            dedup_key: typeof q.dedup_key === 'string' ? q.dedup_key : `decision:${String(q.decision_id ?? q.id)}`,
            payload: q.payload ?? {},
          })}::jsonb, ${b.reason}::text) AS r`, job);
        }
        await this.doorZoom(Prisma.sql`SELECT zoom_queue_mark(${String(q.id)}::uuid, ${'processed'}::text,
          ${q.kind === 'decision_link' ? 'decision linked to its Connect/Zoom meeting through the framework' : 'Zoom meeting created'}::text) AS r`, job);
        processed += 1;
      } catch (e) {
        // Transient failure: the mark requeues with backoff (5 attempts), never drops the row.
        const marked = await this.doorZoom(Prisma.sql`SELECT zoom_queue_mark(${String(q.id)}::uuid, ${'failed'}::text,
          ${`processing failed; retry scheduled: ${e instanceof Error ? e.message : 'unknown'}`.slice(0, 500)}::text) AS r`, job);
        if (marked.retry_scheduled === true) retried += 1; else failed += 1;
      }
    }
    return { ok: true, processed, failed, retried, total: queue.length };
  }

  /** Verifies Zoom's webhook signature and answers the endpoint.url_validation challenge. */
  async zoomWebhook(signature: string | undefined, timestamp: string | undefined,
    rawBody: Buffer | undefined, body: Json, ip: string | null): Promise<Json> {
    const wait = await this.limiter.hit(`ext-webhook:zoom:ip:${ip ?? 'unknown'}`, PUBLIC_LIMIT);
    if (wait) throw problems.rateLimited(wait);
    const s = await this.setting('zoom', true);
    const env = s.secret ? this.secretEnvelope(s.secret) : {};
    const token = typeof env.webhook_secret_token === 'string' ? env.webhook_secret_token : '';
    if (!s.enabled || !token) throw problems.unauthenticated('This integration is off.');
    const event = typeof body.event === 'string' ? body.event : '';
    const payload = (body.payload as Json | undefined) ?? {};
    if (event === 'endpoint.url_validation') {
      const plain = typeof payload.plainToken === 'string' ? payload.plainToken : '';
      if (!plain) throw problems.validation([{ path: '/payload/plainToken', code: 'invalid', message: 'plainToken is required.' }]);
      return {
        plainToken: plain,
        encryptedToken: createHmac('sha256', token).update(plain).digest('hex'),
      };
    }
    const ts = Number(timestamp ?? '');
    if (!Number.isFinite(ts) || Math.abs(Date.now() / 1000 - ts) > 300) {
      throw problems.unauthenticated('The webhook timestamp is stale.');
    }
    const expected = `v0=${createHmac('sha256', token)
      .update(`v0:${timestamp}:${(rawBody ?? Buffer.alloc(0)).toString('utf8')}`).digest('hex')}`;
    const given = (signature ?? '').trim();
    const ok = given.length === expected.length
      && timingSafeEqual(Buffer.from(given), Buffer.from(expected));
    if (!ok) throw problems.unauthenticated('The webhook signature does not match.');
    if (event === 'app_deauthorized') {
      this.zoomTokenCache = null;
      return this.doorJob(Prisma.sql`SELECT zoom_deauthorized(${'Zoom app deauthorized webhook.'}::text) AS r`, 'zoom_inbound');
    }
    const obj = (payload.object as Json | undefined) ?? {};
    const ref = typeof obj.id === 'number' || typeof obj.id === 'string' ? String(obj.id) : null;
    const recorded = await this.doorJob(Prisma.sql`SELECT zoom_event_inbound(${JSON.stringify({
      event_type: event || 'unknown', zoom_meeting_ref: ref,
      dedup_key: createHash('sha256').update(rawBody ?? Buffer.alloc(0)).digest('hex'),
      payload: body,
    })}::jsonb) AS r`, 'zoom_inbound');
    if (event === 'recording.completed' && Array.isArray(obj.recording_files)) {
      for (const f of obj.recording_files as Json[]) {
        const fileType = typeof f.file_type === 'string' ? f.file_type : '';
        const kind = fileType === 'TRANSCRIPT' ? 'transcript'
          : fileType === 'CHAT' ? 'chat' : 'recording';
        await this.doorJob(Prisma.sql`SELECT zoom_artifact_record(${JSON.stringify({
          zoom_meeting_ref: ref, kind,
          zoom_file_id: typeof f.id === 'string' ? f.id : undefined, file_type: fileType,
          download_url: typeof f.download_url === 'string' ? f.download_url : undefined,
          status: 'available',
          dedup_key: `zoom:${ref ?? 'unknown'}:${typeof f.id === 'string' ? f.id : fileType}`,
          payload: { recording_type: f.recording_type, file_size: f.file_size },
        })}::jsonb, ${'Zoom recording webhook.'}::text) AS r`, 'zoom_inbound');
      }
    }
    if ((event === 'meeting.participant_joined' || event === 'meeting.participant_left')
      && obj.participant && typeof obj.participant === 'object') {
      const part = obj.participant as Json;
      const email = typeof part.email === 'string' ? part.email : '';
      const when = typeof part.join_time === 'string' ? part.join_time
        : typeof part.leave_time === 'string' ? part.leave_time : '';
      const key = String(part.user_id ?? part.id ?? `${email}:${when}`);
      await this.doorJob(Prisma.sql`SELECT zoom_attendance_record(${JSON.stringify({
        zoom_meeting_ref: ref, participant_key: key, email: email || undefined,
        name: typeof part.user_name === 'string' ? part.user_name : undefined,
        join_time: typeof part.join_time === 'string' ? part.join_time : undefined,
        leave_time: typeof part.leave_time === 'string' ? part.leave_time : undefined,
        source: 'webhook', dedup_key: `zoom-att-wh:${ref ?? 'unknown'}:${key}:${event}:${when}`,
        payload: { event },
      })}::jsonb, ${'Zoom participant webhook.'}::text) AS r`, 'zoom_inbound');
    }
    return recorded;
  }

  // ---- Google Meet (migration 99989): real conference creation, admin-activated ----
  private meetTokenCache: { token: string; until: number } | null = null;

  private async googleMeetToken(config: Json, env: Json): Promise<string> {
    if (this.meetTokenCache && this.meetTokenCache.until > Date.now()) return this.meetTokenCache.token;
    const res = await this.pinnedFetch(GOOGLE_MEET_HOSTS.token, {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: googleMeetTokenBody(config, env),
    });
    const body = (await res.json().catch(() => ({}))) as Json;
    if (!res.ok || typeof body.access_token !== 'string' || !body.access_token) {
      throw new ProblemException(502, 'service_unavailable', { detail: `Google Meet token request failed: provider answered ${res.status}.` });
    }
    const ttl = typeof body.expires_in === 'number' ? body.expires_in : 3600;
    this.meetTokenCache = { token: body.access_token, until: Date.now() + Math.max(60, ttl - 60) * 1000 };
    // Automatic OAuth token renewal (99979): when Google rotates the refresh
    // token, reseal it into the vault envelope so the connection never dies
    // on a stale token and the admin never re-enters anything.
    if (typeof body.refresh_token === 'string' && body.refresh_token
      && body.refresh_token !== env.refresh_token) {
      const rotated = JSON.stringify({ client_secret: env.client_secret, refresh_token: body.refresh_token });
      const enc = makeVault(this.config.fileEnc, this.encKey()).encrypt('google_meet', rotated);
      const cur = await this.setting('google_meet').catch(() => null);
      if (cur) {
        await this.door(Prisma.sql`SELECT ext_setting_save(${'google_meet'}::text,
          ${cur.enabled}::boolean, ${JSON.stringify(cur.config)}::jsonb, ${enc}::text,
          ${false}::boolean, ${'Google Meet refresh token rotated automatically.'}::text) AS r`)
          .catch(() => undefined);
      }
    }
    return body.access_token;
  }

  /** Connection test before/after activation; every result is recorded, pass or fail. */
  async googleMeetTestConnection(raw: unknown): Promise<Json> {
    const b = parse(z.object({ reason }).strict(), raw);
    const s = await this.setting('google_meet');
    const env = s.secret ? this.secretEnvelope(s.secret) : {};
    const missing = googleMeetMissing(s.config, env);
    let ok = false; let detail: Json = { missing };
    if (!missing.length) {
      try {
        const token = await this.googleMeetToken(s.config, env);
        const cal = encodeURIComponent(String(s.config.calendar_id ?? 'primary'));
        const res = await this.pinnedFetch(`${GOOGLE_MEET_HOSTS.calendar}/calendars/${cal}`,
          { headers: { Authorization: `Bearer ${token}` } });
        ok = res.ok;
        detail = { missing, calendar_status: res.status };
      } catch (e) {
        detail = { missing, error: e instanceof Error ? e.message : 'provider request failed' };
      }
    }
    await this.door(Prisma.sql`SELECT google_meet_connection_record(${JSON.stringify({ ok, detail })}::jsonb, ${b.reason}::text) AS r`);
    const checks = [
      { name: 'settings_complete', ok: missing.length === 0, detail: missing.join(', ') || 'complete' },
      { name: 'oauth_token', ok, detail: ok ? 'refresh token accepted' : 'token/calendar request failed' },
      { name: 'calendar', ok, detail: ok ? String(s.config.calendar_id ?? 'primary') : 'calendar not reachable' },
    ];
    const smoke = await this.recordSmoke('google_meet', checks, b.reason);
    if (ok) await this.touchConnectorSeen('google_meet');
    return { ok, missing, enabled: s.enabled, checks, smoke,
      expiry: expiryState(typeof s.config.secret_expires_at === 'string' ? s.config.secret_expires_at : null) };
  }

  private async googleMeetCall(meetingId: string, raw: unknown, mode: 'create' | 'update' | 'cancel'): Promise<Json> {
    const b = parse(z.object({ reason }).strict(), raw);
    parse(z.string().uuid(), meetingId);
    const s = await this.setting('google_meet');
    if (!s.enabled || !s.secret) {
      throw new ProblemException(403, 'action_forbidden', { detail: 'Google Meet is off. A System Admin enables it in Settings first.' });
    }
    const env = this.secretEnvelope(s.secret);
    const begun = await this.door(Prisma.sql`SELECT google_meet_meeting_begin(${meetingId}::uuid, ${b.reason}::text) AS r`);
    const link = (begun.link as Json) ?? {};
    const meeting = (begun.meeting as Json) ?? {};
    const participants = (begun.participants as Json[]) ?? [];
    const mark = (payload: Json) => this.door(Prisma.sql`SELECT google_meet_meeting_mark(${meetingId}::uuid, ${JSON.stringify(payload)}::jsonb, ${b.reason}::text) AS r`);
    try {
      const token = await this.googleMeetToken(s.config, env);
      const send = googleMeetSendUpdates(s.config);
      const eventId = typeof link.google_event_id === 'string' && link.google_event_id ? link.google_event_id : null;
      if (mode === 'cancel') {
        if (eventId) {
          const res = await this.pinnedFetch(`${googleMeetCalendarPath(s.config, eventId)}?sendUpdates=${send}`,
            { method: 'DELETE', headers: { Authorization: `Bearer ${token}` } });
          if (!res.ok && res.status !== 404 && res.status !== 410) {
            return mark({ status: 'failed', error: `provider answered ${res.status}` });
          }
        }
        return mark({ status: 'cancelled' });
      }
      const event = buildGoogleMeetEvent(s.config, meeting, participants);
      const isUpdate = mode === 'update' && eventId;
      if (isUpdate) delete (event as Json).conferenceData;
      const url = `${googleMeetCalendarPath(s.config, isUpdate ? eventId : undefined)}?conferenceDataVersion=1&sendUpdates=${send}`;
      const res = await this.pinnedFetch(url, {
        method: isUpdate ? 'PATCH' : 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(event),
      });
      const body = (await res.json().catch(() => ({}))) as Json;
      if (!res.ok) return mark({ status: 'failed', error: `provider answered ${res.status}` });
      const parsed = parseGoogleMeetEvent(body);
      if (!parsed) return mark({ status: 'failed', error: 'provider returned no Meet conference' });
      return mark({ status: 'created', google_event_id: parsed.event_id, meet_code: parsed.meet_code, join_url: parsed.join_url });
    } catch (e) {
      return mark({ status: 'failed', error: e instanceof Error ? e.message : 'provider request failed' });
    }
  }

  async googleMeetMeetingCreate(meetingId: string, raw: unknown): Promise<Json> { return this.googleMeetCall(meetingId, raw, 'create'); }
  async googleMeetMeetingUpdate(meetingId: string, raw: unknown): Promise<Json> { return this.googleMeetCall(meetingId, raw, 'update'); }
  async googleMeetMeetingCancel(meetingId: string, raw: unknown): Promise<Json> { return this.googleMeetCall(meetingId, raw, 'cancel'); }

  /** Start Google OAuth connect (99979): authorize URL with a signed,
   *  expiring state; the callback seals the refresh token in the vault. */
  async googleMeetOauthStart(raw: unknown): Promise<Json> {
    const b = parse(z.object({ redirect_uri: httpsUrl, reason }).strict(), raw);
    const s = await this.setting('google_meet');
    if (typeof s.config.client_id !== 'string' || !s.config.client_id) {
      throw problems.validation([{ path: '/config/client_id', code: 'invalid',
        message: 'Save the Google OAuth client_id first, then connect the account.' }]);
    }
    const env = s.secret ? this.secretEnvelope(s.secret) : {};
    if (!env.client_secret) {
      throw problems.validation([{ path: '/secret/client_secret', code: 'invalid',
        message: 'Save the Google OAuth client_secret first, then connect the account.' }]);
    }
    const exp = Date.now() + 600_000;
    const sig = createHmac('sha256', String(env.client_secret))
      .update(`google-meet-oauth:${exp}:${b.redirect_uri}`).digest('hex');
    const state = `${exp}.${sig}`;
    const q = new URLSearchParams({
      client_id: String(s.config.client_id), redirect_uri: b.redirect_uri,
      response_type: 'code', access_type: 'offline', prompt: 'consent',
      scope: 'https://www.googleapis.com/auth/calendar.events', state,
    });
    return { authorize_url: `https://accounts.google.com/o/oauth2/v2/auth?${q.toString()}` };
  }

  /** Public OAuth callback: verify the signed state, exchange the code and
   *  seal {client_secret, refresh_token} — activation is then one toggle. */
  async googleMeetOauthCallback(query: { code?: string; state?: string; redirect_uri?: string },
    ip: string | null): Promise<Json> {
    const wait = await this.limiter.hit(`google-meet-oauth:ip:${ip ?? 'unknown'}`, PUBLIC_LIMIT);
    if (wait) throw problems.rateLimited(wait);
    if (!query.code || !query.state || !query.redirect_uri) throw problems.validation([
      { path: '/code', code: 'invalid', message: 'code, state and redirect_uri are required.' }]);
    const s = await this.setting('google_meet', true);
    const env = s.secret ? this.secretEnvelope(s.secret) : {};
    const [expText, sig] = query.state.split('.');
    const exp = Number(expText);
    const expected = createHmac('sha256', String(env.client_secret ?? ''))
      .update(`google-meet-oauth:${exp}:${query.redirect_uri}`).digest('hex');
    if (!Number.isFinite(exp) || exp < Date.now() || !sig
      || sig.length !== expected.length
      || !timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) {
      throw problems.unauthenticated('The OAuth state is invalid or expired. Start the connection again.');
    }
    const res = await this.pinnedFetch(GOOGLE_MEET_HOSTS.token, {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'authorization_code', code: query.code,
        client_id: String(s.config.client_id ?? ''),
        client_secret: String(env.client_secret ?? ''),
        redirect_uri: query.redirect_uri,
      }).toString(),
    });
    const body = (await res.json().catch(() => ({}))) as Json;
    if (!res.ok || typeof body.refresh_token !== 'string' || !body.refresh_token) {
      throw new ProblemException(502, 'service_unavailable',
        { detail: `Google OAuth answered ${res.status} without a refresh token.` });
    }
    const sealed = JSON.stringify({ client_secret: env.client_secret, refresh_token: body.refresh_token });
    const enc = makeVault(this.config.fileEnc, this.encKey()).encrypt('google_meet', sealed);
    this.meetTokenCache = null;
    return this.doorJob(Prisma.sql`SELECT google_meet_oauth_save(${enc}::text,
      ${'Google Meet account connected via OAuth.'}::text) AS r`, 'ext_verify');
  }

  /** Import/sync Meet links + attendance (99979): list calendar events in the
   *  admin-set window, keep those carrying a Meet conference, upsert each with
   *  its attendance (response status per attendee). */
  async googleMeetSync(raw: unknown): Promise<Json> {
    const b = parse(z.object({ reason }).strict(), raw);
    const s = await this.setting('google_meet');
    if (!s.enabled || !s.secret) {
      throw new ProblemException(403, 'action_forbidden',
        { detail: 'Google Meet is off. A System Admin enables it in Settings first.' });
    }
    const env = this.secretEnvelope(s.secret);
    const token = await this.googleMeetToken(s.config, env);
    const days = typeof s.config.import_window_days === 'number' ? s.config.import_window_days : 30;
    const timeMin = new Date(Date.now() - days * 86_400_000).toISOString();
    const timeMax = new Date(Date.now() + days * 86_400_000).toISOString();
    const cal = encodeURIComponent(String(s.config.calendar_id ?? 'primary'));
    const url = `${GOOGLE_MEET_HOSTS.calendar}/calendars/${cal}/events`
      + `?conferenceDataVersion=1&singleEvents=true&orderBy=startTime&maxResults=250`
      + `&timeMin=${encodeURIComponent(timeMin)}&timeMax=${encodeURIComponent(timeMax)}`;
    const res = await this.pinnedFetch(url, { headers: { Authorization: `Bearer ${token}` } });
    const body = (await res.json().catch(() => ({}))) as Json;
    if (!res.ok) throw new ProblemException(502, 'service_unavailable',
      { detail: `Google Calendar answered ${res.status}.` });
    const items = Array.isArray(body.items) ? body.items as Json[] : [];
    let imported = 0;
    for (const ev of items) {
      const parsed = parseGoogleMeetEvent(ev);
      if (!parsed || !parsed.event_id) continue;
      const attendees = Array.isArray(ev.attendees) ? ev.attendees as Json[] : [];
      const attendance = s.config.sync_attendance === false ? [] : attendees.map((a) => ({
        email: typeof a.email === 'string' ? a.email : null,
        name: typeof a.displayName === 'string' ? a.displayName : null,
        response_status: typeof a.responseStatus === 'string' ? a.responseStatus : 'needsAction',
        organizer: a.organizer === true,
      }));
      const start = (ev.start as Json | undefined) ?? {};
      const end = (ev.end as Json | undefined) ?? {};
      const organizer = (ev.organizer as Json | undefined) ?? {};
      await this.door(Prisma.sql`SELECT google_meet_import_upsert(${JSON.stringify({
        google_event_id: parsed.event_id, meet_code: parsed.meet_code,
        join_url: parsed.join_url,
        summary: typeof ev.summary === 'string' ? ev.summary : null,
        starts_at: typeof start.dateTime === 'string' ? start.dateTime : null,
        ends_at: typeof end.dateTime === 'string' ? end.dateTime : null,
        organizer_email: typeof organizer.email === 'string' ? organizer.email : null,
        attendance, payload: { status: ev.status ?? null },
      })}::jsonb, ${b.reason}::text) AS r`);
      imported += 1;
    }
    const list = await this.door(Prisma.sql`SELECT google_meet_imported_json() AS r`);
    return { ok: true, imported, scanned: items.length, items: list.items ?? [] };
  }

  async googleMeetImported(): Promise<Json> {
    return this.door(Prisma.sql`SELECT google_meet_imported_json() AS r`);
  }

  async googleMeetMeetingGet(meetingId: string): Promise<Json> {
    parse(z.string().uuid(), meetingId);
    return this.door(Prisma.sql`SELECT google_meet_meeting_get(${meetingId}::uuid) AS r`);
  }

  // ---- Release management (FT-43) ----
  /**
   * Release publishing (activation card 11): when the release integration is
   * enabled, marking a release released actually publishes it to the
   * admin-configured endpoint (base_url + push_path, default /releases) with
   * the sealed secret as bearer, over the pinned transport the outbound
   * webhooks use (resolve once, public addresses only, no redirects).
   * Fail-closed: a provider refusal or failure keeps
   * the release unreleased (nothing is saved), and neither the secret nor the
   * provider body is echoed. Disabled means internal release management
   * only, with no external call, and so does the enabled-by-default card
   * before an admin enters an endpoint or a secret; a half-entered card
   * (only one of base_url/secret) fails closed. When notify_on is set it must include
   * release_published for the external publish to fire. Like e-signature and
   * team chat in this service, the external publish is admin-operated: the
   * setting read enforces the integration right in the database.
   */
  private async publishRelease(
    b: { name: string; version_label: string; status: string; target_date?: string; notes: string },
    id?: string,
  ): Promise<void> {
    if (b.status !== 'released') return;
    const s = await this.setting('release');
    if (!s.enabled) return;
    const notifyOn = s.config.notify_on as string[] | undefined;
    if (notifyOn && notifyOn.length > 0 && !notifyOn.includes('release_published')) return;
    // Enabled by default with neither endpoint nor secret is the internal
    // release register, not an armed external publish.
    if (!s.secret && typeof s.config.base_url !== 'string') return;
    if (!s.secret || typeof s.config.base_url !== 'string') {
      throw new ProblemException(403, 'action_forbidden', {
        detail: 'Release publishing is on but not fully configured. A System Admin completes it in Settings first.',
      });
    }
    const url = `${s.config.base_url.replace(/\/$/, '')}${(s.config.push_path as string) ?? '/releases'}`;
    const resolved = await resolveWebhookUrl(url);
    if ('error' in resolved) {
      throw problems.validation([{ path: '/config/base_url', code: 'invalid', message: `Release provider URL refused: ${resolved.error}` }]);
    }
    let status: number;
    try {
      status = await this.releaseTransport(resolved.target, s.secret, JSON.stringify({
        event_type: 'release_published', id: id ?? null, name: b.name,
        version_label: b.version_label, status: b.status,
        target_date: b.target_date ?? null, notes: b.notes,
        system_name: (s.config.system_name as string) ?? null,
      }));
    } catch {
      throw problems.validation([{
        path: '/status', code: 'invalid',
        message: 'Release provider could not be reached; the release was not marked released.',
      }]);
    }
    if (status < 200 || status >= 300) {
      throw problems.validation([{
        path: '/status', code: 'invalid',
        message: `Release provider answered ${status}; the release was not marked released.`,
      }]);
    }
  }

  async listReleases(): Promise<Json> {
    return this.door(Prisma.sql`SELECT releases_json() AS r`);
  }

  async releaseHub(): Promise<Json> {
    return this.door(Prisma.sql`SELECT release_hub_json() AS r`);
  }

  async createRelease(raw: unknown): Promise<Json> {
    const b = parse(releaseBody, raw);
    await this.publishRelease(b);
    return this.door(Prisma.sql`SELECT release_save(${JSON.stringify(b)}::jsonb, ${b.reason}::text) AS r`);
  }

  async updateRelease(id: string, raw: unknown): Promise<Json> {
    parse(z.string().uuid(), id);
    const b = parse(releaseBody, raw);
    await this.publishRelease(b, id);
    return this.door(Prisma.sql`SELECT release_save(${JSON.stringify({ ...b, id })}::jsonb, ${b.reason}::text) AS r`);
  }

  async saveReleaseItem(id: string, raw: unknown): Promise<Json> {
    parse(z.string().uuid(), id);
    const b = parse(releaseItemBody, raw);
    const payload = { ...b, release_id: id };
    return this.door(Prisma.sql`SELECT release_item_save(${JSON.stringify(payload)}::jsonb, ${b.reason}::text) AS r`);
  }
}


