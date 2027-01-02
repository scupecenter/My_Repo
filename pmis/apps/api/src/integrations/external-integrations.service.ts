import { Inject, Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { unifiedScheduler } from '../jobs/unified-scheduler';
import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { createHash, createHmac, createPrivateKey, hkdfSync, randomBytes, randomUUID, sign as cryptoSign, timingSafeEqual } from 'node:crypto';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { RateLimiter } from '../auth/rate-limiter';
import { decryptSecret, encryptSecret } from '../common/totp';
import { makeVault } from './framework/secret-vault'; // 9991: one vault for every connector secret (own line)
import { adoptedConfigShape } from './framework/integration-framework.service';
import { runDbDoor } from '../platform/db-door';
import { mapDbError } from '../common/db-errors';
import { ProblemException, problems } from '../common/problem';
import { parse } from '../common/zod';
import { APP_CONFIG, AppConfig } from '../config/config';
import { integrationEncKeys } from '../config/enc-keys';
import { DbService } from '../db/db.service';
import { applyContext, jobContext } from '../common/context';
import { StorageService } from '../documents/storage.service';
import {
  buildOcspRequest, buildTimestampRequest, ESIGN_ASSURANCE_LEVELS, ESIGN_REQUIREMENTS,
  ESIGN_ROUTING_MODES, ESIGN_SCOPE_KINDS, ESIGN_SIGNER_STATES, esignActiveSignerSeqs,
  esignDeclineCloses, esignDigitallySigned, esignJourneyStage, esignQuorumReached,
  parseCrl, parseOcspResponse, parsePemCertificates,
  parsePemCertificatesChecked, parseTimestampResponse, runTrustEngineSelfTest,
  verifyCadesAttached, verifyCertificateChain, verifyPadesSignature,
  type EsignSignerProgress,
} from '../engines/document-esign';
import { DEFAULT_DISPLAY_NAME } from '../common/system-identifier';
import { checkWebhookUrl, requestPinnedHttps, requestPinnedHttpsBody, resolveWebhookUrl, retryAfterOf, type ResolvedWebhookUrl } from './pinned-https';
import { adaptiveBackoffSeconds } from './self-healing/suppression';
import { scimFilterUserName } from '../common/scim-filter';
import { buildGoogleMeetEvent, googleMeetCalendarPath, googleMeetMissing, googleMeetSendUpdates, googleMeetTokenBody, parseGoogleMeetEvent, GOOGLE_MEET_HOSTS } from './google-meet'; // 99989
import { erpAuthFromConfig, erpAuthHeaders, erpEffectiveMapping, erpLimitParam, erpProviderFromConfig, erpReadMethod, erpReadPath, type ErpAuthType, type ErpFieldMapping, type ErpProvider, type ErpReadMethod } from '../common/erp-providers';
import { JobRunsService } from '../jobs/job-runs.service';
import { erpNativeConfig, isNativeErpProvider, type ErpNativeConfig } from '../common/erp-native-adapters';
import { pushNativeErpPayload } from './erp-native-client';
import { gated } from '../jobs/job-gate';
import {
  ADOBE_SIGN_DEFAULT_BASE, ADOBE_SIGN_EVENTS, ADOBE_STATUS_MAP, ESIGN_PROVIDERS,
  adobeAgreementPayload, adobePage,
  applyFieldMapping, esignActivationProof, esignActivationProofValid,
  esignOperationKey, esignRetryDecision,
  normalizeAdobeWebhook, redactEsignPayload, reverseFieldMapping,
  withoutEsignActivationProof, ESIGN_ACTIVATION_PROOF_KEY,
  ESIGN_ACTIVATION_PROOF_TTL_MS,
} from './esign-provider';
export {
  esignActivationProof, ESIGN_ACTIVATION_PROOF_KEY, ESIGN_ACTIVATION_PROOF_TTL_MS,
} from './esign-provider';
import { connectorTemplate, evaluateSmokeGate, expiryState } from './framework/connector-templates'; // 99979
import { pmoConnectorSeenKey } from '../automation-tower/engine-adapters';

type Json = Record<string, unknown>;
const EXT_KINDS = ['scim', 'esign', 'erp', 'jira', 'release', 'teams', 'slack', 'zoom', 'google_meet', 'sharepoint', 'onedrive'] as const;
/** Kinds whose sealed secret is a JSON envelope entered part by part in Settings. */
const ENVELOPE_SECRET_KEYS: Partial<Record<ExtKind, string[]>> = {
  jira: ['api_token', 'webhook_secret'],
  slack: ['webhook_url', 'bot_token', 'signing_secret', 'client_secret'],
  zoom: ['client_secret', 'webhook_secret_token'],
};
export type ExtKind = (typeof EXT_KINDS)[number];
/** Connector registrations live in the one framework registry
 *  (framework/connector-templates.ts: jira, teams and erp templates, #3862).
 *  This carrier adds the Jira implementation, the Teams kind+config (the
 *  owner engine delivers), and the ERP company_code gate + scheduled sync
 *  tick over the shared sync_links/outbox doors. Slack (9615), Calendar
 *  (9621) and schedule sync (9622) are not registered here: their full
 *  implementations live in carrier #3886, so this carrier carries no duplicate. */

/** One scheduled-sync pass for one system (migration 96311). */
export interface ExtSyncTickResult {
  system: 'erp' | 'jira';
  /** Links due this pass (at most SYNC_TICK_MAX_LINKS). */
  due: number;
  pushed: number;
  failed: number;
  /** Why the pass did nothing, when it did nothing: off | no_interval | not_configured | error. */
  skipped: 'off' | 'no_interval' | 'not_configured' | 'error' | null;
}

/**
 * FT-34 audit gap #2 (migration 96311): the scheduled sync tick, every minute. A pass only pushes the links whose
 * last successful push is older than the integration's sync_interval_minutes (5-1440, set by the System Admin
 * with the toggle). No interval configured means nothing is scheduled; the integration stays off by default.
 */
const SYNC_TICK_MS = 60_000;
/** At most this many due links per system per pass; the next minute's pass picks up the rest. */
const SYNC_TICK_MAX_LINKS = 50;

/**
 * INT-01: `jira` is the stored kind (ext_integration_kinds, migration 9999996).
 * `tracker` was a short-lived rename in the superseded 9612; it is accepted as an
 * input alias only and normalized to `jira` before anything is stored or sent.
 */
const LEGACY_EXT_KIND_ALIASES = { tracker: 'jira' } as const;

const reason = z.string().trim().min(3).max(1000);
const httpsUrl = z.string().trim().max(500).refine((v) => /^https:\/\/[^/\s]+/.test(v), 'An https URL.');
const configSchema = z.object({
  base_url: httpsUrl.optional(),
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
  // Adobe Acrobat Sign native (package 48) + the shared connector contract:
  // field mapping (local -> provider, custom_* first-class), conflict policy,
  // cursor pagination bounds and retry/backoff/dead-letter bounds. All data
  // entered in Settings; the OAuth client secret / access token stays sealed.
  esign_field_mapping: z.record(
    z.string().trim().regex(/^[A-Za-z][A-Za-z0-9_.-]{0,119}$/)
      .refine((v) => !['__proto__', 'constructor', 'prototype'].includes(v)),
    z.string().trim().regex(/^[A-Za-z][A-Za-z0-9_.-]{0,119}$/)
      .refine((v) => !['__proto__', 'constructor', 'prototype'].includes(v)),
  ).refine((m) => Object.keys(m).length <= 100).optional(),
  esign_conflict_policy: z.enum(['manual', 'external_wins', 'local_wins']).optional(),
  // Page size only: pagination itself is unbounded (cursor until exhausted).
  esign_page_size: z.number().int().min(1).max(1000).optional(),
  esign_retry_max: z.number().int().min(1).max(10).optional(),
  esign_retry_base_seconds: z.number().int().min(1).max(3600).optional(),
  esign_adobe_api_user: z.string().trim().email().max(320).optional(),
  esign_adobe_group_id: z.string().trim().min(1).max(200).optional(),
  esign_adobe_library_document_id: z.string().trim().min(1).max(512).optional(),
  esign_adobe_workflow_id: z.string().trim().min(1).max(512).optional(),
  esign_adobe_signature_type: z.enum(['ESIGN', 'WRITTEN']).optional(),
  esign_adobe_locale: z.string().trim().regex(/^[a-z]{2}(_[A-Z]{2})?$/).max(10).optional(),
  esign_adobe_client_id: z.string().trim().min(1).max(200).optional(),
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
  workspace_name: z.string().trim().min(1).max(200).optional(),
  test_path: z.string().trim().regex(/^\/[A-Za-z0-9/_?=&.-]{0,300}$/).optional(),
  // Jira (FT-42, migration 9625): local entity_type -> Jira issue type, and local status -> Jira status.
  // Empty maps mean the provider default; unmapped values pass through unchanged. The other sync
  // fields (provider, project_key, direction, conflict_policy, sync_interval_minutes, push_path)
  // come from adoptedConfigShape below, the one shared shape.
  issue_type_map: z.partialRecord(z.enum(['task', 'record', 'site', 'contractor', 'invoice', 'document']),
    z.string().trim().min(1).max(100)).refine((m) => Object.keys(m).length <= 6).optional(),
  status_map: z.record(z.string().trim().min(1).max(100),
    z.string().trim().min(1).max(100)).refine((m) => Object.keys(m).length <= 50).optional(),
  // Jira native webhook (REST API v3): the public callback this system exposes, the
  // provider events to register for, and the JQL filter; the webhook secret lives in
  // the sealed envelope {api_token, webhook_secret}. auth_email switches REST auth
  // from Bearer (PAT) to Basic email:api_token (Jira Cloud).
  auth_email: z.string().trim().email().max(320).optional(),
  webhook_enabled: z.boolean().optional(),
  webhook_url: httpsUrl.optional(),
  webhook_events: z.array(z.enum(['jira:issue_created', 'jira:issue_updated', 'jira:issue_deleted', 'comment_created', 'comment_updated', 'comment_deleted', 'issuelink_created', 'issuelink_deleted', 'worklog_created', 'worklog_updated', 'worklog_deleted'])).max(11).optional(),
  webhook_jql: z.string().trim().min(1).max(1000).optional(),
  erp_provider: z.enum(['sap', 'oracle', 'dynamics', 'odoo', 'generic']).optional(),
  max_items_per_run: z.number().int().min(1).max(500).optional(),
  // ERP direct activation for any ERP (FT-34): the read path/method/limit parameter, the response
  // field mapping (dotted paths, never a prototype walk) and the auth presentation. All optional;
  // unset keeps the original contract (GET /api/v1/items?limit=N, legacy field names, Bearer).
  read_path: z.string().trim().regex(/^\/[A-Za-z0-9/_-]{0,200}$/).optional(),
  read_method: z.enum(['GET', 'POST']).optional(),
  read_limit_param: z.string().trim().regex(/^[A-Za-z][A-Za-z0-9_-]{0,40}$/).optional(),
  items_path: z.string().trim().regex(/^(?!.*(?:^|\.)(?:__proto__|constructor|prototype)(?:\.|$))[A-Za-z0-9_-]+(\.[A-Za-z0-9_-]+){0,7}$/).optional(),
  field_item_code: z.string().trim().regex(/^(?!.*(?:^|\.)(?:__proto__|constructor|prototype)(?:\.|$))[A-Za-z0-9_-]+(\.[A-Za-z0-9_-]+){0,7}$/).optional(),
  field_name: z.string().trim().regex(/^(?!.*(?:^|\.)(?:__proto__|constructor|prototype)(?:\.|$))[A-Za-z0-9_-]+(\.[A-Za-z0-9_-]+){0,7}$/).optional(),
  field_unit: z.string().trim().regex(/^(?!.*(?:^|\.)(?:__proto__|constructor|prototype)(?:\.|$))[A-Za-z0-9_-]+(\.[A-Za-z0-9_-]+){0,7}$/).optional(),
  field_quantity_on_hand: z.string().trim().regex(/^(?!.*(?:^|\.)(?:__proto__|constructor|prototype)(?:\.|$))[A-Za-z0-9_-]+(\.[A-Za-z0-9_-]+){0,7}$/).optional(),
  field_erp_updated_at: z.string().trim().regex(/^(?!.*(?:^|\.)(?:__proto__|constructor|prototype)(?:\.|$))[A-Za-z0-9_-]+(\.[A-Za-z0-9_-]+){0,7}$/).optional(),
  auth_type: z.enum(['bearer', 'api_key', 'basic', 'none']).optional(),
  auth_header: z.string().trim().regex(/^[!#$%&'*+\-.^_`|~0-9A-Za-z]{1,64}$/)
    .refine((v) => !['host', 'content-length', 'content-type', 'connection', 'transfer-encoding', 'cookie', 'authorization', 'accept', 'user-agent', 'expect', 'te', 'trailer', 'upgrade'].includes(v.toLowerCase()), 'A plain credential header name.').optional(),
  auth_prefix: z.string().trim().regex(/^[A-Za-z0-9][A-Za-z0-9 _.-]{0,29}$/).optional(),
  // Native ERP adapters: SAP S/4HANA OData + Oracle Fusion REST settings from the
  // same screen. Unset keeps the provider defaults (API_PRODUCT_SRV/A_Product,
  // fscmRestApi 11.13.18.05/itemsV2); the secret stays in the sealed slot.
  sync_mode: z.enum(['full', 'delta']).optional(),
  sap_client: z.string().trim().regex(/^[0-9]{3}$/).optional(),
  sap_language: z.string().trim().regex(/^[A-Za-z]{2}(-[A-Za-z]{2})?$/).optional(),
  sap_odata_version: z.enum(['v2', 'v4']).optional(),
  sap_service_path: z.string().trim().regex(/^\/[A-Za-z0-9/_.-]{0,300}$/).optional(),
  sap_entity_set: z.string().trim().regex(/^[A-Za-z][A-Za-z0-9_]{0,80}$/).optional(),
  oracle_api_version: z.string().trim().regex(/^[0-9]+(\.[0-9]+){1,4}$/).optional(),
  oracle_organization_code: z.string().trim().min(1).max(60).optional(),
  oracle_resource: z.string().trim().regex(/^[A-Za-z][A-Za-z0-9_]{0,80}$/).optional(),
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
  // secrets live in the sealed secret envelope. Sovereign clouds are an enum, never a free URL (SSRF).
  // notify_on overrides the adopted shape with the Teams meeting and Slack decision events added.
  notify_on: z.array(z.enum(['task_created', 'task_completed', 'task_overdue', 'record_submitted', 'record_approved', 'sla_breach', 'release_published', 'meeting_created', 'meeting_cancelled', 'meeting_decision', 'minutes_ready', 'recording_ready', 'transcript_ready', 'decision_recorded', 'decision_approved'])).max(20).optional(),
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
  // Channel chat / Slack (99959): workspace identity and OAuth client data; the
  // webhook/bot/signing/client secrets live in the sealed secret envelope.
  bot_user_id: z.string().trim().min(1).max(60).optional(),
  oauth_client_id: z.string().trim().min(1).max(200).optional(),
  oauth_redirect_uri: httpsUrl.optional(),
  oauth_scopes: z.string().trim().regex(/^[a-z0-9_:,.-]{1,500}$/i).optional(),
  // Slack threads/actions (full settings): bot replies in-thread to app mentions
  // and messages when enabled (off by default, bot messages never answered, so no
  // loop), and the interaction acknowledgement switch (on unless turned off).
  thread_replies_enabled: z.boolean().optional(),
  thread_reply_text: z.string().trim().min(1).max(500).optional(),
  actions_enabled: z.boolean().optional(),
  events_enabled: z.boolean().optional(),
  // Slash commands (full settings): the command name the Slack app registers
  // (default /epm) and its switch (on unless turned off, like actions).
  commands_enabled: z.boolean().optional(),
  command_name: z.string().trim().regex(/^\/[a-z0-9_-]{1,32}$/).optional(),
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
/** A SCIM group member as Entra sends it: `{ value: "<user resource id>" }`; a bare string is accepted too. */
const scimMember = z.union([
  z.string().trim().min(1).max(512),
  z.object({ value: z.string().trim().min(1).max(512) }).passthrough(),
]);
const scimMemberIds = (members: z.infer<typeof scimMember>[]): string[] =>
  members.map((m) => (typeof m === 'string' ? m : m.value));
const scimGroupBody = z.object({
  externalId: z.string().trim().min(1).max(512),
  displayName: z.string().trim().min(1).max(200),
  active: z.boolean().default(true),
  members: z.array(scimMember).max(5000).optional(),
}).passthrough();
/** Group PATCH carries the same Operations envelope as user PATCH: one schema, no copy. */
const scimGroupPatchBody = scimPatchBody;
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
  routing_mode: z.enum(ESIGN_ROUTING_MODES).optional(),
  quorum: z.number().int().min(1).max(20).optional(),
  requirement: z.enum(ESIGN_REQUIREMENTS).optional(),
  assurance_level: z.number().int().refine((v) => (ESIGN_ASSURANCE_LEVELS as readonly number[]).includes(v)).optional(),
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
  scope_kind: z.enum(ESIGN_SCOPE_KINDS).default('global'),
  scope_id: z.string().trim().max(200).optional(),
  provider: z.enum(ESIGN_PROVIDERS),
  enabled: z.boolean().default(false),
  config: configSchema.default({}),
  secret: z.string().min(8).max(4000).optional(),
  clear_secret: z.boolean().default(false),
  reason,
}).strict();
const policyBody = z.object({
  scope_kind: z.enum(ESIGN_SCOPE_KINDS).default('global'),
  scope_id: z.string().trim().max(200).optional(),
  enabled: z.boolean().optional(),
  requirement: z.enum(ESIGN_REQUIREMENTS).optional(),
  assurance_level: z.number().int().refine((v) => (ESIGN_ASSURANCE_LEVELS as readonly number[]).includes(v)).optional(),
  routing_mode: z.enum(ESIGN_ROUTING_MODES).optional(),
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
const linkFields = {
  entity_type: z.enum(['task', 'record', 'site', 'contractor', 'invoice', 'document']),
  local_id: z.string().trim().min(1).max(200),
  external_id: z.string().trim().min(1).max(512),
  external_key: z.string().trim().max(200).optional(),
  direction: z.enum(['two_way', 'inbound', 'outbound']).default('two_way'),
  local_version: z.string().max(200).optional(),
  external_version: z.string().max(200).optional(),
  payload: z.record(z.string(), z.unknown()).default({}),
};
const linkBody = z.object({ ...linkFields, entity_type: z.enum(['task', 'record', 'site', 'contractor', 'invoice', 'document', 'decision', 'meeting']), reason }).strict();
const pushBody = z.object({ payload: z.record(z.string(), z.unknown()).default({}), reason }).strict();
/** Jira direct activation: test the draft (or stored) connection before enabling, and the
 *  system-generated import template whose identity the import verifies. */
const jiraTestBody = z.object({
  config: configSchema.optional(),
  secret: z.string().min(16).max(2000).optional(),
  reason,
}).strict();
const jiraImportRow = z.object(linkFields).strict();
const jiraImportBody = z.object({
  template: z.literal('jira-import'),
  version: z.literal(1),
  project_key: z.string().trim().regex(/^[A-Z][A-Z0-9_]{1,19}$/),
  // preview classifies every row (new / duplicate / conflict / rejected) and writes nothing;
  // apply writes each new row once and never overwrites a conflicting link.
  mode: z.enum(['preview', 'apply']).default('apply'),
  // One explicit confirmation for the writing door: apply without it writes nothing.
  confirm: z.boolean().default(false),
  rows: z.array(z.unknown()).min(1).max(500),
  reason,
}).strict();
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
const NOTIFY_EVENTS = ['task_created', 'task_completed', 'task_overdue', 'record_submitted', 'record_approved', 'sla_breach', 'release_published', 'meeting_created', 'meeting_cancelled', 'meeting_decision', 'minutes_ready', 'recording_ready', 'transcript_ready', 'decision_recorded', 'decision_approved'] as const;
const notifyBody = z.object({
  event_type: z.enum(NOTIFY_EVENTS),
  entity_type: z.enum(['task', 'record', 'site', 'contractor', 'invoice', 'document', 'decision', 'meeting']).optional(),
  local_id: z.string().trim().min(1).max(200).optional(),
  title: z.string().trim().min(1).max(300),
  text: z.string().trim().max(2000).default(''),
  channel: z.string().trim().min(1).max(200).optional(),
  thread_ts: z.string().trim().regex(/^[0-9]{1,20}(\.[0-9]{1,10})?$/).optional(),
  dedup_key: z.string().trim().min(1).max(512).optional(),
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

/** Jira activation proof: a successful connection test leaves this server-only entry in the
 *  stored Jira config. It is an HMAC (keyed with the secret-sealing key) over the exact base
 *  URL, project key and secret that were tested, with a short expiry, so saveSetting can refuse
 *  activation that was never tested, was tested with different connection values, or was tested
 *  too long ago. The client can neither supply it (configSchema is strict) nor read it (every
 *  settings response strips it); changing the base URL, project key or secret invalidates it
 *  because the HMAC no longer matches, and a save that changes any of them drops it. */
export const JIRA_ACTIVATION_PROOF_KEY = '_jira_activation_proof';
export const JIRA_ACTIVATION_PROOF_TTL_MS = 10 * 60 * 1000;

const jiraBaseUrl = (v: unknown): string => {
  if (typeof v !== 'string') return '';
  let out = v.trim();
  while (out.endsWith('/')) out = out.slice(0, -1);
  return out;
};
const jiraProjectKey = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

function jiraProofMac(key: Buffer, baseUrl: string, projectKey: string, secret: string, exp: number): string {
  return createHmac('sha256', key)
    .update(['jira-activation-proof-v1', jiraBaseUrl(baseUrl), jiraProjectKey(projectKey), secret, String(exp)].join('\n'))
    .digest('hex');
}

export function jiraActivationProof(key: Buffer, baseUrl: string, projectKey: string, secret: string, exp: number): Json {
  return { v: 1, exp, mac: jiraProofMac(key, baseUrl, projectKey, secret, exp) };
}

function jiraActivationProofValid(key: Buffer, proof: unknown, baseUrl: string, projectKey: string,
  secret: string, now: number = Date.now()): boolean {
  if (!proof || typeof proof !== 'object' || Array.isArray(proof)) return false;
  const { v, exp, mac } = proof as { v?: unknown; exp?: unknown; mac?: unknown };
  if (v !== 1 || typeof exp !== 'number' || !Number.isFinite(exp) || typeof mac !== 'string') return false;
  if (exp <= now || exp - now > JIRA_ACTIVATION_PROOF_TTL_MS + 5 * 60 * 1000) return false;
  const expected = Buffer.from(jiraProofMac(key, baseUrl, projectKey, secret, exp), 'hex');
  const given = Buffer.from(mac, 'hex');
  return given.length === expected.length && timingSafeEqual(given, expected);
}

function withoutJiraActivationProof(config: Json): Json {
  if (!(JIRA_ACTIVATION_PROOF_KEY in config)) return config;
  const { [JIRA_ACTIVATION_PROOF_KEY]: _proof, ...rest } = config;
  return rest;
}

/** Jira credentials from the sealed secret: the envelope {api_token, webhook_secret},
 *  or a legacy plain API token (pre-envelope rows keep working unchanged). */
function jiraSecrets(raw: string | null): { apiToken: string; webhookSecret: string } {
  if (!raw) return { apiToken: '', webhookSecret: '' };
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      && ('api_token' in parsed || 'webhook_secret' in parsed)) {
      const env = parsed as Json;
      return {
        apiToken: typeof env.api_token === 'string' ? env.api_token : '',
        webhookSecret: typeof env.webhook_secret === 'string' ? env.webhook_secret : '',
      };
    }
  } catch { /* a plain token is not JSON */ }
  return { apiToken: raw, webhookSecret: '' };
}

/** REST API v3 auth: Basic email:api_token for Jira Cloud when auth_email is set,
 *  otherwise the Bearer personal access token (Data Center). */
function jiraAuthHeader(config: Json, rawSecret: string | null): string {
  const { apiToken } = jiraSecrets(rawSecret);
  const email = typeof config.auth_email === 'string' ? config.auth_email.trim() : '';
  return email ? `Basic ${Buffer.from(`${email}:${apiToken}`).toString('base64')}` : `Bearer ${apiToken}`;
}

/** Verifies a native Jira webhook delivery: X-Hub-Signature is sha256=<HMAC-SHA256
 *  of the raw body with the webhook secret> (Jira Cloud dynamic webhooks). */
function verifyJiraWebhookSignature(webhookSecret: string, rawBody: Buffer | undefined,
  signature: string | undefined): boolean {
  if (!webhookSecret) return false;
  const given = (signature ?? '').trim().toLowerCase().replace(/^sha256=/, '');
  const expected = createHmac('sha256', webhookSecret).update(rawBody ?? Buffer.alloc(0)).digest('hex');
  return /^[0-9a-f]{64}$/.test(given)
    && timingSafeEqual(Buffer.from(given, 'hex'), Buffer.from(expected, 'hex'));
}

/** Translates one native Jira webhook payload (webhookEvent + issue{key,fields} +
 *  changelog) into the sync-inbound shape, through the stored type/status maps.
 *  Returns null when the payload carries no issue identity. */
function parseJiraWebhook(body: Json, config: Json): Json | null {
  const issue = (body.issue as Json) ?? {};
  const fields = (issue.fields as Json) ?? {};
  const externalKey = typeof issue.key === 'string' ? issue.key : '';
  const externalId = typeof issue.id === 'string' || typeof issue.id === 'number' ? String(issue.id) : externalKey;
  if (!externalId && !externalKey) return null;
  const issueType = typeof (fields.issuetype as Json)?.name === 'string'
    ? String((fields.issuetype as Json).name) : undefined;
  const status = typeof (fields.status as Json)?.name === 'string'
    ? String((fields.status as Json).name) : undefined;
  const typeMap = (config.issue_type_map as Json) ?? {};
  const entityType = issueType
    ? Object.entries(typeMap).find(([, v]) => v === issueType)?.[0] : undefined;
  const statusMap = (config.status_map as Json) ?? {};
  const localStatus = status
    ? (Object.entries(statusMap).find(([, v]) => v === status)?.[0] ?? status) : undefined;
  const project = (fields.project as Json) ?? {};
  return {
    event_type: typeof body.webhookEvent === 'string' ? body.webhookEvent : 'jira:issue_updated',
    external_id: externalId, external_key: externalKey || undefined,
    entity_type: entityType,
    project_key: typeof project.key === 'string' ? project.key : undefined,
    issue_type: issueType, status, local_status: localStatus,
    summary: typeof fields.summary === 'string' ? fields.summary : undefined,
    updated: typeof fields.updated === 'string' ? fields.updated : undefined,
    changelog: body.changelog ?? undefined,
    comment: body.comment ?? undefined,
    user: typeof (body.user as Json)?.displayName === 'string'
      ? String((body.user as Json).displayName) : undefined,
    timestamp: typeof body.timestamp === 'number' ? body.timestamp : undefined,
  };
}

/** One outbound provider POST for both sync paths (manual push and the scheduled tick):
 *  resolves and pins the admin-configured https URL, sends the sealed secret only as the
 *  Authorization header, and returns the failure text or null when the provider accepted. */
async function postProviderSync(config: Json, secret: string | null, body: Json): Promise<string | null> {
  const url = `${(config.base_url as string).replace(/\/$/, '')}${(config.push_path as string) ?? '/sync'}`;
  const resolved = await resolveWebhookUrl(url);
  if ('error' in resolved) return `provider URL refused: ${resolved.error}`;
  try {
    const res = await requestPinnedHttpsBody(resolved.target, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${secret}` },
      body: JSON.stringify(body),
      timeoutMs: 10_000, maxResponseBytes: 1_000_000,
    });
    return res.status < 200 || res.status >= 300 ? `provider answered ${res.status}` : null;
  } catch {
    return 'provider request failed';
  }
}

/** Real Jira REST API v3 push (never a generic /sync wrapper): create the issue when the link has
 *  no external key yet, otherwise update its fields and transition it to the mapped status through
 *  the transitions endpoint. Pinned https, Bearer token from the sealed secret. */
async function jiraRestPush(config: Json, secret: string | null, body: Json): Promise<string | null> {
  const base = (config.base_url as string).replace(/\/$/, '');
  const payload = (body.payload as Json) ?? {};
  const summary = typeof payload.summary === 'string' && payload.summary ? payload.summary
    : typeof payload.title === 'string' && payload.title ? payload.title : `${body.entity_type} ${body.local_id}`;
  const call = async (method: string, path: string, data?: Json): Promise<{ status: number; json: Json }> => {
    const resolved = await resolveWebhookUrl(`${base}${path}`);
    if ('error' in resolved) throw new Error(`provider URL refused: ${resolved.error}`);
    const res = await requestPinnedHttpsBody(resolved.target, {
      method, headers: { 'Content-Type': 'application/json', Accept: 'application/json', Authorization: jiraAuthHeader(config, secret) },
      ...(data ? { body: JSON.stringify(data) } : {}), timeoutMs: 15_000, maxResponseBytes: 1_000_000,
    });
    let json: Json = {};
    try { json = JSON.parse(res.body.toString('utf8')) as Json; } catch { /* empty body is fine */ }
    return { status: res.status, json };
  };
  try {
    const externalKey = typeof body.external_key === 'string' && body.external_key ? body.external_key
      : typeof body.external_id === 'string' && body.external_id ? body.external_id : '';
    let key = externalKey;
    if (!key) {
      const created = await call('POST', '/rest/api/3/issue', { fields: {
        project: { key: config.project_key }, issuetype: { name: body.issue_type ?? 'Task' }, summary,
      } });
      if (created.status < 200 || created.status >= 300) return `Jira create answered ${created.status}`;
      key = typeof created.json.key === 'string' ? created.json.key : '';
      if (!key) return 'Jira create returned no issue key';
    } else {
      const updated = await call('PUT', `/rest/api/3/issue/${encodeURIComponent(key)}`, { fields: { summary } });
      if (updated.status < 200 || updated.status >= 300) return `Jira update answered ${updated.status}`;
    }
    const wanted = typeof body.status === 'string' ? body.status : '';
    if (wanted) {
      const list = await call('GET', `/rest/api/3/issue/${encodeURIComponent(key)}/transitions`);
      const transitions = ((list.json.transitions as Json[]) ?? []) as Record<string, unknown>[];
      const match = transitions.find((tr) => ((tr.to as Json)?.name as string)?.toLowerCase() === wanted.toLowerCase()
        || (tr.name as string)?.toLowerCase() === wanted.toLowerCase());
      if (match) {
        const moved = await call('POST', `/rest/api/3/issue/${encodeURIComponent(key)}/transitions`, { transition: { id: match.id } });
        if (moved.status < 200 || moved.status >= 300) return `Jira transition answered ${moved.status}`;
      }
    }
    return null;
  } catch (e) {
    return e instanceof Error ? e.message : 'Jira request failed';
  }
}


/**
 * FT-27/FT-39/FT-34/FT-42/FT-43 (migration 4296): SCIM provisioning, e-signature through a configured
 * provider, two-way ERP and tracker sync, and release management. External integrations are OFF by default:
 * a System Admin enables each one in Settings with its config and secret (stored encrypted, never returned).
 * SCIM and the webhooks authenticate with that secret; outbound calls only go to the admin-configured https
 * Team chat (migration 9619): channel messages (MessageCard) and inbound channel events. The
 * stored secret is a JSON envelope {"webhook_url", "security_token?", "bot_token?", "signing_secret?"}; the webhook URL is the
 * credential, so it never sits in config.
 * Teams (9619) is a connector registration only here: kind, config and secret in the
 * shared settings, registered in the one connector registry (#3862); it owns no message
 * store in this carrier, delivery/inbound belong to the notifications engine. Slack,
 * Calendar and schedule sync are not registered here (full implementations in #3886).
 * Jira sync (migration 9625): issue_type_map / status_map in the Jira config, and the scheduled
 * sync tick that consumes direction, conflict_policy and sync_interval_minutes (every 5 minutes
 * in JobsService, registry code jira_sync; manual run-now POST
 * /settings/integrations/external/jira/sync). The stored secret is the Jira API token, used as
 * the Bearer token for the Jira REST calls, never hardcoded.
 * Channel chat (migration 9986): channel messages (Block Kit) and inbound channel events, via
 * the incoming webhook or the bot API. The stored secret is a JSON envelope {"webhook_url",
 * "bot_token?", "signing_secret?"}; the webhook URL is the credential, so it never sits in config.
 * Channel chat (migrations 9986 + 99959): the full Slack kind, activation only. Config carries channel,
 * workspace, the notify_on catalogue (including decision_recorded / decision_approved through this
 * one framework point), message format, API base URL and OAuth client data; the secret envelope is
 * {"webhook_url?", "bot_token?", "signing_secret?", "client_secret?"}, encrypted, never returned.
 * OAuth (signed single-use state), connection test, channel list, threaded replies, signed inbound
 * events and interactions, and a scheduler that drains the queue every minute once enabled.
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
  private teamsDispatchInflight = false;
  private syncBusy: Promise<{ systems: ExtSyncTickResult[] }> | null = null;
  private zoomBusy: Promise<unknown> | null = null;

  private slackDispatchInflight = false;

  private zoomTokenCache: { token: string; expiresAt: number; key: string; scope?: string } | null = null;

  constructor(
    private readonly db: DbService,
    private readonly limiter: RateLimiter,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly runs: JobRunsService,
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
    unifiedScheduler.register('zoom_sync', 60_000, () =>
      gated(this.db, 'zoom_sync', () => this.zoomQueueTick())
        .catch((e: unknown) => this.log.warn(`zoom_sync failed: ${e instanceof Error ? e.message : 'error'}`)));
    // 99986 scheduler: queued Teams events and automatic meetings drain every minute once the
    // admin has activated the kind; no button press is part of activation. Off in tests.
    unifiedScheduler.register('teams_dispatch', 60_000, () => gated(this.db, 'teams_dispatch', () => this.teamsDispatchSystem()));
    unifiedScheduler.register('slack_dispatch', 60_000, () => gated(this.db, 'slack_dispatch', () => this.slackDispatchSystem()));
    unifiedScheduler.register('ext_sync', SYNC_TICK_MS, () => gated(this.db, 'ext_sync', () => this.runSyncTickPass()));
    // 99979 connector maintenance (job_registry connector_maintenance, hourly):
    // webhook subscription renewal, credential expiry alerts, Connect retention.
    unifiedScheduler.register('connector_maintenance', 3_600_000, () =>
      gated(this.db, 'connector_maintenance', () => this.connectorMaintenance())
        .catch((e: unknown) => this.log.warn(`connector_maintenance failed: ${e instanceof Error ? e.message : 'error'}`)));
  }

  async onModuleDestroy(): Promise<void> {
    for (const code of ['zoom_sync', 'teams_dispatch', 'slack_dispatch', 'ext_sync', 'connector_maintenance']) {
      unifiedScheduler.unregister(code);
    }
    if (this.zoomBusy) await this.zoomBusy.catch(() => undefined);
    if (this.syncBusy) await this.syncBusy.catch(() => undefined);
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
    const resolved = (LEGACY_EXT_KIND_ALIASES as Record<string, string>)[raw] ?? raw;
    if (!(EXT_KINDS as readonly string[]).includes(resolved)) throw problems.notFound();
    return resolved as ExtKind;
  }

  /**
   * The secret envelope's AAD is `ext:<kind>`. A jira secret written while the superseded
   * 9612 rename was live used AAD `ext:tracker`; read `ext:jira` first, then that legacy AAD.
   */
  private decryptSettingSecret(kind: ExtKind, envelope: string): string {
    try {
      return decryptSecret(this.encKey(), `ext:${kind}`, envelope).toString('utf8');
    } catch {
      if (kind === 'jira') {
        return decryptSecret(this.encKey(), 'ext:tracker', envelope).toString('utf8');
      }
      throw new Error('unreadable');
    }
  }

  /**
   * The stored setting with the secret decrypted. `verify` is for the calls with no person and no request transaction: they read it in a
   * transaction of their own with a signed job context (`job`, ext_verify for the public SCIM and webhook checks, ext_sync_tick for the
   * scheduled sync tick), which is the proof ext_setting_for accepts without a signed-in person.
   * Signed-in callers use their request transaction and need the integration write right (checked in the database).
   */
  /** Refresh pmo_connectors.last_seen_at on a proven-healthy connector. */
  private async touchConnectorSeen(kind: string): Promise<void> {
    const seenKey = pmoConnectorSeenKey(kind);
    if (!seenKey) return;
    await this.door(Prisma.sql`SELECT pmo_connector_seen(${seenKey}::text) AS j`).catch(() => undefined);
  }

  private async setting(kind: ExtKind, verify = false, job = 'ext_verify'): Promise<{ enabled: boolean; config: Json; secret: string | null }> {    const q = (tx: Prisma.TransactionClient) =>
      tx.$queryRaw<{ r: Json }[]>(Prisma.sql`SELECT ext_setting_for(${kind}::text) AS r`);
    let rows: { r: Json }[];
    try {
      rows = verify
        ? await this.db.client.$transaction(async (tx) => {
            await applyContext(tx, jobContext(job));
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

  /** INT-14: the one owner Jira connection (sealed Settings secret) for the issue mirror. */
  async jiraOwnerConnection(): Promise<{ enabled: boolean; baseUrl: string | null; email: string | null; token: string | null; projectKey: string | null }> {
    const s = await this.setting('jira', true);
    let token: string | null = null;
    if (s.secret) { try { token = (JSON.parse(s.secret) as Json).api_token as string ?? null; } catch { token = s.secret; } }
    return { enabled: s.enabled, baseUrl: typeof s.config.base_url === 'string' ? s.config.base_url : null,
      email: typeof s.config.auth_email === 'string' ? s.config.auth_email : null, token,
      projectKey: typeof s.config.project_key === 'string' ? s.config.project_key : null };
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

  /**
   * The ERP connection for the item-mirror sync (FT-34): the admin-entered base URL and sealed
   * secret of the `erp` kind, decrypted here and never returned by any door. Signed-in callers
   * read it in their request transaction; the scheduled tick passes verify=true and reads it
   * under the ext_verify job proof, exactly like the SCIM/webhook checks.
   */
  async erpConnection(verify = false): Promise<{ enabled: boolean; baseUrl: string | null; secret: string | null; syncIntervalMinutes: number; maxItemsPerRun: number; direction: 'two_way' | 'inbound' | 'outbound'; conflictPolicy: 'manual' | 'external_wins' | 'local_wins'; pushPath: string; companyCode: string | null; readPath: string; readMethod: ErpReadMethod; readLimitParam: string; authType: ErpAuthType; authHeader: string; authPrefix: string | null; mapping: ErpFieldMapping; provider: ErpProvider; native: ErpNativeConfig; config: Json }> {
    const s = await this.setting('erp', verify);
    const num = (v: unknown, dflt: number) => (typeof v === 'number' && Number.isFinite(v) ? v : dflt);
    return {
      enabled: s.enabled,
      baseUrl: typeof s.config.base_url === 'string' ? s.config.base_url : null,
      secret: s.secret,
      syncIntervalMinutes: num(s.config.sync_interval_minutes, 60),
      maxItemsPerRun: num(s.config.max_items_per_run, 100),
      // The saved direction/conflict/push fields, applied by the sync job and the sync doors below.
      // Unset keeps the original behaviour: inbound mirror, external wins, push to /sync.
      direction: s.config.direction === 'two_way' || s.config.direction === 'outbound' ? s.config.direction : 'inbound',
      conflictPolicy: s.config.conflict_policy === 'manual' || s.config.conflict_policy === 'local_wins' ? s.config.conflict_policy : 'external_wins',
      pushPath: typeof s.config.push_path === 'string' && /^\/[A-Za-z0-9/_-]{0,200}$/.test(s.config.push_path.trim()) ? s.config.push_path.trim() : '/sync',
      companyCode: typeof s.config.company_code === 'string' && s.config.company_code.trim() ? s.config.company_code.trim() : null,
      // The saved read path/method, field mapping and auth presentation, applied by every ERP
      // read, push and connection test. Unset keeps the original contract.
      readPath: erpReadPath(s.config.read_path),
      readMethod: erpReadMethod(s.config.read_method),
      readLimitParam: erpLimitParam(s.config.read_limit_param),
      authType: erpAuthFromConfig(s.config).type,
      authHeader: erpAuthFromConfig(s.config).header,
      authPrefix: erpAuthFromConfig(s.config).prefix,
      mapping: erpEffectiveMapping(s.config),
      provider: erpProviderFromConfig(s.config),
      native: erpNativeConfig(s.config, erpProviderFromConfig(s.config)),
      config: s.config,
    };
  }

  integrationDoorJob(sql: Prisma.Sql, job: string): Promise<Json> {
    return this.doorJob(sql, job);  }

  // ---- Settings (System Admin) ----
  async listSettings(): Promise<Json> {
    const r = await this.door(Prisma.sql`SELECT ext_settings_json() AS r`);
    const items = Array.isArray(r.items) ? (r.items as Json[]).map((i) => (i.kind === 'jira'
      ? { ...i, config: withoutJiraActivationProof((i.config as Json) ?? {}) }
      : i.kind === 'esign'
        ? { ...i, config: withoutEsignActivationProof((i.config as Json) ?? {}) } : i)) : r.items;
    return { ...r, items };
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
      // Legacy plain Jira token (pre-envelope door) becomes the envelope
      // api_token, mirroring the stored-legacy handling below.
      if (kind === 'jira' && incoming.trim()) parsed = { api_token: incoming.trim() };
      else throw problems.validation([{ path: '/secret', code: 'invalid', message: `Enter each ${kind} credential in its own field.` }]);
    }
    const bad = Object.entries(parsed as Json).filter(([k, v]) => !keys.includes(k) || typeof v !== 'string' || v.length > 2000);
    if (bad.length) {
      throw problems.validation(bad.map(([k]) => ({ path: `/secret/${k}`, code: 'invalid', message: `Unknown or invalid ${kind} credential: ${k}.` })));
    }
    const cur = await this.setting(kind);
    let merged: Json = {};
    if (cur.secret) {
      try { merged = { ...this.secretEnvelope(cur.secret) }; } catch {
        // A legacy plain Jira token becomes the envelope api_token, never dropped.
        merged = kind === 'jira' ? { api_token: cur.secret } : {};
      }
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
    if (kind === 'esign' && b.secret && !b.clear_secret) {
      // Partial credential rotation: a JSON envelope merges over the stored
      // sealed envelope so rotating one part never drops the others; a plain
      // secret keeps the legacy single-key contract.
      try {
        const incoming: unknown = JSON.parse(b.secret);
        if (incoming && typeof incoming === 'object' && !Array.isArray(incoming)) {
          const keys = ['api_key', 'oauth_client_secret', 'webhook_secret',
            'tsa_username', 'tsa_password', 'ocsp_username', 'ocsp_password'];
          const bad = Object.keys(incoming as Json).filter((k) => !keys.includes(k));
          if (bad.length) {
            throw problems.validation(bad.map((k) => ({
              path: `/secret/${k}`, code: 'invalid',
              message: `Unknown e-sign credential: ${k}.`,
            })));
          }
          const cur = await this.setting('esign');
          const merged: Json = {};
          if (cur.secret) {
            try {
              const stored: unknown = JSON.parse(cur.secret);
              if (stored && typeof stored === 'object' && !Array.isArray(stored)) {
                Object.assign(merged, stored as Json);
              } else merged.api_key = cur.secret;
            } catch { merged.api_key = cur.secret; }
          }
          for (const k of keys) {
            const v = (incoming as Json)[k];
            if (typeof v !== 'string') continue;
            if (v.trim()) merged[k] = v.trim(); else delete merged[k];
          }
          secretText = JSON.stringify(merged);
        }
      } catch (e) {
        if (e instanceof ProblemException) throw e;
        /* plain secret, not an envelope */
      }
    }
    if (kind === 'esign') this.validateTrustConfig(b.config as Json, b.enabled);
    // E-sign may be enabled trust-only (PAdES/CAdES/chain/TSA/OCSP/CRL entered in
    // Settings, no provider): sending still needs a provider base URL + secret.
    if (b.enabled && ((kind === 'erp' || kind === 'jira') && !b.config.base_url
        || kind === 'esign' && !b.config.base_url && !this.trustConfigured(b.config as Json))) {
      throw problems.validation([{ path: '/config/base_url', code: 'invalid', message: 'A base URL is required to enable this integration.' }]);
    }
    if (b.enabled && kind === 'erp') {
      const base: URL | null = (() => { try { return new URL(String(b.config.base_url)); } catch { return null; } })();
      if (!base || base.protocol !== 'https:' || base.username || base.password) {
        throw problems.validation([{ path: '/config/base_url', code: 'invalid', message: 'An https base URL without embedded credentials is required to enable this integration.' }]);
      }
      const authType = b.config.auth_type ?? 'bearer';
      if (b.clear_secret && authType !== 'none') {
        throw problems.validation([{ path: '/secret', code: 'invalid', message: 'The secret cannot be cleared while this integration is enabled. Disable it first.' }]);
      }
      if (authType !== 'none') {
        const effectiveSecret = b.secret ?? (await this.setting('erp')).secret;
        if (!effectiveSecret) {
          throw problems.validation([{ path: '/secret', code: 'invalid', message: 'A secret is required to enable this integration.' }]);
        }
        if (authType === 'basic' && !effectiveSecret.includes(':')) {
          throw problems.validation([{ path: '/secret', code: 'invalid', message: 'Basic auth needs the secret as user:password.' }]);
        }
      }
    }
    if (b.enabled && kind === 'erp' && (b.config.erp_provider === 'sap' || b.config.erp_provider === 'oracle')) {
      // Native adapters always present a credential: SAP OData and Oracle Fusion
      // REST reject anonymous calls, so auth 'none' can never activate them.
      if ((b.config.auth_type ?? 'bearer') === 'none') {
        throw problems.validation([{ path: '/config/auth_type', code: 'invalid', message: 'SAP S/4HANA OData and Oracle Fusion REST require a credential; auth type none cannot enable a native ERP adapter.' }]);
      }
      if (b.config.erp_provider === 'oracle' && !b.config.oracle_organization_code) {
        throw problems.validation([{ path: '/config/oracle_organization_code', code: 'invalid', message: 'An Oracle organization code is required to enable the Oracle Fusion adapter.' }]);
      }
    }
    if (b.enabled && kind === 'jira' && !b.config.project_key) {
      throw problems.validation([{ path: '/config/project_key', code: 'invalid', message: 'A project key is required to enable this integration.' }]);
    }
    if (b.enabled && kind === 'erp' && !b.config.company_code) {
      throw problems.validation([{ path: '/config/company_code', code: 'invalid', message: 'A company code is required to enable the ERP integration.' }]);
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
      if (missing.length > 0) throw problems.validation(missing);    }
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
    if (kind === 'slack') {
      if (b.enabled && !b.config.channel) {
        throw problems.validation([{ path: '/config/channel', code: 'invalid', message: 'A channel is required to enable this integration.' }]);
      }
      if (b.config.oauth_client_id && !b.config.oauth_redirect_uri) {
        throw problems.validation([{ path: '/config/oauth_redirect_uri', code: 'invalid', message: 'An OAuth redirect URI is required with an OAuth client ID.' }]);
      }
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
    if (kind === 'esign' && b.config.provider === 'adobe_sign' && b.enabled) {
      // Adobe Acrobat Sign native: OAuth2 access token (bearer) or the
      // client-credentials exchange; the JWT grant is DocuSign-only, and the
      // REST v6 base URL defaults to the Adobe shard when not entered.
      const need = (path: string, message: string) => problems.validation([{ path, code: 'invalid', message }]);
      if ((b.config.esign_auth_mode ?? 'bearer') === 'oauth_jwt') {
        throw need('/config/esign_auth_mode', 'The JWT sign-in mode is only available for DocuSign.');
      }
      if (!b.config.base_url) b.config.base_url = ADOBE_SIGN_DEFAULT_BASE;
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
      : kind === 'slack' ? (['webhook_url', 'bot_token', 'signing_secret', 'client_secret'] as const)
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
          throw problems.validation([{ path: '/secret', code: 'invalid', message: `The ${kind === 'teams' ? 'Teams' : kind === 'slack' ? 'Slack' : 'Google Meet'} secret must be a JSON envelope.` }]);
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
      if (kind === 'slack' && b.enabled
        && !(typeof env.webhook_url === 'string' && env.webhook_url)
        && !(typeof env.bot_token === 'string' && env.bot_token)) {
        // A signing secret alone verifies inbound events but cannot send: activation is
        // refused until a webhook URL or bot token is saved, never half-dead.
        throw problems.validation([{ path: '/secret', code: 'invalid', message: 'A webhook URL or bot token is required to enable Channel chat.' }]);
      }
      if (kind === 'slack' && b.secret && !envelopeFields.some((k) => typeof env[k] === 'string' && (env[k] as string).length > 0)) {
        throw problems.validation([{ path: '/secret', code: 'invalid', message: 'The secret envelope needs at least one of webhook_url, bot_token, signing_secret or client_secret.' }]);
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
    let configToSave: Json = { ...b.config };
    if (kind === 'jira') {
      // Activation gate (fail closed): enabling Jira, or changing its base URL, project key or
      // secret while it is on, needs a sealed secret and a recent successful connection test of
      // exactly those values. Saving other fields of an already-enabled, unchanged connection
      // needs no new test. A proof that no longer matches is dropped, never carried over.
      const stored = await this.setting('jira');
      const effectiveSecret = b.clear_secret ? null : (secretText ?? stored.secret);
      const baseUrl = jiraBaseUrl(b.config.base_url);
      const projectKey = jiraProjectKey(b.config.project_key);
      if (b.enabled && !effectiveSecret) {
        throw problems.validation([{ path: '/secret', code: 'invalid', message: 'A secret is required to enable this integration.' }]);
      }
      const proof = stored.config[JIRA_ACTIVATION_PROOF_KEY];
      const proofValid = effectiveSecret !== null && baseUrl !== '' && projectKey !== ''
        && jiraActivationProofValid(this.encKey(), proof, baseUrl, projectKey,
          jiraSecrets(effectiveSecret).apiToken);
      if (b.enabled && effectiveSecret !== null) {
        const connectionChanged = baseUrl !== jiraBaseUrl(stored.config.base_url)
          || projectKey !== jiraProjectKey(stored.config.project_key)
          || jiraSecrets(effectiveSecret).apiToken !== jiraSecrets(stored.secret).apiToken;
        if ((!stored.enabled || connectionChanged) && !proofValid) {
          throw problems.validation([{ path: '/enabled', code: 'invalid',
            message: 'Test the Jira connection successfully before enabling it. The test must match the base URL, project key and secret being saved and be less than 10 minutes old.' }]);
        }
      }
      if (b.enabled && b.config.webhook_enabled) {
        if (!jiraSecrets(effectiveSecret).webhookSecret) {
          throw problems.validation([{ path: '/secret/webhook_secret', code: 'invalid',
            message: 'A webhook secret is required to enable the Jira webhook.' }]);
        }
        if (!b.config.webhook_url) {
          throw problems.validation([{ path: '/config/webhook_url', code: 'invalid',
            message: 'The public webhook callback URL is required to enable the Jira webhook.' }]);
        }
      }
      if (proofValid) configToSave = { ...configToSave, [JIRA_ACTIVATION_PROOF_KEY]: proof };
    }
    if (kind === 'esign') {
      // Fresh-test gate (point 4): enabling e-sign with a provider, or changing
      // any config/secret value while it is on, needs a recent successful test
      // bound to the exact configuration fingerprint being saved. Saving a
      // disabled draft never needs a test; any edit invalidates the proof by
      // construction (the fingerprint covers the whole canonical config and a
      // hash of the sealed secret). Trust-only enable (no provider) is exempt:
      // its test is the trust activation test, recorded the same way.
      const stored = await this.setting('esign');
      const effectiveSecret = b.clear_secret ? null : (secretToStore ?? stored.secret);
      const proof = stored.config[ESIGN_ACTIVATION_PROOF_KEY];
      const proofValid = esignActivationProofValid(
        this.encKey(), proof, b.config as Json, effectiveSecret);
      const providerConfigured = typeof b.config.base_url === 'string' && !!b.config.base_url;
      if (b.enabled && providerConfigured && !proofValid) {
        throw problems.validation([{ path: '/enabled', code: 'invalid',
          message: 'Test the e-signature connection successfully before enabling it. Save the draft first, run the test, then enable within 10 minutes without changing any field or the secret.' }]);
      }
      if (proofValid && b.enabled) {
        configToSave = { ...configToSave, [ESIGN_ACTIVATION_PROOF_KEY]: proof };
      }
    }
    const enc = !b.clear_secret && secretToStore ? makeVault(this.config.fileEnc, this.encKey()).encrypt(kind, secretToStore) : null; // 9991 vault envelope
    const saved = await this.door(Prisma.sql`SELECT ext_setting_save(${kind}::text, ${b.enabled}::boolean,
      ${JSON.stringify(configToSave)}::jsonb, ${enc}::text, ${b.clear_secret}::boolean, ${b.reason}::text) AS r`);
    if (kind === 'zoom') {
      // Any Zoom save invalidates the cached access token, so a rotated or deleted credential
      // never keeps working from memory; a full delete also wipes the stored OAuth token and
      // pending states, so re-configuring in oauth mode cannot resurrect the old connection.
      this.zoomTokenCache = null;
      if (b.clear_secret) {
        await this.door(Prisma.sql`SELECT zoom_oauth_clear(${b.reason}::text) AS r`);
      }
    }
    if (kind === 'jira') return { ...saved, config: withoutJiraActivationProof((saved.config as Json) ?? {}) };
    if (kind === 'esign') return { ...saved, config: withoutEsignActivationProof((saved.config as Json) ?? {}) };
    return saved;
  }

  /**
   * Full delete of one integration setting/link (reason, audited): the config
   * and the sealed secret are wiped and the integration is off, read back to
   * prove nothing resurrects. For e-sign the whole connector is deleted in
   * one audited DB door (esign_connection_delete): envelopes, signers,
   * webhook events, test runs, adapters, policies, delivery log, sync state,
   * framework connection/subscriptions and the ext setting row itself, so no
   * copy of the connection or its data survives to revive it.
   */
  async deleteSetting(rawKind: string, raw: unknown): Promise<Json> {
    const kind = this.kind(rawKind);
    const b = parse(testSendBody, raw);
    await this.door(Prisma.sql`SELECT ext_setting_save(${kind}::text, ${false}::boolean,
      ${JSON.stringify({})}::jsonb, ${null}::text, ${true}::boolean, ${b.reason}::text) AS r`);
    let esignDeleted: Json | null = null;
    if (kind === 'esign') {
      esignDeleted = await this.door(
        Prisma.sql`SELECT esign_connection_delete(${b.reason}::text) AS r`);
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
      if (((adapters.items as Json[]) ?? []).length > 0) {
        throw new ProblemException(500, 'internal_error', {
          detail: 'An e-sign adapter could not be deleted completely.',
        });
      }
    }
    return {
      kind, deleted: true, enabled: false, config: {}, has_secret: false,
      ...(esignDeleted ? { esign_deleted: esignDeleted } : {}),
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
    const email = scimFilterUserName(filter);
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

  /** SCIM discovery (batch D): ServiceProviderConfig / ResourceTypes / Schemas, bearer-authenticated
   *  like every SCIM door, so Entra provisioning can self-check before the first user push. */
  async scimDiscovery(auth: string | undefined, ip: string | null, kind: 'config' | 'resource-types' | 'schemas'): Promise<Json> {
    await this.requireScim(auth, ip);
    if (kind === 'config') {
      return {
        schemas: ['urn:ietf:params:scim:schemas:core:2.0:ServiceProviderConfig'],
        documentationUri: '/api/v1/scim/v2/ServiceProviderConfig',
        patch: { supported: true }, bulk: { supported: false, maxOperations: 0, maxPayloadSize: 0 },
        filter: { supported: true, maxResults: 200 }, changePassword: { supported: false },
        sort: { supported: false }, etag: { supported: false },
        authenticationSchemes: [{ type: 'oauthbearertoken', name: 'Bearer token', description: 'The SCIM secret saved in Settings > Integrations.' }],
      };
    }
    const user = { schemas: ['urn:ietf:params:scim:schemas:core:2.0:ResourceType'], id: 'User', name: 'User', endpoint: '/Users', schema: 'urn:ietf:params:scim:schemas:core:2.0:User' };
    const group = { schemas: ['urn:ietf:params:scim:schemas:core:2.0:ResourceType'], id: 'Group', name: 'Group', endpoint: '/Groups', schema: 'urn:ietf:params:scim:schemas:core:2.0:Group' };
    if (kind === 'resource-types') {
      return { schemas: ['urn:ietf:params:scim:api:messages:2.0:ListResponse'], totalResults: 2, startIndex: 1, itemsPerPage: 2, Resources: [user, group] };
    }
    return {
      schemas: ['urn:ietf:params:scim:api:messages:2.0:ListResponse'], totalResults: 2, startIndex: 1, itemsPerPage: 2,
      Resources: [
        { id: user.schema, name: 'User', attributes: [
          { name: 'userName', type: 'string', required: true }, { name: 'externalId', type: 'string' },
          { name: 'displayName', type: 'string' }, { name: 'active', type: 'boolean' },
          { name: 'emails', type: 'complex', multiValued: true }] },
        { id: group.schema, name: 'Group', attributes: [
          { name: 'displayName', type: 'string', required: true }, { name: 'externalId', type: 'string' },
          { name: 'members', type: 'complex', multiValued: true }] },
      ],
    };
  }

  async scimGroups(auth: string | undefined, ip: string | null): Promise<Json> {
    await this.requireScim(auth, ip);
    const r = await this.doorJob(Prisma.sql`SELECT scim_groups_json() AS r`, 'scim_inbound');
    const items = ((r.items as Json[]) ?? []).map((g) => ({
      schemas: ['urn:ietf:params:scim:schemas:core:2.0:Group'],
      id: g.id, externalId: g.external_id ?? null, displayName: g.display_name,
      members: ((g.members as string[]) ?? []).map((m) => ({ value: m })),
    }));
    return {
      schemas: ['urn:ietf:params:scim:api:messages:2.0:ListResponse'],
      totalResults: items.length, startIndex: 1, itemsPerPage: items.length, Resources: items,
    };
  }

  // ---- SCIM groups (9632): provisioned on top of the local groups, linked by external_id ----
  private scimGroupResource(r: Json): Json {
    return {
      schemas: ['urn:ietf:params:scim:schemas:core:2.0:Group'],
      id: r.id, externalId: r.external_id, displayName: r.display_name, active: r.active,
      members: ((r.members as string[]) ?? []).map((m) => ({ value: m })),
      meta: { resourceType: 'Group' },
    };
  }

  async scimGroupUpsert(auth: string | undefined, ip: string | null, raw: unknown): Promise<Json> {
    await this.requireScim(auth, ip);
    const b = parse(scimGroupBody, raw);
    // Members absent: leave the membership alone; members present (even empty): Entra owns the list.
    const payload = { external_id: b.externalId, displayName: b.displayName, active: b.active,
      ...(b.members !== undefined ? { members: scimMemberIds(b.members) } : {}) };
    const r = await this.doorJob(Prisma.sql`SELECT scim_group_upsert(${JSON.stringify(payload)}::jsonb) AS r`, 'scim_inbound');
    return this.scimGroupResource(r);
  }

  async scimGroupGet(auth: string | undefined, ip: string | null, id: string): Promise<Json> {
    await this.requireScim(auth, ip);
    return this.scimGroupResource(await this.doorJob(Prisma.sql`SELECT scim_group_get(${id}::text) AS r`, 'scim_inbound'));
  }

  /** SCIM PATCH for groups (the Entra form): replace/add/remove of displayName, active, members. */
  async scimGroupPatch(auth: string | undefined, ip: string | null, id: string, raw: unknown): Promise<Json> {
    await this.requireScim(auth, ip);
    const b = parse(scimGroupPatchBody, raw);
    // Entra names members as [{ value }] in PATCH too (add/remove/replace, and inside a
    // pathless replace object); normalise to bare ids before the door.
    const memberIds = (v: unknown): unknown => Array.isArray(v)
      ? v.map((m) => (m && typeof m === 'object' && typeof (m as Json).value === 'string' ? (m as Json).value : m))
      : v;
    const operations = b.Operations.map((op) => {
      // The filtered remove form: path 'members[value eq "<id>"]' with no value.
      const filtered = /^members\[value eq "([^"]+)"\]$/i.exec((op.path ?? '').trim());
      if (filtered) return { ...op, path: 'members', value: [filtered[1]] };
      if ((op.path ?? '').toLowerCase() === 'members') return { ...op, value: memberIds(op.value) };
      if (op.value && typeof op.value === 'object' && !Array.isArray(op.value) && 'members' in (op.value as Json)) {
        return { ...op, value: { ...(op.value as Json), members: memberIds((op.value as Json).members) } };
      }
      return op;
    });
    const r = await this.doorJob(
      Prisma.sql`SELECT scim_group_patch(${JSON.stringify({ external_id: id, Operations: operations })}::jsonb) AS r`, 'scim_inbound');
    return this.scimGroupResource(r);
  }

  async scimGroupDeactivate(auth: string | undefined, ip: string | null, id: string): Promise<Json> {
    await this.requireScim(auth, ip);
    return this.scimGroupResource(await this.doorJob(Prisma.sql`SELECT scim_group_deactivate(${id}::text) AS r`, 'scim_inbound'));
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

  /** Paged envelope list: limit/offset walk the whole table (no fixed
   *  100/200-row ceiling); the door returns total/limit/offset. */
  async listEnvelopes(limit = 200, offset = 0): Promise<Json> {
    const l = parse(z.number().int().min(1).max(1000), limit);
    const o = parse(z.number().int().min(0), offset);
    return this.door(Prisma.sql`SELECT esign_list(${l}::integer, ${o}::integer) AS r`);
  }

  async getEnvelope(id: string): Promise<Json> {
    parse(z.string().uuid(), id);
    const env = await this.door(Prisma.sql`SELECT esign_get(${id}::uuid) AS r`);
    const signers: EsignSignerProgress[] = (Array.isArray(env.signers) ? env.signers : [])
      .filter((s): s is Json => !!s && typeof s === 'object')
      .filter((s) => typeof s.seq === 'number'
        && (ESIGN_SIGNER_STATES as readonly string[]).includes(String(s.status)))
      .map((s) => ({ seq: s.seq as number, status: s.status as EsignSignerProgress['status'] }));
    const routing = env.routing_mode === 'sequential' ? 'sequential' : 'parallel';
    const quorum = typeof env.quorum === 'number' ? env.quorum : 1;
    return {
      ...env,
      journey_stage: esignJourneyStage(String(env.status ?? ''), String(env.landing_status ?? '')),
      quorum_reached: esignQuorumReached(signers, quorum),
      active_signer_seqs: esignActiveSignerSeqs(signers, routing),
      decline_closes: esignDeclineCloses(signers, quorum, routing),
      digitally_signed: esignDigitallySigned({
        valid: env.status === 'completed',
        assuranceLevel: typeof env.assurance_level === 'number' ? env.assurance_level : 0,
        documentSha256: typeof env.document_sha256 === 'string' ? env.document_sha256 : null,
        steeringDecisionSha256: typeof env.steering_decision_sha256 === 'string'
          ? env.steering_decision_sha256 : null,
        landingStatus: String(env.landing_status ?? ''),
        pdfCryptoVerified: env.pdf_crypto_verified === true,
      }),
    };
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


  /** Record one provider operation in the delivery audit log (dedupe and
   *  dead-letter state, payload hash only, never a secret); a retryable
   *  failure is scheduled by the door on the one automation_event_outbox,
   *  never on a parallel queue. Best-effort: a log failure never masks the
   *  provider outcome itself. */
  private async recordEsignDelivery(input: {
    envelopeId?: string | null; provider: string; operation: string;
    idempotencyKey: string; attempt: number; ok: boolean;
    httpStatus?: number | null; error?: string | null; config: Json;
    payload?: unknown; job?: string; forceDeadLetter?: boolean;
  }): Promise<void> {
    const decision = input.ok
      ? { retry: false, deadLetter: false, delaySeconds: 0 }
      : input.forceDeadLetter
        ? { retry: false, deadLetter: true, delaySeconds: 0 }
        : esignRetryDecision(input.attempt, input.httpStatus ?? null, input.config);
    const status = input.ok ? 'succeeded' : decision.deadLetter ? 'dead_letter' : 'failed';
    const payloadHash = input.payload === undefined ? null
      : createHash('sha256')
        .update(JSON.stringify(redactEsignPayload(input.payload))).digest('hex');
    const q = Prisma.sql`SELECT esign_delivery_record(${JSON.stringify({
      envelope_id: input.envelopeId ?? null, provider: input.provider,
      operation: input.operation, idempotency_key: input.idempotencyKey,
      attempt: input.attempt, status, http_status: input.httpStatus ?? null,
      error_class: input.error ?? null, payload_hash: payloadHash,
      next_retry_at: decision.retry
        ? new Date(Date.now() + decision.delaySeconds * 1000).toISOString() : null,
    })}::jsonb) AS r`;
    try {
      if (input.job) await this.doorJob(q, input.job); else await this.door(q);
    } catch { /* delivery log is evidence, never the operation itself */ }
  }

  /** Fresh-test gate at an operational door (send/sync/adapter): the stored
   *  proof must still match the exact current config+secret fingerprint. */
  private requireEsignProof(config: Json, secret: string | null): void {
    if (!esignActivationProofValid(this.encKey(), config[ESIGN_ACTIVATION_PROOF_KEY],
      withoutEsignActivationProof(config), secret)) {
      throw new ProblemException(403, 'action_forbidden', {
        detail: 'E-signature needs a recent successful connection test for the exact saved configuration before this operation. Run the test in Settings, then retry within 10 minutes.',
      });
    }
  }

  private esignFieldMapping(config: Json): Record<string, string> {
    const raw = config.esign_field_mapping;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
    return Object.fromEntries(Object.entries(raw as Json)
      .filter(([, v]) => typeof v === 'string')) as Record<string, string>;
  }

  private esignConflictPolicy(config: Json): 'manual' | 'external_wins' | 'local_wins' {
    const v = config.esign_conflict_policy;
    return v === 'external_wins' || v === 'local_wins' ? v : 'manual';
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
      const body = (await res.json().catch((err: unknown) => { this.log.warn(`[p1] swallowed error in external-integrations.service.ts: ${err instanceof Error ? err.name : 'unknown'}`); return {}; })) as Json;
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

  private esignExtraHeaders(config: Json): Record<string, string> {
    const headers: Record<string, string> = {};
    if (config.provider === 'adobe_sign'
      && typeof config.esign_adobe_api_user === 'string' && config.esign_adobe_api_user) {
      headers['X-API-User'] = `email:${config.esign_adobe_api_user}`;
    }
    return headers;
  }

  private esignPath(template: string, externalId: string): string {
    return template.replace('{external_id}', encodeURIComponent(externalId));
  }

  /** One authenticated provider call for void/reminder/download; returns an error class, never a secret. */
  private async esignProviderCall(config: Json, secret: string | null, method: string,
      path: string, body?: Json, rawBody?: Buffer, contentType?: string):
      Promise<{ ok: boolean; error: string | null; bytes?: Buffer; contentType?: string;
        json?: Json; httpStatus?: number | null }> {
    if (typeof config.base_url !== 'string') return { ok: false, error: 'integration is not fully configured' };
    const url = `${config.base_url.replace(/\/$/, '')}${path}`;
    const bad = await checkWebhookUrl(url);
    if (bad) return { ok: false, error: `provider URL refused: ${bad}` };
    const auth = await this.resolveEsignAuth(config, this.esignSecrets(secret));
    if (auth.error || !auth.header) return { ok: false, error: auth.error ?? 'integration is not fully configured' };
    try {
      const res = await this.pinnedFetch(url, {
        method,
        headers: {
          Authorization: auth.header, ...this.esignExtraHeaders(config),
          ...(body || rawBody ? { 'Content-Type': contentType ?? 'application/json' } : {}),
        },
        ...(rawBody ? { body: rawBody } : body ? { body: JSON.stringify(body) } : {}),
        signal: AbortSignal.timeout(15_000),
        redirect: 'error',
      });
      if (!res.ok) return { ok: false, error: `provider answered ${res.status}`, httpStatus: res.status };
      const responseType = res.headers.get('content-type') ?? '';
      if (method === 'GET' && !responseType.includes('json')) {
        const bytes = Buffer.from(await res.arrayBuffer());
        if (bytes.length === 0 || bytes.length > 25 * 1024 * 1024) {
          return { ok: false, error: 'signed document size is not acceptable', httpStatus: res.status };
        }
        return { ok: true, error: null, bytes, httpStatus: res.status,
          contentType: responseType || 'application/pdf' };
      }
      const json = (await res.json().catch((err: unknown) => { this.log.warn(`[p1] swallowed error in external-integrations.service.ts: ${err instanceof Error ? err.name : 'unknown'}`); return {}; })) as Json;
      return { ok: true, error: null, json, httpStatus: res.status };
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
    this.requireEsignProof(s.config, s.secret);
    const { externalId, error } = await this.esignPush(id, env, adapter);
    return this.door(Prisma.sql`SELECT esign_mark_sent(${id}::uuid, ${externalId}::text, ${error}::text) AS r`);
  }


  /**
   * The one provider push behind both sends (signed-in person and sweep job): same URL
   * refusal, same provider auth, same envelope payload, same error classes. The caller
   * records the outcome through its own door (person or signed job).
   */
  private async esignPush(id: string, env: Json,
      adapter: { config: Json; secret: string | null }, job?: string, attempt = 1):
      Promise<{ externalId: string | null; error: string | null }> {
    if (adapter.config.provider === 'adobe_sign') {
      return this.adobePush(id, env, adapter, job, attempt);
    }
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
          provider_fields: applyFieldMapping(this.esignFieldMapping(adapter.config), {
            subject: env.subject, document_ref: env.document_ref,
            record_register: env.record_register, record_id: env.record_id,
            routing_mode: env.routing_mode, quorum: env.quorum,
            requirement: env.requirement, assurance_level: env.assurance_level,
            approval_level: env.approval_level, document_sha256: env.document_sha256,
            ...((env.custom_fields as Json) ?? {}),
          }).providerFields,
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
      const body = (await res.json().catch((err: unknown) => { this.log.warn(`[p1] swallowed error in external-integrations.service.ts: ${err instanceof Error ? err.name : 'unknown'}`); return {}; })) as Json;
      const externalId = typeof body.id === 'string' ? body.id
        : typeof body.envelope_id === 'string' ? body.envelope_id : null;
      const error = !res.ok ? `provider answered ${res.status}`
        : externalId ? null : 'provider returned no envelope id';
      await this.recordEsignDelivery({
        envelopeId: id, provider: (adapter.config.provider as string) ?? 'generic',
        operation: 'send', idempotencyKey: esignOperationKey(
          (adapter.config.provider as string) ?? 'generic', 'send', id),
        attempt, ok: error === null, httpStatus: res.status, error,
        config: adapter.config, payload: { envelope_id: id }, job,
      });
      return { externalId: error === null ? externalId : null, error };
    } catch {
      await this.recordEsignDelivery({
        envelopeId: id, provider: (adapter.config.provider as string) ?? 'generic',
        operation: 'send', idempotencyKey: esignOperationKey(
          (adapter.config.provider as string) ?? 'generic', 'send', id),
        attempt, ok: false, httpStatus: null, error: 'provider request failed',
        config: adapter.config, payload: { envelope_id: id }, job,
      });
      return { externalId: null, error: 'provider request failed' };
    }
  }

  /**
   * Adobe Acrobat Sign native send (package 48): upload the document as a
   * transient document (or reference the configured library document), create
   * the agreement with participant sets + merge fields from the field mapping,
   * and record the operation in the delivery log. The document bytes come from
   * the envelope slot when document_ref is slot:<uuid>; a library document id
   * in Settings is the alternative. No secret leaves the sealed slot.
   */
  private async adobePush(id: string, env: Json,
      adapter: { config: Json; secret: string | null }, job?: string, attempt = 1):
      Promise<{ externalId: string | null; error: string | null }> {
    const config = adapter.config;
    const fail = async (error: string, httpStatus: number | null = null) => {
      await this.recordEsignDelivery({
        envelopeId: id, provider: 'adobe_sign', operation: 'send',
        idempotencyKey: esignOperationKey('adobe_sign', 'send', id),
        attempt, ok: false, httpStatus, error, config, payload: { envelope_id: id }, job,
      });
      return { externalId: null, error };
    };
    let transientDocumentId: string | undefined;
    const libraryDocumentId = typeof config.esign_adobe_library_document_id === 'string'
      ? config.esign_adobe_library_document_id : undefined;
    if (!libraryDocumentId) {
      const sourceQ = Prisma.sql`SELECT esign_source_file(${id}::uuid) AS r`;
      const source = await (job ? this.doorJob(sourceQ, job) : this.door(sourceQ))
        .catch((err: unknown) => { this.log.warn(`[p1] swallowed error in external-integrations.service.ts: ${err instanceof Error ? err.name : 'unknown'}`); return null; });
      if (!source || source.found !== true || typeof source.storage_key !== 'string') {
        return fail('Adobe Sign needs a slot document or a library document id in Settings');
      }
      let bytes: Buffer;
      try {
        const stream = await this.storage.store.get(source.storage_key);
        const chunks: Buffer[] = [];
        for await (const chunk of stream) chunks.push(Buffer.from(chunk as Buffer));
        bytes = Buffer.concat(chunks);
      } catch {
        return fail('the envelope document cannot be read from storage');
      }
      if (bytes.length === 0 || bytes.length > 25 * 1024 * 1024) {
        return fail('the envelope document size is not acceptable');
      }
      const boundary = `esign-${createHash('sha256').update(id).digest('hex').slice(0, 24)}`;
      const multipart = Buffer.concat([
        Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="File"; filename="document.pdf"\r\nContent-Type: application/pdf\r\n\r\n`, 'utf8'),
        bytes,
        Buffer.from(`\r\n--${boundary}--\r\n`, 'utf8'),
      ]);
      const up = await this.esignProviderCall(config, adapter.secret, 'POST',
        '/transientDocuments', undefined, multipart,
        `multipart/form-data; boundary=${boundary}`);
      if (!up.ok || typeof up.json?.transientDocumentId !== 'string') {
        return fail(up.error ?? 'Adobe Sign returned no transient document id', up.httpStatus ?? null);
      }
      transientDocumentId = up.json.transientDocumentId;
    }
    const signers = Array.isArray(env.signers) ? env.signers as Json[] : [];
    const { providerFields } = applyFieldMapping(this.esignFieldMapping(config), {
      subject: env.subject, document_ref: env.document_ref,
      record_register: env.record_register, record_id: env.record_id,
      routing_mode: env.routing_mode, quorum: env.quorum,
      requirement: env.requirement, assurance_level: env.assurance_level,
      approval_level: env.approval_level, document_sha256: env.document_sha256,
      ...((env.custom_fields as Json) ?? {}),
    });
    const payload = adobeAgreementPayload({
      envelopeId: id, subject: String(env.subject ?? 'Signature request'),
      signers: signers.map((x) => ({
        name: typeof x.name === 'string' ? x.name : undefined,
        email: String(x.email ?? ''),
        role: typeof x.role === 'string' ? x.role : undefined,
      })),
      routingMode: String(env.routing_mode ?? 'parallel'),
      transientDocumentId, libraryDocumentId, providerFields, config,
      expiryDays: typeof env.expiry_days === 'number' ? env.expiry_days : null,
    });
    const created = await this.esignProviderCall(
      config, adapter.secret, 'POST', '/agreements', payload);
    const externalId = typeof created.json?.id === 'string' ? created.json.id : null;
    if (!created.ok || !externalId) {
      return fail(created.error ?? 'Adobe Sign returned no agreement id',
        created.httpStatus ?? null);
    }
    await this.recordEsignDelivery({
      envelopeId: id, provider: 'adobe_sign', operation: 'send',
      idempotencyKey: esignOperationKey('adobe_sign', 'send', id),
      attempt, ok: true, httpStatus: created.httpStatus ?? null, error: null,
      config, payload: { envelope_id: id, external_id: externalId }, job,
    });
    return { externalId, error: null };
  }

  /** The endpoint test-send validates against: the admin-configured URL, or the provider default. */
  private esignValidationUrl(config: Json): string | null {
    if (typeof config.esign_userinfo_url === 'string' && config.esign_userinfo_url) return config.esign_userinfo_url;
    const provider = (config.provider as string) ?? 'generic';
    if (provider === 'dropbox_sign') return 'https://api.hellosign.com/v3/account';
    if (provider === 'adobe_sign') {
      const base = typeof config.base_url === 'string' && config.base_url
        ? config.base_url.replace(/\/$/, '') : ADOBE_SIGN_DEFAULT_BASE;
      return `${base}/users/me`;
    }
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
    if (provider === 'adobe_sign') {
      return typeof body.id === 'string' ? body.id
        : typeof body.email === 'string' ? body.email : null;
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
            const body = (await res.json().catch((err: unknown) => { this.log.warn(`[p1] swallowed error in external-integrations.service.ts: ${err instanceof Error ? err.name : 'unknown'}`); return {}; })) as Json;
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
    await this.recordEsignDelivery({
      provider, operation: 'test',
      idempotencyKey: esignOperationKey(provider, 'test', host),
      attempt: 1, ok, httpStatus: null, error, config: s.config,
      payload: { provider, endpoint_host: host },
    });
    let proofExpiresAt: string | null = null;
    if (ok && providerConfigured) {
      // Leave the fresh-test proof bound to this exact config+secret
      // fingerprint in the stored config (server-only, stripped from every
      // response). Enabling or sending with any changed field is refused
      // until a new successful test replaces it.
      const exp = Date.now() + ESIGN_ACTIVATION_PROOF_TTL_MS;
      const configWithProof = {
        ...withoutEsignActivationProof(s.config),
        [ESIGN_ACTIVATION_PROOF_KEY]: esignActivationProof(
          this.encKey(), withoutEsignActivationProof(s.config), s.secret, exp),
      };
      await this.door(Prisma.sql`SELECT ext_setting_save(${'esign'}::text,
        ${s.enabled}::boolean, ${JSON.stringify(configWithProof)}::jsonb,
        ${null}::text, ${false}::boolean, ${b.reason}::text) AS r`);
      proofExpiresAt = new Date(exp).toISOString();
    }
    return { ...recorded, enabled: s.enabled, provider_check: providerCheck,
      trust_checks: trust.checks, activation_proof_expires_at: proofExpiresAt };
  }

  /** Adobe Sign webhook verification: echo the configured client id. The
   *  client id is public identification, not a signature; event authenticity
   *  still comes from the signed callback door above. */
  async adobeWebhookVerify(clientId: string | undefined): Promise<{ clientId: string }> {
    const s = await this.setting('esign', true);
    const configured = typeof s.config.esign_adobe_client_id === 'string'
      ? s.config.esign_adobe_client_id
      : typeof s.config.esign_oauth_client_id === 'string'
        ? s.config.esign_oauth_client_id : null;
    if (!configured || !clientId || clientId !== configured) {
      throw problems.unauthenticated('Adobe Sign client id does not match Settings.');
    }
    return { clientId: configured };
  }

  async listEsignTests(limit = 1000, offset = 0): Promise<Json> {
    const l = parse(z.number().int().min(1).max(1000), limit);
    const o = parse(z.number().int().min(0), offset);
    return this.door(Prisma.sql`SELECT esign_tests_json(${l}::integer, ${o}::integer) AS r`);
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
    const provider = typeof body.provider === 'string' ? body.provider
      : (s.config.provider as string) ?? 'generic';
    let normalized: Json = { ...body };
    if (provider === 'adobe_sign' && typeof body.event === 'string') {
      const adobe = normalizeAdobeWebhook(body);
      if (!adobe.status || !adobe.externalId) {
        throw problems.validation([{ path: '/event', code: 'invalid',
          message: 'Unknown Adobe Sign event or missing agreement id.' }]);
      }
      normalized = {
        status: adobe.status, external_id: adobe.externalId,
        signer_email: adobe.signerEmail,
        provider_fields: reverseFieldMapping(
          this.esignFieldMapping(s.config), adobe.providerFields),
      };
      // Conflict policy + field mapping applied to the local entity first:
      // a held/dropped backward move never reaches the lifecycle door.
      const applied = await this.doorJob(Prisma.sql`SELECT esign_apply_inbound(
        ${JSON.stringify({
          external_id: adobe.externalId, status: adobe.status,
          conflict_policy: this.esignConflictPolicy(s.config),
          provider_fields: normalized.provider_fields,
          // Conflict decision + mapped fields here; the signed callback door
          // below owns the status transition, signer ledger and quorum.
          apply_status: false,
        })}::jsonb) AS r`, 'esign_callback');
      if (applied.applied === false
        && (applied.outcome === 'held_manual' || applied.outcome === 'drop_local_wins'
          || applied.outcome === 'terminal_local')) {
        return { ...applied, duplicate: false };
      }
    }
    const payload = {
      ...normalized,
      _provider: provider,
      _idempotency_key: delivery && delivery.trim() ? delivery.trim()
        : provider === 'adobe_sign' && typeof body.webhookNotificationId === 'string'
          ? body.webhookNotificationId : payloadHash,
      _payload_hash: payloadHash,
    };
    let env: Json;
    try {
      env = await this.doorJob(
        Prisma.sql`SELECT esign_callback(${JSON.stringify(payload)}::jsonb) AS r`, 'esign_callback');
    } catch (e) {
      // The refusal rolled back its in-transaction ledger insert; record the
      // rejected attempt in its own transaction so the events ledger is whole.
      if (e instanceof ProblemException && (e.getStatus() === 409 || e.getStatus() === 422)) {
        await this.doorJob(Prisma.sql`SELECT esign_webhook_rejected_record(
          ${JSON.stringify(payload)}::jsonb, ${e.message}::text) AS r`, 'esign_callback')
          .catch((err: unknown) => { this.log.warn(`[p1] swallowed error in external-integrations.service.ts: ${err instanceof Error ? err.name : 'unknown'}`); return undefined; });
      }
      throw e;
    }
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
    const template = (adapter.config.esign_download_path as string | undefined)
      ?? (adapter.config.provider === 'adobe_sign'
        ? '/agreements/{external_id}/combinedDocument' : undefined);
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
    // Same fresh-test fingerprint gate as send/sync, checked before any
    // state moves: voiding a sent envelope calls the provider, so a
    // signed-in door needs a recent successful test of the exact saved
    // configuration first. A draft (never sent) voids locally only.
    const before = await this.getEnvelope(id);
    if (typeof before.external_id === 'string' && before.external_id) {
      const s = await this.setting('esign');
      this.requireEsignProof(s.config, s.secret);
    }
    const env = await this.door(Prisma.sql`SELECT esign_void(${id}::uuid, ${b.reason}::text,
      ${b.second_approver_id ?? null}::uuid) AS r`);
    let providerVoid: string | null = null;
    if (typeof env.external_id === 'string' && env.external_id) {
      const adapter = await this.esignAdapterConfig(id);
      const template = adapter.config.esign_void_path as string | undefined;
      if (adapter.config.provider === 'adobe_sign' && !template) {
        const r = await this.esignProviderCall(adapter.config, adapter.secret, 'PUT',
          `/agreements/${encodeURIComponent(env.external_id)}/state`,
          { state: 'CANCELLED', cancellationInfo: { comment: b.reason } });
        providerVoid = r.ok ? 'ok' : r.error;
        await this.recordEsignDelivery({
          envelopeId: id, provider: 'adobe_sign', operation: 'void',
          idempotencyKey: esignOperationKey('adobe_sign', 'void', id),
          attempt: 1, ok: r.ok, httpStatus: r.httpStatus ?? null,
          error: r.error, config: adapter.config, payload: { envelope_id: id },
        });
      } else if (template) {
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

  async listEnvelopeEvents(id: string, limit = 1000, offset = 0): Promise<Json> {
    parse(z.string().uuid(), id);
    const l = parse(z.number().int().min(1).max(1000), limit);
    const o = parse(z.number().int().min(0), offset);
    return this.door(Prisma.sql`SELECT esign_events_json(${id}::uuid, ${l}::integer, ${o}::integer) AS r`);
  }

  /**
   * Expiry + reminder + escalation sweep (migration 12314). Runs automatically every hour
   * from the JobsService policy tick as the signed esign_sweep job; the endpoint is the same
   * pass on demand. Due reminders go to the provider, pending landings are retried, and an
   * auto-superseded replacement round is sent at once: no manual middle step anywhere.
   */
  async sweepEnvelopes(job = false): Promise<Json> {
    if (!job) {
      // Manual sweep is a signed-in use door (reminders/landings call the
      // provider): same fresh-test fingerprint gate as send/sync/void. The
      // hourly signed job cannot run a Settings test, so it stays exempt
      // and is bounded by the enabled setting + sealed secret instead.
      const s = await this.setting('esign');
      if (s.enabled && s.secret) this.requireEsignProof(s.config, s.secret);
    }
    const q = Prisma.sql`SELECT esign_sweep() AS r`;
    const r = job ? await this.doorJob(q, 'esign_sweep') : await this.door(q);
    const reminders = (r.reminders as Json[]) ?? [];
    for (const item of reminders) {
      if (typeof item.id !== 'string' || typeof item.external_id !== 'string') continue;
      const adapter = await this.esignAdapterConfig(item.id);
      const template = (adapter.config.esign_reminder_path as string | undefined)
        ?? (adapter.config.provider === 'adobe_sign'
          ? '/agreements/{external_id}/reminders' : undefined);
      if (!template) { item.provider_reminder = 'not_configured'; continue; }
      const sent = await this.esignProviderCall(adapter.config, adapter.secret, 'POST',
        this.esignPath(template, item.external_id), { reminder_count: item.reminder_count });
      item.provider_reminder = sent.ok ? 'ok' : sent.error;
      await this.recordEsignDelivery({
        envelopeId: item.id,
        provider: (adapter.config.provider as string) ?? 'generic',
        operation: 'reminder',
        idempotencyKey: esignOperationKey(
          (adapter.config.provider as string) ?? 'generic', 'reminder',
          `${item.id}:${String(item.reminder_count ?? '')}`),
        attempt: 1, ok: sent.ok, httpStatus: sent.httpStatus ?? null,
        error: sent.error, config: adapter.config,
        payload: { envelope_id: item.id }, job: job ? 'esign_sweep' : undefined,
      });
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
    if (job) r.delivery_retries = await this.retryDueEsignDeliveries();
    return r;
  }

  /**
   * Retry executor (point 7): due outbox retry rows are replayed
   * in batches until none is due with the attempt advanced, so backoff and the dead-letter
   * bound actually bite. Envelope-bound operations replay from local state
   * (send a draft, void/remind a sent envelope); operations whose parameters
   * are not stored (test, sync pull, webhook registration, signing URLs,
   * download) dead-letter with a clear error instead of looping forever.
   * Payloads stay hashes only, so nothing secret is needed to replay.
   */
  private async retryDueEsignDeliveries(): Promise<number> {
    let retried = 0;
    for (;;) {
    const due = await this.doorJob(
      Prisma.sql`SELECT esign_delivery_due(${100}::integer) AS r`, 'esign_sweep')
      .catch(() => ({ items: [] }) as Json);
    const items = (due.items as Json[]) ?? [];
    if (items.length === 0) break;
    for (const row of items) {
      const envelopeId = typeof row.envelope_id === 'string' ? row.envelope_id : null;
      const operation = String(row.operation ?? '');
      const provider = String(row.provider ?? 'generic');
      const attempt = (typeof row.attempt === 'number' ? row.attempt : 1) + 1;
      const key = String(row.idempotency_key ?? '');
      retried += 1;
      if (operation === 'send' && envelopeId) {
        const sent = await this.sendEnvelopeAsJob(envelopeId, attempt).catch((err: unknown) => { this.log.warn(`[p1] swallowed error in external-integrations.service.ts: ${err instanceof Error ? err.name : 'unknown'}`); return null; });
        if (!sent || sent._pushed !== true) {
          // sendEnvelopeAsJob records the provider outcome itself when it
          // pushes; no push (off/unconfigured/already sent) must still
          // advance toward dead-letter or close as succeeded, never spin.
          const alreadySent = typeof sent?.status === 'string' && sent.status !== 'draft';
          const s = await this.setting('esign', true).catch((err: unknown) => { this.log.warn(`[p1] swallowed error in external-integrations.service.ts: ${err instanceof Error ? err.name : 'unknown'}`); return null; });
          await this.recordEsignDelivery({
            envelopeId, provider, operation: 'send', idempotencyKey: key,
            attempt, ok: alreadySent, httpStatus: null,
            error: alreadySent ? null : 'e-signature is off or not configured for retry',
            config: s?.config ?? {}, payload: { envelope_id: envelopeId },
            job: 'esign_sweep',
          });
        }
        continue;
      }
      if ((operation === 'void' || operation === 'reminder') && envelopeId) {
        const env = await this.doorJob(
          Prisma.sql`SELECT esign_get(${envelopeId}::uuid) AS r`, 'esign_sweep')
          .catch((err: unknown) => { this.log.warn(`[p1] swallowed error in external-integrations.service.ts: ${err instanceof Error ? err.name : 'unknown'}`); return null; });
        const adapter = await this.esignAdapterConfig(envelopeId, 'esign_sweep')
          .catch((err: unknown) => { this.log.warn(`[p1] swallowed error in external-integrations.service.ts: ${err instanceof Error ? err.name : 'unknown'}`); return null; });
        const externalId = typeof env?.external_id === 'string' ? env.external_id : null;
        if (!adapter || !externalId || !adapter.secret
            || typeof adapter.config.base_url !== 'string') {
          await this.recordEsignDelivery({
            envelopeId, provider, operation, idempotencyKey: key, attempt,
            ok: false, httpStatus: null,
            error: 'e-signature is off or not configured for retry',
            config: adapter?.config ?? {}, payload: { envelope_id: envelopeId },
            job: 'esign_sweep',
          });
          continue;
        }
        const isAdobe = adapter.config.provider === 'adobe_sign';
        const template = operation === 'void'
          ? (adapter.config.esign_void_path as string | undefined)
          : (adapter.config.esign_reminder_path as string | undefined)
            ?? (isAdobe ? '/agreements/{external_id}/reminders' : undefined);
        const r = operation === 'void' && isAdobe && !template
          ? await this.esignProviderCall(adapter.config, adapter.secret, 'PUT',
            `/agreements/${encodeURIComponent(externalId)}/state`,
            { state: 'CANCELLED', cancellationInfo: { comment: 'retry' } })
          : template
            ? await this.esignProviderCall(adapter.config, adapter.secret, 'POST',
              this.esignPath(template, externalId), {})
            : { ok: false, error: 'no provider path configured', httpStatus: null };
        await this.recordEsignDelivery({
          envelopeId, provider, operation, idempotencyKey: key, attempt,
          ok: r.ok, httpStatus: r.httpStatus ?? null, error: r.error,
          config: adapter.config, payload: { envelope_id: envelopeId },
          job: 'esign_sweep',
        });
        continue;
      }
      await this.recordEsignDelivery({
        envelopeId, provider, operation, idempotencyKey: key, attempt,
        ok: false, httpStatus: null, forceDeadLetter: true,
        error: 'operation cannot be replayed automatically; run it again from Settings',
        config: (await this.setting('esign', true).catch((err: unknown) => { this.log.warn(`[p1] swallowed error in external-integrations.service.ts: ${err instanceof Error ? err.name : 'unknown'}`); return null; }))?.config ?? {},
        payload: { envelope_id: envelopeId }, job: 'esign_sweep',
      });
    }
    }
    return retried;
  }

  /** Sends an auto-raised replacement round from the sweep job (no signed-in person). */
  private async sendEnvelopeAsJob(id: string, attempt = 1): Promise<Json> {
    const env = await this.doorJob(
      Prisma.sql`SELECT esign_get(${id}::uuid) AS r`, 'esign_sweep').catch((err: unknown) => { this.log.warn(`[p1] swallowed error in external-integrations.service.ts: ${err instanceof Error ? err.name : 'unknown'}`); return null; });
    const adapter = await this.esignAdapterConfig(id, 'esign_sweep');
    if (!env || env.status !== 'draft'
        || (typeof env.external_id === 'string' && env.external_id)
        || adapter.adapterEnabled === false || !adapter.secret
        || typeof adapter.config.base_url !== 'string') {
      return { status: typeof env?.status === 'string' ? env.status : 'draft', _pushed: false };
    }
    const { externalId, error } = await this.esignPush(id, env, adapter, 'esign_sweep', attempt);
    const marked = await this.doorJob(Prisma.sql`SELECT esign_mark_sent(${id}::uuid,
      ${externalId}::text, ${error}::text) AS r`, 'esign_sweep');
    return { ...marked, _pushed: true };
  }


  /** Paged delivery audit log: limit/offset walk the whole log (no fixed
   *  row ceiling); the door returns total/limit/offset. Retry scheduling
   *  itself lives only on automation_event_outbox. */
  async listEsignDelivery(limit = 1000, offset = 0): Promise<Json> {
    const l = parse(z.number().int().min(1).max(1000), limit);
    const o = parse(z.number().int().min(0), offset);
    return this.door(Prisma.sql`SELECT esign_delivery_list(${l}::integer, ${o}::integer) AS r`);
  }

  async requeueEsignDelivery(id: string, raw: unknown): Promise<Json> {
    parse(z.string().uuid(), id);
    const b = parse(testSendBody, raw);
    return this.door(Prisma.sql`SELECT esign_delivery_requeue(
      ${id}::uuid, ${b.reason}::text) AS r`);
  }

  /** Adobe signing URLs for the current participant set (native feature). */
  async esignSigningUrls(id: string): Promise<Json> {
    parse(z.string().uuid(), id);
    const env = await this.getEnvelope(id);
    const s = await this.setting('esign');
    this.requireEsignProof(s.config, s.secret);
    const adapter = await this.esignAdapterConfig(id);
    if (adapter.config.provider !== 'adobe_sign'
      || typeof env.external_id !== 'string' || !env.external_id) {
      throw new ProblemException(409, 'conflict', {
        detail: 'Signing URLs are available for a sent Adobe Sign envelope.',
      });
    }
    const r = await this.esignProviderCall(adapter.config, adapter.secret, 'GET',
      `/agreements/${encodeURIComponent(env.external_id)}/signingUrls`);
    await this.recordEsignDelivery({
      envelopeId: id, provider: 'adobe_sign', operation: 'signing_urls',
      idempotencyKey: esignOperationKey('adobe_sign', 'signing_urls', id),
      attempt: 1, ok: r.ok, httpStatus: r.httpStatus ?? null, error: r.error,
      config: adapter.config, payload: { envelope_id: id },
    });
    if (!r.ok) {
      throw new ProblemException(502, 'service_unavailable', { detail: r.error ?? 'provider request failed' });
    }
    return r.json ?? {};
  }

  /** Register the Adobe webhook subscription for the configured events. */
  async registerAdobeWebhook(raw: unknown): Promise<Json> {
    const b = parse(z.object({
      webhook_url: httpsUrl, reason,
    }).strict(), raw);
    const s = await this.setting('esign');
    if (!s.enabled || s.config.provider !== 'adobe_sign' || !s.secret) {
      throw new ProblemException(403, 'action_forbidden', {
        detail: 'Adobe Sign is off. A System Admin enables it in Settings first.',
      });
    }
    this.requireEsignProof(s.config, s.secret);
    const badWebhook = await checkWebhookUrl(b.webhook_url);
    if (badWebhook) {
      throw problems.validation([{ path: '/webhook_url', code: 'invalid',
        message: `The webhook URL is refused: ${badWebhook}` }]);
    }
    const r = await this.esignProviderCall(s.config, s.secret, 'POST', '/webhooks', {
      name: 'E-signature connector',
      scope: 'ACCOUNT',
      state: 'ACTIVE',
      webhookSubscriptionEvents: [...ADOBE_SIGN_EVENTS],
      webhookUrlInfo: { url: b.webhook_url },
    });
    await this.recordEsignDelivery({
      provider: 'adobe_sign', operation: 'webhook_register',
      idempotencyKey: esignOperationKey('adobe_sign', 'webhook_register', b.webhook_url),
      attempt: 1, ok: r.ok, httpStatus: r.httpStatus ?? null, error: r.error,
      config: s.config, payload: { webhook_host: this.hostOf(b.webhook_url) },
    });
    if (!r.ok) {
      throw new ProblemException(502, 'service_unavailable', { detail: r.error ?? 'provider request failed' });
    }
    return { registered: true, id: r.json?.id ?? null, reason: b.reason };
  }

  /**
   * Paginated inbound pull (point 6): walk every page of the provider list
   * (Adobe cursor pagination; generic page cursor) until the provider returns
   * no next cursor — no page-count or total-items ceiling — apply each
   * agreement to its local envelope through the field mapping + conflict
   * policy, and store the cursor + counts. A repeated cursor is a provider
   * failure recorded in the delivery log with retry state.
   */
  async syncEsign(raw: unknown): Promise<Json> {
    const b = parse(testSendBody, raw);
    const s = await this.setting('esign');
    if (!s.enabled || !s.secret || typeof s.config.base_url !== 'string') {
      throw new ProblemException(403, 'action_forbidden', {
        detail: 'E-signature is off. A System Admin enables it in Settings first.',
      });
    }
    this.requireEsignProof(s.config, s.secret);
    const provider = (s.config.provider as string) ?? 'generic';
    const pageSize = typeof s.config.esign_page_size === 'number' ? s.config.esign_page_size : 50;
    const counts = { pages: 0, seen: 0, applied: 0, held_manual: 0,
      drop_local_wins: 0, terminal_local: 0, unknown_external_id: 0, unknown_status: 0 };
    // Resume where a previous interrupted run stopped; the stored cursor is
    // only a continuation, never a bound on the total.
    const prior = await this.door(Prisma.sql`SELECT esign_sync_state_json(${provider}::text) AS r`)
      .catch(() => ({ cursor: null }) as Json);
    let cursor: string | null = typeof prior.cursor === 'string' && prior.cursor
      ? prior.cursor : null;
    const seenCursors = new Set<string>();
    for (let page = 0; ; page += 1) {
      if (cursor !== null) {
        if (seenCursors.has(cursor)) {
          await this.recordEsignDelivery({
            provider, operation: 'sync_pull',
            idempotencyKey: esignOperationKey(provider, 'sync_pull', cursor),
            attempt: 1, ok: false, httpStatus: null,
            error: 'provider repeated a pagination cursor', config: s.config,
            payload: { page },
          });
          throw new ProblemException(502, 'service_unavailable', {
            detail: 'provider repeated a pagination cursor',
          });
        }
        seenCursors.add(cursor);
      }
      const path = provider === 'adobe_sign'
        ? `/agreements?pageSize=${pageSize}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`
        : `/envelopes?page_size=${pageSize}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`;
      const r = await this.esignProviderCall(s.config, s.secret, 'GET', path);
      if (!r.ok || !r.json) {
        await this.recordEsignDelivery({
          provider, operation: 'sync_pull',
          idempotencyKey: esignOperationKey(provider, 'sync_pull', cursor ?? 'start'),
          attempt: 1, ok: false, httpStatus: r.httpStatus ?? null,
          error: r.error, config: s.config, payload: { page },
        });
        throw new ProblemException(502, 'service_unavailable', {
          detail: r.error ?? 'provider request failed',
        });
      }
      const { items, nextCursor } = provider === 'adobe_sign'
        ? adobePage(r.json, 'userAgreementList')
        : adobePage(r.json, 'items');
      counts.pages += 1;
      for (const item of items) {
        counts.seen += 1;
        const externalId = typeof item.id === 'string' ? item.id
          : typeof item.external_id === 'string' ? item.external_id : null;
        if (!externalId) { counts.unknown_external_id += 1; continue; }
        const rawStatus = typeof item.status === 'string' ? item.status : '';
        const status = provider === 'adobe_sign'
          ? (ADOBE_STATUS_MAP[rawStatus] ?? rawStatus.toLowerCase())
          : rawStatus.toLowerCase();
        const fields = Array.isArray(item.formFields) ? item.formFields : [];
        const mergeFields = Array.isArray(item.mergeFieldInfo) ? item.mergeFieldInfo : [];
        const providerFields = reverseFieldMapping(this.esignFieldMapping(s.config),
          Object.fromEntries([
            ...fields
              .filter((f): f is Json => !!f && typeof f === 'object')
              .filter((f) => typeof f.name === 'string')
              .map((f) => [f.name as string, f.value ?? null] as const),
            ...mergeFields
              .filter((f): f is Json => !!f && typeof f === 'object')
              .filter((f) => typeof f.fieldName === 'string')
              .map((f) => [f.fieldName as string, f.defaultValue ?? null] as const),
          ]));
        const applied = await this.door(Prisma.sql`SELECT esign_apply_inbound(
          ${JSON.stringify({
            external_id: externalId, status,
            conflict_policy: this.esignConflictPolicy(s.config),
            provider_fields: providerFields,
            provider_updated_at: typeof item.modifiedDate === 'string'
              ? item.modifiedDate : null,
          })}::jsonb) AS r`);
        const outcome = String(applied.outcome ?? 'unknown_external_id');
        if (outcome in counts) counts[outcome as keyof typeof counts] += 1;
      }
      if (!nextCursor || nextCursor === cursor) { cursor = nextCursor; break; }
      cursor = nextCursor;
    }
    await this.door(Prisma.sql`SELECT esign_sync_state_save(${JSON.stringify({
      provider, cursor, counts,
    })}::jsonb) AS r`);
    await this.recordEsignDelivery({
      provider, operation: 'sync_pull',
      idempotencyKey: esignOperationKey(provider, 'sync_pull', 'complete'),
      attempt: 1, ok: true, httpStatus: 200, error: null,
      config: s.config, payload: counts,
    });
    return { provider, ...counts, cursor, reason: b.reason };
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
    if (b.enabled) this.requireEsignProof(global.config, global.secret);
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
    const resolved = (LEGACY_EXT_KIND_ALIASES as Record<string, string>)[raw] ?? raw;
    if (resolved !== 'erp' && resolved !== 'jira') throw problems.notFound();
    return resolved;
  }

  // ---- Jira mapping (migration 9625): the stored issue_type_map / status_map. An empty map
  // means the provider default; an unmapped value passes through unchanged. ----
  private jiraIssueType(entityType: string, config: Json): string | undefined {
    const map = config.issue_type_map as Record<string, string> | undefined;
    return map && typeof map === 'object' ? map[entityType] : undefined;
  }

  private jiraStatus(localStatus: string, config: Json): string {
    const map = config.status_map as Record<string, string> | undefined;
    return map && typeof map === 'object' && typeof map[localStatus] === 'string'
      ? (map[localStatus] as string) : localStatus;
  }

  private jiraLocalStatus(jiraStatus: string, config: Json): string {
    const map = config.status_map as Record<string, string> | undefined;
    if (map && typeof map === 'object') {
      for (const [local, remote] of Object.entries(map)) if (remote === jiraStatus) return local;
    }
    return jiraStatus;
  }

  private jiraEntityType(issueType: string, config: Json): string | undefined {
    const map = config.issue_type_map as Record<string, string> | undefined;
    if (map && typeof map === 'object') {
      for (const [entity, remote] of Object.entries(map)) if (remote === issueType) return entity;
    }
    return undefined;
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

  /** Pushes one link to the provider and records the result; the event log is the audit trail.
   * For Jira the mapped issue type and status ride in the stored event payload as well as in the
   * provider body, so the audit trail shows what was actually sent. */
  async pushLink(rawKind: string, linkId: string, raw: unknown): Promise<Json> {
    const system = this.syncKind(rawKind);
    parse(z.string().uuid(), linkId);
    const b = parse(pushBody, raw);
    const cfg = await this.setting(system);
    if (!cfg.enabled) {
      throw new ProblemException(403, 'action_forbidden', { detail: 'This integration is off. Enable it in Settings to push.' });
    }
    if (cfg.config.direction === 'inbound') {
      throw new ProblemException(403, 'action_forbidden', { detail: 'This integration is inbound only. Change its direction in Settings to push.' });
    }
    if (system === 'erp' && typeof cfg.config.company_code !== 'string') {
      throw new ProblemException(403, 'action_forbidden', { detail: 'This integration is not fully configured.' });
    }
    // Jira (migration 9625): map the entity to its Jira issue type and the payload status to its
    // Jira status before anything is stored or sent; unmapped values pass through unchanged.
    const storedPayload: Json = { ...b.payload };
    if (system === 'jira') {
      const links = await this.door(Prisma.sql`SELECT sync_links_json(${system}::text) AS r`);
      const link = ((links.items as Json[]) ?? []).find((l) => l.id === linkId);
      if (link) {
        const issueType = this.jiraIssueType(link.entity_type as string, cfg.config);
        if (issueType) storedPayload.issue_type = issueType;
        const localStatus = storedPayload.status;
        if (typeof localStatus === 'string' && localStatus) {
          storedPayload.status = this.jiraStatus(localStatus, cfg.config);
        }
      }
    }
    const ev = await this.door(Prisma.sql`SELECT sync_event_outbound(${linkId}::uuid, ${randomUUID()}::text,
      ${JSON.stringify(storedPayload)}::jsonb, ${b.reason}::text) AS r`);
    // One provider-call path for the manual push and the scheduled tick alike:
    // SAP/Oracle go through their native adapter, never the generic POST /sync.
    // Jira keeps its carrier's generic sync POST (the scheduled tick uses the real REST
    // push); ERP goes through the one native-aware provider path.
    const error = system === 'jira'
      ? (!cfg.secret || typeof cfg.config.base_url !== 'string'
        ? 'integration is not fully configured'
        : await postProviderSync(cfg.config, cfg.secret, {
          system, entity_type: ev.entity_type, local_id: ev.local_id,
          external_id: ev.external_id, external_key: ev.external_key, payload: storedPayload,
          project_key: cfg.config.project_key,
          ...(typeof storedPayload.issue_type === 'string' ? { issue_type: storedPayload.issue_type } : {}),
          ...(typeof storedPayload.status === 'string' ? { status: storedPayload.status } : {}),
        }))
      : await this.pushToProvider(system, cfg, ev, storedPayload);
    const marked = await this.door(Prisma.sql`SELECT sync_event_mark(${ev.event_id as string}::uuid,
      ${error ? 'failed' : 'sent'}::text, ${error ?? 'pushed'}::text) AS r`);
    return { ...ev, ...marked };
  }

  /**
   * One push attempt to the provider; null when the provider accepted it, else the error to record.
   * The ERP push carries the company code (the enable gate in saveSetting refuses an ERP integration
   * without one; a row enabled before the gate is still refused here). Never throws.
   */
  private async pushToProvider(system: 'erp' | 'jira', s: { config: Json; secret: string | null },
    ev: Json, payload: Json): Promise<string | null> {
    const authHeaders = system === 'erp'
      ? erpAuthHeaders(erpAuthFromConfig(s.config), s.secret)
      : { authorization: `Bearer ${s.secret}` };
    const needsSecret = system !== 'erp' || erpAuthFromConfig(s.config).type !== 'none';
    if ((needsSecret && !s.secret) || typeof s.config.base_url !== 'string') return 'integration is not fully configured';
    if (system === 'erp' && typeof s.config.company_code !== 'string') return 'integration is not fully configured';
    if (system === 'erp') {
      const provider = erpProviderFromConfig(s.config);
      if (isNativeErpProvider(provider)) {
        if (!s.secret || erpAuthFromConfig(s.config).type === 'none') {
          return 'integration is not fully configured: the native ERP adapter requires a sealed credential';
        }
        return pushNativeErpPayload(erpNativeConfig(s.config, provider), s.config.base_url as string, authHeaders, payload);
      }
    }
    const url = `${s.config.base_url.replace(/\/$/, '')}${(s.config.push_path as string) ?? '/sync'}`;
    try {
      const res = await this.pinnedFetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...authHeaders },
        body: JSON.stringify({
          system, entity_type: ev.entity_type, local_id: ev.local_id,
          external_id: ev.external_id, external_key: ev.external_key, payload,
          ...(system === 'jira' ? { project_key: s.config.project_key, ...(typeof payload.issue_type === 'string' ? { issue_type: payload.issue_type } : {}), ...(typeof payload.status === 'string' ? { status: payload.status } : {}) } : { company_code: s.config.company_code, provider: typeof s.config.erp_provider === 'string' ? s.config.erp_provider : 'generic' }),
        }),
      });
      if (!res.ok) return `provider answered ${res.status}`;
      return null;
    } catch (e) {
      return e instanceof Error && e.message.startsWith('provider URL refused') ? e.message : 'provider request failed';
    }
  }

  /** Runs a sync now for one system (System Admin): pushes every link that is due, ignoring the schedule. */
  async runSyncNow(rawKind: string, raw: unknown): Promise<Json> {
    const system = this.syncKind(rawKind);
    // Jira has its own pass (direction, conflict policy, pull, run record): the generic
    // :kind/sync-runs route must never shadow it with the push-only ERP shape.
    if (system === 'jira') return this.jiraSyncNow(raw);
    const b = parse(z.object({ reason }).strict(), raw);
    const s = await this.setting(system);
    if (!s.enabled) {
      throw new ProblemException(403, 'action_forbidden', { detail: 'This integration is off. A System Admin enables it in Settings first.' });
    }
    if (!s.secret || typeof s.config.base_url !== 'string'
      || (system === 'erp' && typeof s.config.company_code !== 'string')) {
      throw new ProblemException(403, 'action_forbidden', { detail: 'This integration is not fully configured.' });
    }
    const due = await this.door(Prisma.sql`SELECT sync_links_due(${system}::text) AS r`);
    const items = ((due.items as Json[]) ?? []).slice(0, SYNC_TICK_MAX_LINKS);
    const results: Json[] = [];
    let pushed = 0;
    let failed = 0;
    for (const link of items) {
      const r = await this.pushLink(system, String(link.id),
        { payload: (link.payload as Json) ?? {}, reason: b.reason });
      if (r.status === 'sent') pushed++;
      else failed++;
      results.push({ link_id: link.id, status: r.status, note: (r as Json).note ?? null });
    }
    return { system, due: items.length, pushed, failed, results };
  }

  /**
   * The timer's pass: one tick for ERP (Jira keeps its own jira_sync tick), one job_runs row (`ext_sync`) when anything was due.
   * Never throws; a failed system is logged and the other still runs.
   */
  runSyncTickPass(): Promise<{ systems: ExtSyncTickResult[] }> {
    if (this.syncBusy) return this.syncBusy;
    const p = this.syncTickPass().finally(() => {
      this.syncBusy = null;
    });
    this.syncBusy = p;
    return p;
  }

  private async syncTickPass(): Promise<{ systems: ExtSyncTickResult[] }> {
    let systems: ExtSyncTickResult[];
    try {
      systems = (await this.runSyncTick()).systems;
    } catch (e) {
      this.log.warn(`scheduled sync tick failed: ${e instanceof Error ? e.message.split('\n')[0] : 'failed'}`);
      return { systems: [] };
    }
    const due = systems.reduce((n, s) => n + s.due, 0);
    if (due === 0) return { systems };
    const run = await this.runs.start('ext_sync');
    const pushed = systems.reduce((n, s) => n + s.pushed, 0);
    const failed = systems.reduce((n, s) => n + s.failed, 0);
    await this.runs.finish(run, failed > 0 && pushed === 0 ? 'failed' : 'ok', due,
      failed > 0 ? `${failed} sync push(es) failed` : null,
      { pushed, failed, systems: systems.map((s) => ({ system: s.system, due: s.due, pushed: s.pushed, failed: s.failed })) });
    return { systems };
  }

  /**
   * One scheduled-sync tick for one system, or both when no kind is given. Reads the stored setting as the
   * signed ext_sync_tick job (migration 96311), so it runs with no signed-in person. A system that is off,
   * has no sync_interval_minutes, or is not fully configured is skipped, never pushed.
   */
  async runSyncTick(rawKind?: string): Promise<{ systems: ExtSyncTickResult[] }> {
    // ERP only: Jira's scheduled pass is the jira_sync registry tick (direction, pull, run record).
    const systems = rawKind === undefined ? (['erp'] as const) : [this.syncKind(rawKind)];
    const out: ExtSyncTickResult[] = [];
    for (const system of systems) {
      try {
        out.push(await this.syncTickOne(system));
      } catch (e) {
        this.log.warn(`scheduled sync tick failed for ${system}: ${e instanceof Error ? e.message.split('\n')[0] : 'failed'}`);
        out.push({ system, due: 0, pushed: 0, failed: 0, skipped: 'error' });
      }
    }
    return { systems: out };
  }

  private async syncTickOne(system: 'erp' | 'jira'): Promise<ExtSyncTickResult> {
    const none = (skipped: ExtSyncTickResult['skipped']): ExtSyncTickResult =>
      ({ system, due: 0, pushed: 0, failed: 0, skipped });
    const s = await this.setting(system, true, 'ext_sync_tick');
    if (!s.enabled) return none('off');
    const interval = typeof s.config.sync_interval_minutes === 'number' ? s.config.sync_interval_minutes : null;
    if (!interval) return none('no_interval');
    if (!s.secret || typeof s.config.base_url !== 'string'
      || (system === 'erp' && typeof s.config.company_code !== 'string')) {
      this.log.warn(`scheduled sync skipped for ${system}: integration is not fully configured`);
      return none('not_configured');
    }
    const due = await this.doorJob(Prisma.sql`SELECT sync_links_due(${system}::text, ${interval}::int) AS r`, 'ext_sync_tick');
    const items = ((due.items as Json[]) ?? []).slice(0, SYNC_TICK_MAX_LINKS);
    let pushed = 0;
    let failed = 0;
    for (const link of items) {
      if (await this.pushDueLink(system, s, link)) pushed++;
      else failed++;
    }
    return { system, due: items.length, pushed, failed, skipped: null };
  }

  /** One due link, pushed as the signed ext_sync_tick job and recorded in the event log. Never throws. */
  private async pushDueLink(system: 'erp' | 'jira', s: { config: Json; secret: string | null }, link: Json): Promise<boolean> {
    try {
      const ev = await this.doorJob(Prisma.sql`SELECT sync_event_outbound(${String(link.id)}::uuid, ${randomUUID()}::text,
        ${JSON.stringify((link.payload as Json) ?? {})}::jsonb, ${'Scheduled sync.'}::text) AS r`, 'ext_sync_tick');
      const error = await this.pushToProvider(system, s, ev, (link.payload as Json) ?? {});
      await this.doorJob(Prisma.sql`SELECT sync_event_mark(${String(ev.event_id)}::uuid,
        ${error ? 'failed' : 'sent'}::text, ${error ?? 'pushed'}::text) AS r`, 'ext_sync_tick');
      return !error;
    } catch (e) {
      this.log.warn(`scheduled sync push failed for ${system} link ${String(link.id)}: ${e instanceof Error ? e.message.split('\n')[0] : 'failed'}`);
      return false;
    }
  }

  private async requireWebhook(kind: ExtKind, rawBody: Buffer | undefined, signature: string | undefined, ip: string | null): Promise<void> {
    const wait = await this.limiter.hit(`ext-webhook:${kind}:ip:${ip ?? 'unknown'}`, PUBLIC_LIMIT);
    if (wait) throw problems.rateLimited(wait);
    const s = await this.setting(kind, true);
    if (!s.enabled || !s.secret) throw problems.unauthenticated('This integration is off.');
    const given = (signature ?? '').trim().toLowerCase().replace(/^sha256=/, '');
    const signingKey = kind === 'jira' ? jiraSecrets(s.secret).apiToken : s.secret;
    const expected = createHmac('sha256', signingKey).update(rawBody ?? Buffer.alloc(0)).digest('hex');
    const ok = /^[0-9a-f]{64}$/.test(given) && timingSafeEqual(Buffer.from(given, 'hex'), Buffer.from(expected, 'hex'));
    if (!ok) throw problems.unauthenticated('The webhook signature does not match.');
  }

  async syncWebhook(rawKind: string, rawBody: Buffer | undefined, signature: string | undefined,
    delivery: string | undefined, body: Json, ip: string | null): Promise<Json> {
    const system = this.syncKind(rawKind);
    await this.requireWebhook(system, rawBody, signature, ip);
    const cfg = await this.setting(system, true);
    if (cfg.config.direction === 'outbound') {
      throw new ProblemException(403, 'action_forbidden', { detail: 'This integration is outbound only. Change its direction in Settings to receive.' });
    }
    // Jira (migration 9625): translate the Jira status and issue type back through the stored
    // maps, and let the stored conflict_policy decide a conflict. ERP keeps the original door.
    if (system === 'jira') {
      const s = await this.setting('jira', true);
      const policy = (s.config.conflict_policy as string) ?? 'manual';
      const incoming = (body.payload as Json) ?? {};
      const fields = (incoming.fields as Json) ?? {};
      const remoteIssueType = typeof body.issue_type === 'string' ? body.issue_type
        : typeof (fields.issuetype as Json)?.name === 'string' ? ((fields.issuetype as Json).name as string) : undefined;
      const remoteStatus = typeof body.status === 'string' ? body.status
        : typeof (fields.status as Json)?.name === 'string' ? ((fields.status as Json).name as string)
        : typeof incoming.status === 'string' ? (incoming.status as string) : undefined;
      const mapped: Json = { ...incoming };
      if (typeof remoteStatus === 'string' && remoteStatus) {
        mapped.local_status = this.jiraLocalStatus(remoteStatus, s.config);
      }
      if (typeof remoteIssueType === 'string' && remoteIssueType) mapped.issue_type = remoteIssueType;
      const payload = {
        system,
        event_type: typeof body.event_type === 'string' ? body.event_type : 'update',
        external_id: body.external_id, external_key: body.external_key,
        entity_type: typeof body.entity_type === 'string' ? body.entity_type
          : (typeof remoteIssueType === 'string' ? this.jiraEntityType(remoteIssueType, s.config) : undefined),
        local_id: body.local_id,
        external_version: body.external_version, base_version: body.base_version,
        // Replay closure: the dedup key is bound to the signed bytes, never to the unsigned delivery header.
        dedup_key: createHash('sha256').update(rawBody ?? Buffer.alloc(0)).digest('hex'),
        payload: mapped,
      };
      return this.doorJob(Prisma.sql`SELECT jira_sync_inbound(${JSON.stringify(payload)}::jsonb, ${policy}::text) AS r`, 'sync_inbound');
    }
    if (system === 'erp') {
      const s = await this.setting(system, true);
      const configured = typeof s.config.company_code === 'string' ? s.config.company_code : '';
      const given = typeof body.company_code === 'string' ? body.company_code.trim() : '';
      if (!configured || given !== configured) {
        throw new ProblemException(403, 'action_forbidden', { detail: 'The ERP company code does not match the configured company; nothing was applied.' });
      }
      const provider = typeof s.config.erp_provider === 'string' ? s.config.erp_provider : 'generic';
      const givenProvider = typeof body.provider === 'string' ? body.provider.trim() : '';
      if (givenProvider && givenProvider !== provider) {
        throw new ProblemException(403, 'action_forbidden', { detail: 'The ERP provider does not match the configured provider; nothing was applied.' });
      }
    }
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
        const upsert = Prisma.sql`SELECT intfw_subscription_upsert(${JSON.stringify({
          connection_key: 'teams', provider: 'microsoft_teams', resource: r.resource,
          external_id: typeof created.id === 'string' ? created.id : null,
          notification_url: notificationUrl,
          client_state_hash: createHash('sha256').update(clientState).digest('hex'),
          status: 'active',
          expires_at: typeof created.expirationDateTime === 'string' ? created.expirationDateTime : expires,
          payload: { event: r.event },
        })}::jsonb, ${reasonText}::text) AS r`;
        const saved = await (job ? this.doorJob(upsert, 'connector_maintenance') : this.door(upsert));
        out.push({ event: r.event, ok: true, subscription: saved });
      } catch (e) {
        const detail = e instanceof Error ? e.message : 'subscription registration failed';
        const failedUpsert = Prisma.sql`SELECT intfw_subscription_upsert(${JSON.stringify({
          connection_key: 'teams', provider: 'microsoft_teams', resource: r.resource,
          notification_url: notificationUrl, status: 'failed', last_error: detail,
          payload: { event: r.event },
        })}::jsonb, ${reasonText}::text) AS r`;
        await (job ? this.doorJob(failedUpsert, 'connector_maintenance') : this.door(failedUpsert))
          .catch(() => undefined);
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
      return this.teamsMeetingMark(meetingId, {
        status: 'created', graph_event_id: event.id, join_url: joinUrl, organizer_upn: config.organizer_upn,
        payload: { webLink: event.webLink ?? null },
      }, b.reason);
    } catch (e) {
      return this.teamsMeetingMark(meetingId, {
        status: 'failed', error: e instanceof Error ? e.message : 'graph request failed',
      }, b.reason);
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
      return this.teamsMeetingMark(meetingId, {
        status: 'created', graph_event_id: link.graph_event_id,
      }, b.reason);
    } catch (e) {
      return this.teamsMeetingMark(meetingId, {
        status: 'failed', error: e instanceof Error ? e.message : 'graph request failed',
      }, b.reason);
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
        return this.teamsMeetingMark(meetingId, {
          status: 'failed', error: e instanceof Error ? e.message : 'graph request failed',
        }, b.reason);
      }
    }
    return this.teamsMeetingMark(meetingId, {
      status: 'cancelled',
    }, b.reason);
  }

  private teamsMeetingMark(meetingId: string, payload: Json, reason: string): Promise<Json> {
    return this.door(Prisma.sql`SELECT teams_meeting_mark(${meetingId}::uuid, ${JSON.stringify(payload)}::jsonb, ${reason}::text) AS r`);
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

  /** 99986 scheduler pass: queued Teams events and automatic meetings drain every minute
   *  once the admin has activated the kind (timer started in onApplicationBootstrap). */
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
      const res = await this.pinnedFetch(webhookUrl, {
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
      const { error, externalId } = await this.slackPost(s.config, { webhook_url: webhookUrl, bot_token: botToken }, { channel: typeof s.config.channel === 'string' ? s.config.channel : '', ...b });
      await this.doorJob(Prisma.sql`SELECT slack_message_mark_job(${String(m.id)}::uuid,
        ${error ? 'failed' : 'sent'}::text, ${error ?? 'dispatched by scheduler'}::text,
        ${externalId}::text) AS r`, 'slack_dispatch').catch(() => undefined);
      if (error) failed += 1; else sent += 1;
    }
    return { sent, failed };
  }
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

  // ---- Jira scheduled sync (FT-42, migration 9625): the consumer of direction,
  // conflict_policy and sync_interval_minutes. The tick runs every 5 minutes (JobsService,
  // registry code jira_sync) and starts a pass only when jira_sync_tick_due(); the manual
  // run-now door bypasses the interval, never the enabled/config checks. One pass already
  // running blocks a second one. A provider failure on one link never aborts the pass. ----
  /** Tests the Jira connection for real before activation: the draft config/secret from the
   *  settings screen when given, else the stored ones, against the Jira project endpoint over
   *  the same pinned-https, public-address-checked path the sync uses. The secret is never
   *  returned; a provider failure answers ok:false with the reason, never a silent pass. */
  async jiraTestConnection(raw: unknown): Promise<Json> {
    await this.listSettings();
    const b = parse(jiraTestBody, raw);
    const s = await this.setting('jira');
    const config: Json = { ...s.config, ...(b.config ?? {}) };
    // A draft envelope part (api_token and/or webhook_secret) merges over the stored
    // envelope; a plain draft token replaces the api_token only.
    let secret = s.secret;
    if (b.secret) {
      const draft = jiraSecrets(b.secret);
      const stored = jiraSecrets(s.secret);
      secret = JSON.stringify({
        api_token: draft.apiToken || stored.apiToken,
        ...(draft.webhookSecret || stored.webhookSecret
          ? { webhook_secret: draft.webhookSecret || stored.webhookSecret } : {}),
      });
    }
    const baseUrl = typeof config.base_url === 'string' ? config.base_url : '';
    const projectKey = typeof config.project_key === 'string' ? config.project_key : '';
    if (!baseUrl) {
      throw problems.validation([{ path: '/config/base_url', code: 'invalid', message: 'A base URL is required to test this integration.' }]);
    }
    if (!projectKey) {
      throw problems.validation([{ path: '/config/project_key', code: 'invalid', message: 'A project key is required to test this integration.' }]);
    }
    if (!secret) {
      throw problems.validation([{ path: '/secret', code: 'invalid', message: 'A secret is required to test this integration.' }]);
    }
    const testedAt = new Date().toISOString();
    const url = `${baseUrl.replace(/\/$/, '')}/rest/api/3/project/${encodeURIComponent(projectKey)}`;
    const resolved = await resolveWebhookUrl(url);
    if ('error' in resolved) {
      await this.jiraClearActivationProof(baseUrl, projectKey, secret, b.reason);
      return { ok: false, project_key: projectKey, error: `provider URL refused: ${resolved.error}`, tested_at: testedAt };
    }
    try {
      const res = await requestPinnedHttpsBody(resolved.target, {
        method: 'GET',
        headers: { Authorization: jiraAuthHeader(config, secret), Accept: 'application/json' },
        timeoutMs: 10_000, maxResponseBytes: 1_000_000,
      });
      if (res.status < 200 || res.status >= 300) {
        await this.jiraClearActivationProof(baseUrl, projectKey, secret, b.reason);
        return { ok: false, project_key: projectKey, status: res.status, error: `provider answered ${res.status}`, tested_at: testedAt };
      }
      let name: string | undefined;
      try {
        const data = JSON.parse(res.body.toString('utf8')) as Json;
        if (typeof data.name === 'string') name = data.name;
      } catch { /* a 2xx with a non-JSON body still proves the connection */ }
      const proofExpiresAt = Date.now() + JIRA_ACTIVATION_PROOF_TTL_MS;
      try {
        // Persist the proof against the freshest stored row, preserving its enabled state,
        // config and sealed secret; only the server-only proof entry changes.
        const fresh = await this.setting('jira');
        const freshConfig = { ...withoutJiraActivationProof(fresh.config),
          [JIRA_ACTIVATION_PROOF_KEY]: jiraActivationProof(this.encKey(), baseUrl, projectKey, jiraSecrets(secret).apiToken, proofExpiresAt) };
        await this.door(Prisma.sql`SELECT ext_setting_save('jira'::text, ${fresh.enabled}::boolean,
          ${JSON.stringify(freshConfig)}::jsonb, ${null}::text, false::boolean, ${b.reason}::text) AS r`);
      } catch {
        return { ok: false, project_key: projectKey, tested_at: testedAt,
          error: 'the connection test succeeded but its activation proof could not be stored; test again' };
      }
      return { ok: true, project_key: projectKey, ...(name ? { project_name: name } : {}), status: res.status,
        tested_at: testedAt, activation_proof_expires_at: new Date(proofExpiresAt).toISOString() };
    } catch {
      await this.jiraClearActivationProof(baseUrl, projectKey, secret, b.reason);
      return { ok: false, project_key: projectKey, error: 'provider request failed', tested_at: testedAt };
    }
  }

  /** A failed test of the exact connection an earlier proof covers revokes that proof, so a
   *  stale success can never activate a connection that has just failed. Best effort: the
   *  failure result is returned either way and activation still fails closed without a proof. */
  private async jiraClearActivationProof(baseUrl: string, projectKey: string, secret: string, reason: string): Promise<void> {
    try {
      const fresh = await this.setting('jira');
      const proof = fresh.config[JIRA_ACTIVATION_PROOF_KEY];
      if (!jiraActivationProofValid(this.encKey(), proof, baseUrl, projectKey, jiraSecrets(secret).apiToken)) return;
      await this.door(Prisma.sql`SELECT ext_setting_save('jira'::text, ${fresh.enabled}::boolean,
        ${JSON.stringify(withoutJiraActivationProof(fresh.config))}::jsonb, ${null}::text, false::boolean, ${reason}::text) AS r`);
    } catch { /* the failed test result stands; no proof is created here */ }
  }

  /** Native Jira webhook delivery (public): X-Hub-Signature verified against the
   *  sealed webhook secret, webhookEvent/issue/changelog translated through the
   *  stored maps into the policy-aware inbound door. Fail closed when the kind or
   *  the webhook switch is off, no webhook secret is stored, the signature does
   *  not match, or the issue belongs to another project. Replay-safe: the dedup
   *  key is bound to the signed bytes. */
  async jiraWebhook(rawBody: Buffer | undefined, signature: string | undefined,
    identifier: string | undefined, body: Json, ip: string | null): Promise<Json> {
    const wait = await this.limiter.hit(`ext-webhook:jira-native:ip:${ip ?? 'unknown'}`, PUBLIC_LIMIT);
    if (wait) throw problems.rateLimited(wait);
    const s = await this.setting('jira', true);
    const { webhookSecret } = jiraSecrets(s.secret);
    if (!s.enabled || s.config.webhook_enabled !== true || !webhookSecret) {
      throw problems.unauthenticated('The Jira webhook is off.');
    }
    if (!verifyJiraWebhookSignature(webhookSecret, rawBody, signature)) {
      throw problems.unauthenticated('The webhook signature does not match.');
    }
    const parsed = parseJiraWebhook(body, s.config);
    if (!parsed) {
      throw problems.validation([{ path: '/issue', code: 'invalid', message: 'The Jira webhook payload carries no issue identity.' }]);
    }
    const projectKey = typeof s.config.project_key === 'string' ? s.config.project_key : '';
    if (projectKey && typeof parsed.project_key === 'string' && parsed.project_key !== projectKey) {
      throw problems.validation([{ path: '/issue/fields/project/key', code: 'invalid',
        message: 'The Jira webhook issue belongs to another project.' }]);
    }
    const events = Array.isArray(s.config.webhook_events) ? s.config.webhook_events as string[] : [];
    if (events.length && !events.includes(String(parsed.event_type))) {
      return { ok: true, ignored: true, event_type: parsed.event_type };
    }
    const policy = (s.config.conflict_policy as string) ?? 'manual';
    const payload = {
      system: 'jira', event_type: parsed.event_type,
      external_id: parsed.external_id, external_key: parsed.external_key,
      entity_type: parsed.entity_type,
      external_version: parsed.updated,
      dedup_key: createHash('sha256').update(rawBody ?? Buffer.alloc(0)).digest('hex'),
      payload: { ...parsed, webhook_identifier: identifier ?? null },
    };
    return this.doorJob(Prisma.sql`SELECT jira_sync_inbound(${JSON.stringify(payload)}::jsonb, ${policy}::text) AS r`, 'sync_inbound');
  }

  /** One REST API v3 call for webhook registration management (admin doors). */
  private async jiraRestCall(method: string, path: string, data?: Json): Promise<{ status: number; json: Json }> {
    const s = await this.setting('jira');
    const baseUrl = typeof s.config.base_url === 'string' ? s.config.base_url.replace(/\/$/, '') : '';
    if (!baseUrl || !jiraSecrets(s.secret).apiToken) {
      throw new ProblemException(403, 'action_forbidden',
        { detail: 'Jira is not configured. A System Admin enters the base URL and API token in Settings first.' });
    }
    const resolved = await resolveWebhookUrl(`${baseUrl}${path}`);
    if ('error' in resolved) {
      throw problems.validation([{ path: '/config/base_url', code: 'invalid', message: `provider URL refused: ${resolved.error}` }]);
    }
    const res = await requestPinnedHttpsBody(resolved.target, {
      method,
      headers: { 'Content-Type': 'application/json', Accept: 'application/json', Authorization: jiraAuthHeader(s.config, s.secret) },
      ...(data ? { body: JSON.stringify(data) } : {}),
      timeoutMs: 15_000, maxResponseBytes: 1_000_000,
    });
    let json: Json = {};
    try { json = JSON.parse(res.body.toString('utf8')) as Json; } catch { /* empty body is fine */ }
    return { status: res.status, json };
  }

  /** Lists the dynamic webhooks registered at Jira for this app (REST API v3). */
  async jiraWebhookRegistrations(): Promise<Json> {
    await this.listSettings();
    const r = await this.jiraRestCall('GET', '/rest/api/3/webhook');
    if (r.status < 200 || r.status >= 300) {
      throw new ProblemException(502, 'service_unavailable', { detail: `Jira answered ${r.status} listing webhooks.` });
    }
    return { items: Array.isArray(r.json.values) ? r.json.values : [], total: r.json.total ?? null };
  }

  /** Registers this system's public callback at Jira (REST API v3 POST /webhook)
   *  for the configured events and JQL filter, signed with the webhook secret. */
  async jiraWebhookRegistrationCreate(raw: unknown): Promise<Json> {
    await this.listSettings();
    parse(reasonBody, raw);
    const s = await this.setting('jira');
    const url = typeof s.config.webhook_url === 'string' ? s.config.webhook_url : '';
    if (!url) {
      throw problems.validation([{ path: '/config/webhook_url', code: 'invalid',
        message: 'The public webhook callback URL is required to register the Jira webhook.' }]);
    }
    const { webhookSecret } = jiraSecrets(s.secret);
    if (!webhookSecret) {
      throw problems.validation([{ path: '/secret/webhook_secret', code: 'invalid',
        message: 'A webhook secret is required to register the Jira webhook.' }]);
    }
    const events = Array.isArray(s.config.webhook_events) && s.config.webhook_events.length
      ? s.config.webhook_events as string[]
      : ['jira:issue_created', 'jira:issue_updated', 'jira:issue_deleted'];
    const projectKey = typeof s.config.project_key === 'string' ? s.config.project_key : '';
    const jql = typeof s.config.webhook_jql === 'string' && s.config.webhook_jql
      ? s.config.webhook_jql : (projectKey ? `project = ${projectKey}` : undefined);
    const r = await this.jiraRestCall('POST', '/rest/api/3/webhook', {
      url, secret: webhookSecret,
      webhooks: [{ events, ...(jql ? { jqlFilter: jql } : {}) }],
    });
    if (r.status < 200 || r.status >= 300) {
      throw new ProblemException(502, 'service_unavailable', { detail: `Jira answered ${r.status} registering the webhook.` });
    }
    return { registered: true, url, events, jql: jql ?? null, result: r.json };
  }

  /** Removes one dynamic webhook registration at Jira (REST API v3 DELETE). */
  async jiraWebhookRegistrationDelete(id: string, raw: unknown): Promise<Json> {
    await this.listSettings();
    parse(reasonBody, raw);
    if (!/^[0-9]{1,20}$/.test(id)) {
      throw problems.validation([{ path: '/id', code: 'invalid', message: 'A numeric Jira webhook id is required.' }]);
    }
    const r = await this.jiraRestCall('DELETE', `/rest/api/3/webhook/${encodeURIComponent(id)}`);
    if (r.status < 200 || r.status >= 300) {
      throw new ProblemException(502, 'service_unavailable', { detail: `Jira answered ${r.status} deleting the webhook.` });
    }
    return { deleted: true, id };
  }

  /** Deletes the Jira connection: disabled, config emptied and the sealed secret wiped in one
   *  audited save through the same settings door. Sync links and run history stay as records;
   *  nothing can sync, push or answer a webhook until an admin enters new settings. */
  async jiraDeleteConnection(raw: unknown): Promise<Json> {
    const b = parse(z.object({ reason }).strict(), raw);
    const saved = await this.door(Prisma.sql`SELECT ext_setting_save('jira'::text, false::boolean,
      '{}'::jsonb, ${null}::text, true::boolean, ${b.reason}::text) AS r`);
    return { ...saved, kind: 'jira', enabled: false, config: {}, has_secret: false, deleted: true };
  }

  /** The system-generated Jira import template: identity, version and the exact row structure
   *  the import accepts, with required and optional fields named. */
  async jiraImportTemplate(): Promise<Json> {
    await this.listSettings();
    const s = await this.setting('jira');
    return {
      template: 'jira-import',
      version: 1,
      system: 'jira',
      project_key: typeof s.config.project_key === 'string' ? s.config.project_key : null,
      fields: [
        { name: 'entity_type', required: true, type: 'enum', values: ['task', 'record', 'site', 'contractor', 'invoice', 'document'] },
        { name: 'local_id', required: true, type: 'string', max_length: 200 },
        { name: 'external_id', required: true, type: 'string', max_length: 512 },
        { name: 'external_key', required: false, type: 'string', max_length: 200 },
        { name: 'direction', required: false, type: 'enum', values: ['two_way', 'inbound', 'outbound'], default: 'two_way' },
        { name: 'local_version', required: false, type: 'string', max_length: 200 },
        { name: 'external_version', required: false, type: 'string', max_length: 200 },
        { name: 'payload', required: false, type: 'object', default: {} },
      ],
      example_row: { entity_type: 'task', local_id: 'task-id', external_id: '10001', external_key: 'OPS-1', direction: 'two_way' },
      maps: {
        issue_type_map: (s.config.issue_type_map as Json | undefined) ?? {},
        status_map: (s.config.status_map as Json | undefined) ?? {},
      },
      modes: ['preview', 'apply'],
      requires_confirmation_for_apply: true,
      rows: [],
    };
  }

  /** Separate door from Jira sync: wrong template/version/project refused whole; a row keyed to
   *  another project is out of scope. Preview classifies new/duplicate/conflict/rejected writing
   *  nothing; apply is atomic — any conflict/rejected refuses whole, clean file writes once. */
  async jiraImport(raw: unknown): Promise<Json> {
    await this.listSettings();
    const b = parse(jiraImportBody, raw);
    const s = await this.setting('jira');
    const configured = typeof s.config.project_key === 'string' ? s.config.project_key : '';
    if (!configured || b.project_key !== configured) {
      throw problems.validation([{ path: '/project_key', code: 'invalid', message: 'The file belongs to another Jira project; nothing was applied.' }]);
    }
    const existing = await this.door(Prisma.sql`SELECT sync_links_json('jira'::text) AS r`);
    const stored = ((existing.items as Json[]) ?? []).map((l) => ({
      entity_type: String(l.entity_type ?? ''), local_id: String(l.local_id ?? ''), external_id: String(l.external_id ?? ''),
    }));
    const seen = new Set<string>(); const items: Json[] = []; const errors: Json[] = [];
    const toWrite: { row: number; data: z.infer<typeof jiraImportRow> }[] = [];
    let duplicates = 0; let conflicts = 0;
    for (let i = 0; i < b.rows.length; i += 1) {
      const parsed = jiraImportRow.safeParse(b.rows[i]);
      if (!parsed.success) { errors.push({ row: i + 1, status: 'rejected', error: parsed.error.issues.map((x) => `${x.path.join('.') || 'row'}: ${x.message}`).join('; ') }); continue; }
      const d = parsed.data;
      if (d.external_key && !d.external_key.startsWith(`${configured}-`)) {
        errors.push({ row: i + 1, status: 'rejected', error: 'The row belongs to another Jira project (external_key scope); nothing was applied.' }); continue;
      }
      const key = `${d.entity_type}\u0000${d.local_id}\u0000${d.external_id}`;
      const sameLocal = stored.find((l) => l.entity_type === d.entity_type && l.local_id === d.local_id);
      const sameExternal = stored.find((l) => l.entity_type === d.entity_type && l.external_id === d.external_id);
      if (seen.has(key) || (sameLocal && sameLocal.external_id === d.external_id)) {
        duplicates += 1; items.push({ row: i + 1, status: 'duplicate', external_id: d.external_id }); continue;
      }
      if ((sameLocal && sameLocal.external_id !== d.external_id) || (sameExternal && sameExternal.local_id !== d.local_id)
        || [...seen].some((k) => { const [et, local, external] = k.split('\u0000'); return et === d.entity_type && (local === d.local_id || external === d.external_id); })) {
        conflicts += 1; errors.push({ row: i + 1, status: 'conflict', error: 'The row conflicts with a stored or earlier link; nothing was overwritten.' }); continue;
      }
      seen.add(key); toWrite.push({ row: i + 1, data: d }); items.push({ row: i + 1, status: 'new', external_id: d.external_id });
    }
    const rejected = errors.length - conflicts;
    const base = { template: b.template, version: b.version, project_key: configured, mode: b.mode,
      maps: {
        issue_type_map: (s.config.issue_type_map as Json | undefined) ?? {},
        status_map: (s.config.status_map as Json | undefined) ?? {},
      },
      requires_confirmation: b.mode !== 'apply' || !b.confirm,
      previewed: toWrite.length, duplicates, conflicts, rejected, items, errors };
    if (b.mode === 'preview') return { ...base, status: 'preview', imported: 0 };
    if (conflicts > 0 || rejected > 0) return { ...base, status: 'refused', imported: 0 };
    if (!b.confirm) return { ...base, status: 'confirmation_required', imported: 0 };
    // One statement for the whole batch: every sync_link_save runs inside it, so a database
    // failure on any row rolls the entire apply back — no partial import can survive, whatever
    // transaction the caller runs in. (Sequential per-row doors only looked atomic.)
    let imported = 0;
    if (toWrite.length > 0) {
      const batch = JSON.stringify(toWrite.map((w) => ({ row: w.row, data: { ...w.data, system: 'jira' } })));
      const saved = await this.door(Prisma.sql`SELECT COALESCE(jsonb_agg(
          jsonb_build_object('row', (e->>'row')::int, 'saved', sync_link_save(e->'data', ${b.reason}::text))
          ORDER BY ord), '[]'::jsonb) AS r
        FROM jsonb_array_elements(${batch}::jsonb) WITH ORDINALITY AS t(e, ord)`) as unknown as Json[];
      for (const entry of saved) {
        imported += 1; const item = items.find((x) => x.row === entry.row);
        if (item) { item.status = 'imported'; item.id = (entry.saved as Json)?.id ?? null; }
      }
    }
    return { ...base, status: 'applied', imported };
  }

  async jiraSyncRuns(): Promise<Json> {
    await this.listSettings();
    return this.door(Prisma.sql`SELECT jira_sync_runs_json() AS r`);
  }

  /** Runs one Jira sync pass now (System Admin, reason, audited). */
  async jiraSyncNow(raw: unknown): Promise<Json> {
    await this.listSettings();
    const b = parse(z.object({ reason }).strict(), raw);
    return this.runJiraSync('manual', b.reason);
  }

  /** The scheduled tick (JobsService): runs only when the stored interval has elapsed. */
  async jiraSyncTick(): Promise<Json> {
    return this.runJiraSync('tick', 'Jira sync tick.');
  }

  private async jiraSyncDoor(sql: Prisma.Sql, tick: boolean): Promise<Json> {
    return tick
      ? this.doorJob(sql, 'jira_sync')
      : this.door(sql);
  }

  private async runJiraSync(trigger: 'tick' | 'manual', reason: string): Promise<Json> {
    const tick = trigger === 'tick';
    const s = await this.setting('jira', tick);
    if (!s.enabled || !s.secret || typeof s.config.base_url !== 'string') {
      if (!tick) {
        throw new ProblemException(403, 'action_forbidden', { detail: 'Jira sync is off. A System Admin enables it in Settings first.' });
      }
      return { due: false, reason: 'jira off or not configured' };
    }
    const direction = (s.config.direction as string) ?? 'two_way';
    const policy = (s.config.conflict_policy as string) ?? 'manual';
    const start = await this.jiraSyncDoor(
      Prisma.sql`SELECT jira_sync_run_start(${trigger}::text, ${direction}::text, ${reason}::text) AS r`, tick);
    if (start.due !== true) return start;
    const runId = start.id as string;
    const counts: Record<string, number> = {
      pushed: 0, push_failed: 0, push_skipped: 0,
      pulled: 0, applied: 0, duplicates: 0, conflicts: 0, local_wins: 0, unlinked: 0, unchanged: 0, pull_error: 0,
    };
    let error: string | null = null;
    try {
      if (direction !== 'inbound') await this.jiraSyncPush(s, runId, counts, tick);
      if (direction !== 'outbound') await this.jiraSyncPull(s, runId, policy, counts, tick);
    } catch (e) {
      error = e instanceof Error ? (e.message.split('\n')[0] ?? 'sync failed') : 'sync failed';
    }
    const note = error ?? ((counts.conflicts ?? 0) > 0
      ? `${counts.conflicts} conflict(s) need a manual decision (conflict_policy ${policy})`
      : 'Sync pass finished.');
    const marked = await this.jiraSyncDoor(
      Prisma.sql`SELECT jira_sync_run_mark(${runId}::uuid, ${error ? 'failed' : 'ok'}::text,
        ${JSON.stringify(counts)}::jsonb, ${note}::text) AS r`, tick);
    return { ...start, ...marked, counts };
  }

  /**
   * Pushes the links that need pushing: new (linked), failed (error), or locally changed since
   * their last sync. Already-synced unchanged links are left alone; inbound-only, conflicted
   * and paused links are never pushed. The mapped issue type and status ride in the stored event
   * payload and in the provider body.
   */
  private async jiraSyncPush(
    s: { config: Json; secret: string | null }, runId: string,
    counts: Record<string, number>, tick: boolean,
  ): Promise<void> {
    const links = await this.jiraSyncDoor(Prisma.sql`SELECT jira_sync_links_json() AS r`, tick);
    const items = ((links.items as Json[]) ?? []) as Record<string, unknown>[];
    for (const link of items) {
      const linkDir = link.direction as string;
      const linkStatus = link.status as string;
      const changed = typeof link.local_version === 'string' && link.local_version !== ''
        && typeof link.last_synced_at === 'string' && typeof link.updated_at === 'string'
        && (link.updated_at as string) > (link.last_synced_at as string);
      if (linkDir === 'inbound' || linkStatus === 'paused' || linkStatus === 'conflict'
        || (linkStatus !== 'linked' && linkStatus !== 'error' && !(linkStatus === 'synced' && changed))) {
        counts.push_skipped = (counts.push_skipped ?? 0) + 1;
        continue;
      }
      try {
        const payloadBase = (link.payload as Json) ?? {};
        const mapped: Json = { ...payloadBase };
        const issueType = this.jiraIssueType(link.entity_type as string, s.config);
        if (issueType) mapped.issue_type = issueType;
        if (typeof mapped.status === 'string' && mapped.status) {
          mapped.status = this.jiraStatus(mapped.status as string, s.config);
        }
        const ev = await this.jiraSyncDoor(
          Prisma.sql`SELECT jira_sync_event_outbound(${link.id as string}::uuid,
            ${`jira-sync:${runId}:${link.id as string}`}::text, ${JSON.stringify(mapped)}::jsonb) AS r`, tick);
        const error = await jiraRestPush(s.config, s.secret, {
          system: 'jira', entity_type: ev.entity_type, local_id: ev.local_id,
          external_id: ev.external_id, external_key: ev.external_key, payload: mapped,
          project_key: s.config.project_key,
          ...(typeof mapped.issue_type === 'string' ? { issue_type: mapped.issue_type } : {}),
          ...(typeof mapped.status === 'string' ? { status: mapped.status } : {}),
        });
        await this.jiraSyncDoor(
          Prisma.sql`SELECT jira_sync_event_mark(${ev.event_id as string}::uuid,
            ${error ? 'failed' : 'sent'}::text, ${error ?? 'pushed'}::text) AS r`, tick);
        if (error) counts.push_failed = (counts.push_failed ?? 0) + 1;
        else counts.pushed = (counts.pushed ?? 0) + 1;
      } catch {
        counts.push_failed = (counts.push_failed ?? 0) + 1;
      }
    }
  }

  /**
   * Pulls the Jira issues updated inside the last sync interval and applies each through the
   * policy-aware inbound door. An issue already at the stored external version is unchanged
   * and skipped; a provider failure is counted and never aborts the pass.
   */
  private async jiraSyncPull(
    s: { config: Json; secret: string | null }, runId: string, policy: string,
    counts: Record<string, number>, tick: boolean,
  ): Promise<void> {
    const baseUrl = (s.config.base_url as string).replace(/\/$/, '');
    const projectKey = s.config.project_key as string;
    const interval = typeof s.config.sync_interval_minutes === 'number' ? s.config.sync_interval_minutes : 60;
    const jql = `project = ${projectKey} AND updated >= -${interval}m ORDER BY updated ASC`;
    const url = `${baseUrl}/rest/api/3/search?jql=${encodeURIComponent(jql)}&maxResults=100&fields=key,issuetype,status,updated`;
    const resolved = await resolveWebhookUrl(url);
    if ('error' in resolved) {
      counts.pull_error = (counts.pull_error ?? 0) + 1;
      return;
    }
    let data: Json;
    try {
      const res = await requestPinnedHttpsBody(resolved.target, {
        method: 'GET',
        headers: { Authorization: jiraAuthHeader(s.config, s.secret), Accept: 'application/json' },
        timeoutMs: 15_000, maxResponseBytes: 1_000_000,
      });
      if (res.status < 200 || res.status >= 300) {
        counts.pull_error = (counts.pull_error ?? 0) + 1;
        return;
      }
      try { data = JSON.parse(res.body.toString('utf8')) as Json; } catch { data = {}; }
    } catch {
      counts.pull_error = (counts.pull_error ?? 0) + 1;
      return;
    }
    const links = await this.jiraSyncDoor(Prisma.sql`SELECT jira_sync_links_json() AS r`, tick);
    const byExternal = new Map<string, Record<string, unknown>>();
    for (const l of (((links.items as Json[]) ?? []) as Record<string, unknown>[])) {
      byExternal.set(l.external_id as string, l);
    }
    const issues = ((data.issues as Json[]) ?? []) as Record<string, unknown>[];
    counts.pulled = (counts.pulled ?? 0) + issues.length;
    for (const issue of issues) {
      const fields = (issue.fields as Json) ?? {};
      const issueId = typeof issue.id === 'string' ? issue.id : typeof issue.key === 'string' ? issue.key : '';
      if (!issueId) continue;
      const stored = byExternal.get(issueId);
      const updated = typeof fields.updated === 'string' ? fields.updated : undefined;
      if (stored && updated && stored.external_version === updated) {
        counts.unchanged = (counts.unchanged ?? 0) + 1;
        continue;
      }
      const issuetype = (fields.issuetype as Json)?.name;
      const remoteStatus = (fields.status as Json)?.name;
      const payload: Json = {
        status: remoteStatus, issue_type: issuetype, key: issue.key,
      };
      if (typeof remoteStatus === 'string' && remoteStatus) {
        payload.local_status = this.jiraLocalStatus(remoteStatus, s.config);
      }
      const body = {
        system: 'jira',
        event_type: 'issue_updated',
        external_id: issueId,
        external_key: typeof issue.key === 'string' ? issue.key : undefined,
        entity_type: typeof issuetype === 'string' ? this.jiraEntityType(issuetype, s.config) : undefined,
        local_id: stored ? (stored.local_id as string) : undefined,
        external_version: updated,
        base_version: stored ? (stored.external_version as string | undefined) : undefined,
        dedup_key: `jira-pull:${runId}:${issueId}`,
        payload,
      };
      try {
        const r = await this.jiraSyncDoor(
          Prisma.sql`SELECT jira_sync_inbound(${JSON.stringify(body)}::jsonb, ${policy}::text) AS r`, tick);
        if (r.duplicate === true) counts.duplicates = (counts.duplicates ?? 0) + 1;
        else if (r.status === 'conflict') counts.conflicts = (counts.conflicts ?? 0) + 1;
        else if (typeof r.note === 'string' && (r.note as string).startsWith('unlinked')) counts.unlinked = (counts.unlinked ?? 0) + 1;
        else if (typeof r.note === 'string' && (r.note as string).includes('local version kept')) counts.local_wins = (counts.local_wins ?? 0) + 1;
        else counts.applied = (counts.applied ?? 0) + 1;
      } catch {
        counts.pull_error = (counts.pull_error ?? 0) + 1;
      }
    }
  }

  // ---- Channel chat (migration 99959) ----
  private slackApiBase(config: Json): string {
    return (typeof config.base_url === 'string' && config.base_url ? config.base_url : 'https://slack.com/api').replace(/\/$/, '');
  }

  private slackBlocks(config: Json, b: { event_type: string; entity_type?: string; local_id?: string; title: string; text: string }): Json {
    const where = b.entity_type ? `${b.entity_type}${b.local_id ? ` ${b.local_id}` : ''}` : 'channel';
    if (config.message_format === 'text') return { text: `${b.title}\n${b.text}` };
    return {
      text: b.title,
      blocks: [
        { type: 'header', text: { type: 'plain_text', text: b.title.slice(0, 150), emoji: true } },
        { type: 'section', text: { type: 'mrkdwn', text: `${b.event_type} · ${where}\n${b.text}`.slice(0, 2900) } },
      ],
    };
  }

  /** One provider call with the stored credential; the result never carries a secret. */
  private async slackCall(config: Json, env: Json, method: string, payload: Json): Promise<{ ok: boolean; status: number; data: Json; error: string | null }> {
    const botToken = typeof env.bot_token === 'string' ? env.bot_token : '';
    if (!botToken) return { ok: false, status: 0, data: {}, error: 'no bot token configured' };
    const url = `${this.slackApiBase(config)}/${method}`;
    const bad = await checkWebhookUrl(url);
    if (bad) return { ok: false, status: 0, data: {}, error: `provider URL refused: ${bad}` };
    try {
      const res = await this.pinnedFetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${botToken}` },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(10_000),
        redirect: 'error',
      });
      const data = (await res.json().catch(() => ({}))) as Json;
      if (!res.ok || data.ok !== true) {
        return { ok: false, status: res.status, data, error: typeof data.error === 'string' ? data.error : `provider answered ${res.status}` };
      }
      return { ok: true, status: res.status, data, error: null };
    } catch {
      return { ok: false, status: 0, data: {}, error: 'provider request failed' };
    }
  }

  /** Post one message: bot API (channel + thread) when a bot token exists, else the incoming webhook. */
  private async slackPost(config: Json, env: Json, m: { channel: string; event_type: string; entity_type?: string; local_id?: string; title: string; text: string; thread_ts?: string }): Promise<{ error: string | null; externalId: string | null }> {
    const botToken = typeof env.bot_token === 'string' ? env.bot_token : '';
    const webhookUrl = typeof env.webhook_url === 'string' ? env.webhook_url : '';
    if (botToken) {
      const r = await this.slackCall(config, env, 'chat.postMessage', {
        channel: m.channel, ...(m.thread_ts ? { thread_ts: m.thread_ts } : {}),
        ...this.slackBlocks(config, m),
      });
      return { error: r.error, externalId: typeof r.data.ts === 'string' ? r.data.ts : null };
    }
    if (m.thread_ts || (typeof config.channel === 'string' && m.channel !== config.channel)) {
      return { error: 'a bot token is required for a channel override or a thread reply', externalId: null };
    }
    if (!/^https:\/\/[^/\s]+/.test(webhookUrl)) return { error: 'no webhook URL or bot token configured', externalId: null };
    const bad = await checkWebhookUrl(webhookUrl);
    if (bad) return { error: `provider URL refused: ${bad}`, externalId: null };
    try {
      const res = await this.pinnedFetch(webhookUrl, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(this.slackBlocks(config, m)),
        signal: AbortSignal.timeout(10_000), redirect: 'error',
      });
      return { error: res.ok ? null : `provider answered ${res.status}`, externalId: null };
    } catch {
      return { error: 'provider request failed', externalId: null };
    }
  }

  /**
   * The one framework notify point for channel chat. Decision events carry the dedup identity
   * decision_recorded:decision:<id> (or the caller's dedup_key), so the committee bridge and the
   * decision trigger can never post the same decision twice.
   */
  async slackNotify(raw: unknown): Promise<Json> {
    const b = parse(notifyBody, raw);
    const s = await this.setting('slack');
    if (!s.enabled || !s.secret) {
      throw new ProblemException(403, 'action_forbidden', { detail: 'Channel chat is off. A System Admin enables it in Settings first.' });
    }
    const env = this.secretEnvelope(s.secret);
    const allowed = (s.config.notify_on as string[] | undefined) ?? [...NOTIFY_EVENTS];
    if (!allowed.includes(b.event_type)) {
      throw problems.validation([{ path: '/event_type', code: 'invalid', message: 'This event type is not enabled for Channel chat.' }]);
    }
    const channel = b.channel ?? (typeof s.config.channel === 'string' ? s.config.channel : '');
    if (!channel) {
      throw problems.validation([{ path: '/config/channel', code: 'invalid', message: 'A channel is required.' }]);
    }
    const dedup = b.dedup_key
      ?? ((b.event_type === 'decision_recorded' || b.event_type === 'decision_approved') && b.local_id
        ? `${b.event_type}:decision:${b.local_id}` : randomUUID());
    const created = await this.door(Prisma.sql`SELECT slack_message_create(${JSON.stringify({
      channel, workspace_name: s.config.workspace_name, entity_type: b.entity_type,
      local_id: b.local_id, event_type: b.event_type, title: b.title, text: b.text,
      dedup_key: dedup, payload: b.thread_ts ? { thread_ts: b.thread_ts } : {},
    })}::jsonb, ${b.reason}::text) AS r`);
    if (created.duplicate === true) return created;
    const posted = await this.slackPost(s.config, env, {
      channel, event_type: b.event_type, entity_type: b.entity_type, local_id: b.local_id,
      title: b.title, text: b.text, thread_ts: b.thread_ts,
    });
    return this.door(Prisma.sql`SELECT slack_message_mark(${created.id as string}::uuid,
      ${posted.error ? 'failed' : 'sent'}::text, ${posted.error ?? 'posted'}::text, ${posted.externalId}::text) AS r`);
  }

  async slackMessages(): Promise<Json> {
    return this.door(Prisma.sql`SELECT slack_messages_json() AS r`);
  }

  /** Admin channel list (bot token required); a provider refusal is named, never a silent empty list. */
  async slackChannels(): Promise<Json> {
    const s = await this.setting('slack');
    if (!s.secret) {
      throw problems.validation([{ path: '/secret', code: 'invalid', message: 'A bot token is required to list channels.' }]);
    }
    const env = this.secretEnvelope(s.secret);
    if (typeof env.bot_token !== 'string' || !env.bot_token) {
      throw problems.validation([{ path: '/secret', code: 'invalid', message: 'A bot token is required to list channels.' }]);
    }
    const r = await this.slackCall(s.config, env, 'conversations.list', { types: 'public_channel,private_channel', limit: 200 });
    if (!r.ok) {
      throw new ProblemException(403, 'action_forbidden', { detail: `The provider refused the channel list: ${r.error ?? 'unknown'}.` });
    }
    const channels = Array.isArray(r.data.channels) ? (r.data.channels as Json[]) : [];
    return {
      items: channels.map((c) => ({
        id: c.id, name: c.name, is_private: c.is_private === true,
        is_member: c.is_member === true, num_members: typeof c.num_members === 'number' ? c.num_members : null,
      })),
    };
  }

  /** Admin connection test, recorded pass or fail. Bot token: auth.test plus the configured channel
   *  check. Webhook only: the URL address check, stated plainly as not a provider verification. */
  async slackTest(raw: unknown): Promise<Json> {
    const b = parse(reasonBody, raw);
    const s = await this.setting('slack');
    const result: Json = { ok: false, mode: 'none', enabled: s.enabled, channel: s.config.channel ?? null };
    if (!s.secret) {
      result.detail = 'No secret is stored yet. Enter the secret envelope, save, then test.';
    } else {
      const env = this.secretEnvelope(s.secret);
      if (typeof env.bot_token === 'string' && env.bot_token) {
        result.mode = 'bot_token';
        const auth = await this.slackCall(s.config, env, 'auth.test', {});
        if (!auth.ok) {
          result.detail = `auth.test failed: ${auth.error ?? 'unknown'}.`;
        } else {
          result.workspace_name = auth.data.team ?? null;
          result.team_id = auth.data.team_id ?? null;
          result.bot_user_id = auth.data.user_id ?? null;
          const list = await this.slackCall(s.config, env, 'conversations.list', { types: 'public_channel,private_channel', limit: 200 });
          if (!list.ok) {
            result.detail = `auth.test passed; the channel list failed: ${list.error ?? 'unknown'}.`;
          } else {
            const channels = Array.isArray(list.data.channels) ? (list.data.channels as Json[]) : [];
            const wanted = typeof s.config.channel === 'string' ? s.config.channel.replace(/^#/, '') : '';
            result.channel_found = channels.some((c) => c.id === wanted || c.name === wanted);
            result.ok = result.channel_found === true;
            result.detail = result.ok
              ? 'auth.test passed and the configured channel exists.'
              : 'auth.test passed but the configured channel was not found in the channel list.';
          }
        }
      } else if (typeof env.webhook_url === 'string' && env.webhook_url) {
        result.mode = 'webhook';
        const bad = await checkWebhookUrl(env.webhook_url);
        result.ok = bad === null;
        result.detail = bad === null
          ? 'Only the webhook URL address was checked; add a bot token for a full provider verification.'
          : `The webhook URL was refused: ${bad}.`;
      } else {
        result.detail = 'The stored secret has no bot token or webhook URL to test.';
      }
    }
    await this.door(Prisma.sql`SELECT slack_connection_record(${JSON.stringify({
      event_type: 'connection_test', title: 'Connection test',
      status: result.ok ? 'sent' : 'failed', note: String(result.detail ?? ''),
      detail: { mode: result.mode, ok: result.ok === true },
    })}::jsonb, ${b.reason}::text) AS r`);
    return result;
  }

  /**
   * Connection test with a real provider proof (3883): bot token -> auth.test; webhook only ->
   * a real test post through the incoming webhook. Runs before activation (configured but off:
   * no 403) and after it; notify and inbound keep refusing while off. Recorded like slackTest;
   * the result carries the checks list the settings screen renders.
   */
  async slackTestConnection(raw: unknown): Promise<Json> {
    const b = parse(reasonBody, raw);
    const s = await this.setting('slack');
    const env = s.secret ? this.secretEnvelope(s.secret) : {};
    const botToken = typeof env.bot_token === 'string' ? env.bot_token : '';
    const webhookUrl = typeof env.webhook_url === 'string' ? env.webhook_url : '';
    if (!botToken && !webhookUrl) {
      throw problems.validation([{ path: '/secret', code: 'invalid', message: 'Enter the secret envelope (webhook_url or bot_token), save, then test.' }]);
    }
    const mode = botToken ? 'bot' : 'webhook';
    let error: string | null = null;
    let team: string | null = null;
    if (botToken) {
      const r = await this.slackCall(s.config, env, 'auth.test', {});
      if (!r.ok) error = `auth.test failed: ${r.error ?? 'unknown'}.`;
      else team = typeof r.data.team === 'string' ? r.data.team : null;
    } else {
      const bad = await checkWebhookUrl(webhookUrl);
      if (bad) {
        error = `provider URL refused: ${bad}`;
      } else {
        try {
          const res = await this.pinnedFetch(webhookUrl, {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(this.slackBlocks(s.config, {
              event_type: 'connection_test', title: 'Connection test', text: 'Connection test from Settings.',
            })),
            signal: AbortSignal.timeout(10_000), redirect: 'error',
          });
          if (!res.ok) error = `provider answered ${res.status}`;
        } catch {
          error = 'provider request failed';
        }
      }
    }
    const recorded = await this.door(Prisma.sql`SELECT slack_connection_record(${JSON.stringify({
      event_type: 'connection_test', title: 'Connection test',
      status: error ? 'failed' : 'sent', note: error ?? 'connection test ok',
      detail: { mode, ok: error === null },
    })}::jsonb, ${b.reason}::text) AS r`);
    if (error === null) await this.touchConnectorSeen('slack');
    return {
      ok: error === null, mode, enabled: s.enabled, message_id: recorded.id ?? null, team,
      checks: [{ name: mode === 'bot' ? 'auth.test' : 'webhook_post', ok: error === null, detail: error ?? 'ok' }],
    };
  }

  /** Admin OAuth start: a signed, expiring, single-use state; the authorize URL goes to the browser. */
  async slackOauthStart(raw: unknown): Promise<Json> {
    const b = parse(reasonBody, raw);
    const s = await this.setting('slack');
    if (!s.enabled) {
      throw new ProblemException(403, 'action_forbidden', { detail: 'Channel chat is off. Save the data, enable it, then connect OAuth.' });
    }
    const clientId = typeof s.config.oauth_client_id === 'string' ? s.config.oauth_client_id : '';
    const redirectUri = typeof s.config.oauth_redirect_uri === 'string' ? s.config.oauth_redirect_uri : '';
    if (!clientId) throw problems.validation([{ path: '/config/oauth_client_id', code: 'invalid', message: 'An OAuth client ID is required.' }]);
    if (!redirectUri) throw problems.validation([{ path: '/config/oauth_redirect_uri', code: 'invalid', message: 'An OAuth redirect URI is required.' }]);
    const env = s.secret ? this.secretEnvelope(s.secret) : {};
    if (typeof env.client_secret !== 'string' || !env.client_secret) {
      throw problems.validation([{ path: '/secret', code: 'invalid', message: 'The secret envelope needs client_secret for OAuth.' }]);
    }
    const nonce = randomBytes(18).toString('base64url');
    const exp = Math.floor(Date.now() / 1000) + 600;
    const payload = Buffer.from(JSON.stringify({ nonce, exp }), 'utf8').toString('base64url');
    const sig = createHmac('sha256', this.encKey()).update(payload).digest('base64url');
    await this.door(Prisma.sql`SELECT slack_connection_record(${JSON.stringify({
      event_type: 'oauth_start', title: 'OAuth connect started', status: 'queued',
      dedup_key: `oauth_state:${nonce}`, note: 'Waiting for the OAuth callback.', detail: {},
    })}::jsonb, ${b.reason}::text) AS r`);
    const scopes = typeof s.config.oauth_scopes === 'string' && s.config.oauth_scopes
      ? s.config.oauth_scopes : 'chat:write,channels:read,groups:read';
    const authorize = new URL('https://slack.com/oauth/v2/authorize');
    authorize.searchParams.set('client_id', clientId);
    authorize.searchParams.set('scope', scopes);
    authorize.searchParams.set('redirect_uri', redirectUri);
    authorize.searchParams.set('state', `${payload}.${sig}`);
    return { authorize_url: authorize.toString(), expires_at: new Date(exp * 1000).toISOString() };
  }

  /** Public OAuth callback: state verified, code exchanged, bot token stored encrypted via the job door. */
  async slackOauthCallback(code: string | undefined, state: string | undefined, error: string | undefined): Promise<Json> {
    if (error) throw problems.validation([{ path: '/error', code: 'invalid', message: `OAuth was refused: ${error}.` }]);
    const [payload, sig] = (state ?? '').split('.');
    if (!payload || !sig || !code) throw problems.unauthenticated('The OAuth state or code is missing.');
    const expected = createHmac('sha256', this.encKey()).update(payload).digest('base64url');
    if (sig.length !== expected.length || !timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) {
      throw problems.unauthenticated('The OAuth state does not match.');
    }
    let nonce: string;
    try {
      const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as Json;
      nonce = typeof parsed.nonce === 'string' ? parsed.nonce : '';
      if (!nonce || typeof parsed.exp !== 'number' || parsed.exp < Math.floor(Date.now() / 1000)) {
        throw problems.unauthenticated('The OAuth state has expired.');
      }
    } catch (e) {
      if (e instanceof ProblemException) throw e;
      throw problems.unauthenticated('The OAuth state does not match.');
    }
    const s = await this.setting('slack', true);
    if (!s.enabled || !s.secret) {
      throw new ProblemException(403, 'action_forbidden', { detail: 'Channel chat is off.' });
    }
    const env = this.secretEnvelope(s.secret);
    const clientId = typeof s.config.oauth_client_id === 'string' ? s.config.oauth_client_id : '';
    const redirectUri = typeof s.config.oauth_redirect_uri === 'string' ? s.config.oauth_redirect_uri : '';
    const clientSecret = typeof env.client_secret === 'string' ? env.client_secret : '';
    if (!clientId || !redirectUri || !clientSecret) {
      throw problems.validation([{ path: '/config/oauth_client_id', code: 'invalid', message: 'OAuth client data is incomplete.' }]);
    }
    const url = `${this.slackApiBase(s.config)}/oauth.v2.access`;
    const bad = await checkWebhookUrl(url);
    if (bad) throw problems.validation([{ path: '/config/base_url', code: 'invalid', message: `The provider URL was refused: ${bad}.` }]);
    let data: Json;
    try {
      const res = await this.pinnedFetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, code, redirect_uri: redirectUri }).toString(),
        signal: AbortSignal.timeout(10_000), redirect: 'error',
      });
      data = (await res.json().catch(() => ({}))) as Json;
      if (!res.ok || data.ok !== true || typeof data.access_token !== 'string') {
        throw problems.validation([{ path: '/code', code: 'invalid', message: `The provider refused the OAuth code: ${typeof data.error === 'string' ? data.error : res.status}.` }]);
      }
    } catch (e) {
      if (e instanceof ProblemException) throw e;
      throw problems.validation([{ path: '/code', code: 'invalid', message: 'The provider request failed.' }]);
    }
    const team = (data.team as Json) ?? {};
    const merged = { ...env, bot_token: data.access_token };
    const enc = encryptSecret(this.encKey(), 'ext:slack', Buffer.from(JSON.stringify(merged), 'utf8'));
    return this.doorJob(Prisma.sql`SELECT slack_oauth_store(${JSON.stringify({
      secret_enc: enc, state_nonce: nonce,
      workspace_name: typeof team.name === 'string' ? team.name : null,
      team_id: typeof team.id === 'string' ? team.id : null,
      bot_user_id: typeof data.bot_user_id === 'string' ? data.bot_user_id : null,
    })}::jsonb) AS r`, 'slack_oauth');
  }

  /** Admin dispatch now (the scheduler does the same every minute; this is only a retry shortcut). */
  async slackDispatch(raw: unknown): Promise<Json> {
    const b = parse(reasonBody, raw);
    const s = await this.setting('slack');
    if (!s.enabled || !s.secret) {
      throw new ProblemException(403, 'action_forbidden', { detail: 'Channel chat is off. A System Admin enables it in Settings first.' });
    }
    const env = this.secretEnvelope(s.secret);
    const queued = await this.door(Prisma.sql`SELECT slack_queued(50) AS r`);
    const messages = (queued.messages as Json[]) ?? [];
    let sent = 0;
    let failed = 0;
    for (const m of messages) {
      const posted = await this.slackPostQueued(s.config, env, m);
      if (posted.error) failed += 1; else sent += 1;
      await this.door(Prisma.sql`SELECT slack_message_mark_job(${String(m.id)}::uuid,
        ${posted.error ? 'failed' : 'sent'}::text, ${posted.error ?? `dispatched (${b.reason})`}::text,
        ${posted.externalId}::text) AS r`).catch(() => undefined);
    }
    return { messages_sent: sent, messages_failed: failed, queued: messages.length };
  }

  /** Posts one queued channel-chat message (shared by the admin dispatch and the scheduler). */
  private async slackPostQueued(config: Json, env: Json, m: Json): Promise<{ error: string | null; externalId: string | null }> {
    const payload = (m.payload as Json) ?? {};
    return this.slackPost(config, env, {
      channel: String(m.channel ?? config.channel ?? ''), event_type: String(m.event_type ?? 'notify'),
      entity_type: typeof m.entity_type === 'string' ? m.entity_type : undefined,
      local_id: typeof m.local_id === 'string' ? m.local_id : undefined,
      title: String(m.title ?? ''), text: String(m.text ?? ''),
      thread_ts: typeof payload.thread_ts === 'string' ? payload.thread_ts : undefined,
    });
  }

  /** Scheduler pass as the signed slack_dispatch job; failures requeue in the database until 3 attempts. */
  async slackDispatchSystem(): Promise<void> {
    if (this.slackDispatchInflight) return;
    this.slackDispatchInflight = true;
    try {
      const s = await this.setting('slack', true);
      if (!s.enabled || !s.secret) return;
      const env = this.secretEnvelope(s.secret);
      const queued = await this.doorJob(Prisma.sql`SELECT slack_queued(50) AS r`, 'slack_dispatch');
      const messages = (queued.messages as Json[]) ?? [];
      for (const m of messages) {
        const posted = await this.slackPostQueued(s.config, env, m);
        await this.doorJob(Prisma.sql`SELECT slack_message_mark_job(${String(m.id)}::uuid,
          ${posted.error ? 'failed' : 'sent'}::text, ${posted.error ?? 'dispatched by scheduler'}::text,
          ${posted.externalId}::text) AS r`, 'slack_dispatch').catch(() => undefined);
      }
    } catch (e) {
      this.log.warn(`channel chat dispatch scheduler failed: ${e instanceof Error ? e.message : 'unknown'}`);
    } finally {
      this.slackDispatchInflight = false;
    }
  }

  /** Verifies a Slack Events API / interaction call: v0 HMAC over 'v0:<timestamp>:<raw body>'. */
  private async requireSlackSigned(signature: string | undefined, timestamp: string | undefined, rawBody: Buffer | undefined, ip: string | null): Promise<{ config: Json; env: Json }> {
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
    return { config: s.config, env };
  }

  async slackEvents(rawBody: Buffer | undefined, signature: string | undefined, timestamp: string | undefined, body: Json, ip: string | null): Promise<Json> {
    const { config, env } = await this.requireSlackSigned(signature, timestamp, rawBody, ip);
    if (config.events_enabled === false && body.type !== 'url_verification') {
      return { ok: true, ignored: true, reason: 'events disabled in Settings' };
    }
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
    const recorded = await this.doorJob(Prisma.sql`SELECT slack_event_inbound(${JSON.stringify(payload)}::jsonb) AS r`, 'slack_inbound');
    // link_shared unfurl: a generic card naming the record only; no record content leaves the system.
    if (inner.type === 'link_shared' && recorded.duplicate !== true
      && typeof inner.channel === 'string' && typeof inner.message_ts === 'string' && Array.isArray(inner.links)) {
      const unfurls: Json = Object.create(null) as Json;
      for (const link of inner.links as Json[]) {
        const url = typeof link.url === 'string' ? link.url : '';
        const m = /\/(tasks?|records?|decisions?|meetings?)\/([A-Za-z0-9-]{1,200})/.exec(url);
        if (url && m && url !== '__proto__' && url !== 'constructor' && url !== 'prototype') {
          unfurls[url] = { blocks: [{ type: 'section', text: { type: 'mrkdwn', text: `${m[1]} ${m[2]}` } }] };
        }
      }
      if (Object.keys(unfurls).length > 0) {
        await this.slackCall(config, env, 'chat.unfurl', { channel: inner.channel, ts: inner.message_ts, unfurls })
          .catch(() => undefined);
      }
    }
    // Threaded bot reply (Settings: thread_replies_enabled, off by default): an app
    // mention or a human message is answered in its thread through chat.postMessage
    // with thread_ts. Bot messages and the bot's own user are never answered.
    if (config.thread_replies_enabled === true && recorded.duplicate !== true
      && (inner.type === 'app_mention' || inner.type === 'message')
      && typeof inner.channel === 'string' && typeof inner.ts === 'string'
      && !inner.bot_id && inner.subtype !== 'bot_message'
      && !(typeof config.bot_user_id === 'string' && inner.user === config.bot_user_id)) {
      const threadTs = typeof inner.thread_ts === 'string' ? inner.thread_ts : inner.ts;
      const text = typeof config.thread_reply_text === 'string' && config.thread_reply_text
        ? config.thread_reply_text : 'Received and recorded.';
      const reply = await this.slackCall(config, env, 'chat.postMessage', {
        channel: inner.channel, thread_ts: threadTs, text,
      }).catch(() => null);
      return { ...recorded, thread_reply: reply?.ok === true,
        ...(reply?.ok === true && typeof reply.data.ts === 'string' ? { thread_reply_ts: reply.data.ts } : {}) };
    }
    return recorded;
  }

  /** Signed interactions (shortcuts, block actions): captured in the log, acknowledged ephemerally. */
  async slackInteractions(rawBody: Buffer | undefined, signature: string | undefined, timestamp: string | undefined, body: Json, ip: string | null): Promise<Json> {
    const { config } = await this.requireSlackSigned(signature, timestamp, rawBody, ip);
    if (config.actions_enabled === false) return { ok: true, ignored: true, reason: 'actions disabled in Settings' };
    let payload: Json = {};
    try {
      const parsed: unknown = JSON.parse(typeof body.payload === 'string' ? body.payload : '{}');
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) payload = parsed as Json;
    } catch {
      throw problems.validation([{ path: '/payload', code: 'invalid', message: 'The interaction payload is not valid JSON.' }]);
    }
    const channel = ((payload.channel as Json) ?? {}).id;
    const message = (payload.message as Json) ?? {};
    const actions = Array.isArray(payload.actions) ? (payload.actions as Json[]) : [];
    const view = (payload.view as Json) ?? {};
    const kind = typeof payload.callback_id === 'string' ? payload.callback_id
      : typeof view.callback_id === 'string' ? String(view.callback_id)
      : typeof actions[0]?.action_id === 'string' ? String(actions[0].action_id)
      : typeof payload.type === 'string' ? payload.type : 'interaction';
    const recorded = await this.doorJob(Prisma.sql`SELECT slack_event_inbound(${JSON.stringify({
      channel: typeof channel === 'string' ? channel : null,
      workspace_name: typeof ((payload.team as Json) ?? {}).domain === 'string' ? String(((payload.team as Json).domain)) : null,
      entity_type: null, local_id: null,
      event_type: `interaction:${kind}`.slice(0, 120), title: '',
      text: typeof message.text === 'string' ? message.text : '',
      dedup_key: createHash('sha256').update(rawBody ?? Buffer.alloc(0)).digest('hex'),
      payload,
    })}::jsonb) AS r`, 'slack_inbound');
    const responseUrl = typeof payload.response_url === 'string' ? payload.response_url : '';
    if (responseUrl && recorded.duplicate !== true && (await checkWebhookUrl(responseUrl)) === null) {
      await this.pinnedFetch(responseUrl, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ response_type: 'ephemeral', text: 'Captured in the channel chat log.' }),
        signal: AbortSignal.timeout(10_000), redirect: 'error',
      }).catch(() => undefined);
    }
    return { ok: true, duplicate: recorded.duplicate === true };
  }

  /**
   * Signed slash command (form-encoded, v0 signature like events/interactions).
   * The kind door answers help/status/ping ephemerally and records every command
   * once in the message log (dedup on the signed bytes, so a Slack retry never
   * double-records); record-creating commands run on the native app door, where
   * the Slack user is linked to a system user. No secret is ever returned.
   */
  async slackCommands(rawBody: Buffer | undefined, signature: string | undefined, timestamp: string | undefined, body: Json, ip: string | null): Promise<Json> {
    const { config } = await this.requireSlackSigned(signature, timestamp, rawBody, ip);
    const command = typeof body.command === 'string' ? body.command : '';
    const expected = typeof config.command_name === 'string' && config.command_name ? config.command_name : '/epm';
    const text = typeof body.text === 'string' ? body.text.trim() : '';
    const sub = (text.split(/\s+/)[0] ?? '').toLowerCase();
    const ephemeral = (t: string): Json => ({ response_type: 'ephemeral', text: t });
    if (config.commands_enabled === false) return ephemeral('Slash commands are disabled in Settings.');
    if (command && command !== expected) return ephemeral(`Unknown command ${command}. This workspace answers ${expected}.`);
    const help = `${expected} help — this list. ${expected} status — connection status. ${expected} ping — check the door. Record commands (create, assign, task) run on the native Slack app workspace.`;
    let answer: string;
    if (!sub || sub === 'help') answer = help;
    else if (sub === 'ping') answer = 'pong';
    else if (sub === 'status') {
      const notifyOn = Array.isArray(config.notify_on) ? (config.notify_on as string[]) : [];
      answer = `Channel chat is enabled${typeof config.workspace_name === 'string' && config.workspace_name ? ` for ${config.workspace_name}` : ''}, channel ${typeof config.channel === 'string' ? config.channel : '(not set)'}, ${notifyOn.length} notify events on.`;
    } else answer = `Unknown subcommand "${sub.slice(0, 40)}". ${help}`;
    const recorded = await this.doorJob(Prisma.sql`SELECT slack_event_inbound(${JSON.stringify({
      channel: typeof body.channel_id === 'string' ? body.channel_id : null,
      workspace_name: typeof body.team_domain === 'string' ? body.team_domain : null,
      entity_type: null, local_id: null,
      event_type: `command:${sub || 'help'}`.slice(0, 120), title: '',
      text: text.slice(0, 2000),
      dedup_key: createHash('sha256').update(rawBody ?? Buffer.alloc(0)).digest('hex'),
      payload: { command, text, user_id: typeof body.user_id === 'string' ? body.user_id : null,
        channel_id: typeof body.channel_id === 'string' ? body.channel_id : null,
        team_id: typeof body.team_id === 'string' ? body.team_id : null,
        trigger_id: typeof body.trigger_id === 'string' ? body.trigger_id : null },
    })}::jsonb) AS r`, 'slack_inbound');
    return { ...ephemeral(answer), duplicate: recorded.duplicate === true };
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


