import { Inject, Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { createHash, createHmac, createSign, hkdfSync, randomUUID, timingSafeEqual } from 'node:crypto';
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
import { checkWebhookUrl, requestPinnedHttps, requestPinnedHttpsBody, resolveWebhookUrl, type ResolvedWebhookUrl } from './outbound.service';
import { buildGoogleMeetEvent, googleMeetCalendarPath, googleMeetMissing, googleMeetSendUpdates, googleMeetTokenBody, parseGoogleMeetEvent, GOOGLE_MEET_HOSTS } from './google-meet'; // 99989

import { gated } from '../jobs/job-gate';

type Json = Record<string, unknown>;
/** Deterministic Google event id (base32hex alphabet a-v0-9) for one link, so
 *  a retried create after an ambiguous timeout targets the same event. */
export function calendarGoogleEventId(linkId: string): string {
  const hex = createHash('sha256').update(`calendar-link:${linkId}`).digest('hex');
  return [...hex].map((c) => 'abcdefghijklmnop'[parseInt(c, 16)]).join('').slice(0, 48);
}
export function calendarOutlookNextLink(value: unknown): string | null {
  if (typeof value !== 'string' || !value) return null;
  try {
    const u = new URL(value);
    return u.protocol === 'https:' && u.hostname === 'graph.microsoft.com' ? u.toString() : null;
  } catch { return null; }
}
/** Activation proof (point 37): a successful connection test leaves this
 *  server-only entry in the stored config. It is an HMAC (keyed with the
 *  secret-sealing key) over the kind and the exact connection fingerprint
 *  that was tested, with a short expiry, so saveSetting can refuse enabling
 *  a connection that was never tested, was tested with different values, or
 *  was tested too long ago. The client can neither supply it (configSchema
 *  is strict) nor read it (settings responses strip it); changing any tested
 *  value invalidates it because the HMAC no longer matches. */
export const EXT_ACTIVATION_PROOF_KEY = '_activation_proof';
export const EXT_ACTIVATION_PROOF_TTL_MS = 10 * 60 * 1000;

function extProofMac(key: Buffer, kind: string, fingerprint: string, exp: number): string {
  return createHmac('sha256', key)
    .update(['ext-activation-proof-v1', kind, fingerprint, String(exp)].join('\n'))
    .digest('hex');
}

export function extActivationProof(key: Buffer, kind: string, fingerprint: string, exp: number): Json {
  return { v: 1, exp, mac: extProofMac(key, kind, fingerprint, exp) };
}

export function extActivationProofValid(key: Buffer, proof: unknown, kind: string, fingerprint: string,
  now: number = Date.now()): boolean {
  if (!proof || typeof proof !== 'object' || Array.isArray(proof)) return false;
  const { v, exp, mac } = proof as { v?: unknown; exp?: unknown; mac?: unknown };
  if (v !== 1 || typeof exp !== 'number' || !Number.isFinite(exp) || typeof mac !== 'string') return false;
  if (exp <= now || exp - now > EXT_ACTIVATION_PROOF_TTL_MS + 5 * 60 * 1000) return false;
  const expected = Buffer.from(extProofMac(key, kind, fingerprint, exp), 'hex');
  const given = Buffer.from(mac, 'hex');
  return given.length === expected.length && timingSafeEqual(given, expected);
}

export function withoutExtActivationProof(config: Json): Json {
  if (!(EXT_ACTIVATION_PROOF_KEY in config)) return config;
  const { [EXT_ACTIVATION_PROOF_KEY]: _proof, ...rest } = config;
  return rest;
}

/** The exact calendar connection a test proves: provider, calendar, app ids and credential part. */
export function calendarFingerprint(config: Json, secretPart: string | null, oauthParts = ''): string {
  return JSON.stringify([
    typeof config.calendar_provider === 'string' ? config.calendar_provider : '',
    typeof config.calendar_id === 'string' ? config.calendar_id : '',
    typeof config.client_id === 'string' ? config.client_id : '',
    typeof config.tenant_id === 'string' ? config.tenant_id : '',
    typeof config.outlook_user_id === 'string' ? config.outlook_user_id : '',
    typeof config.google_client_id === 'string' ? config.google_client_id : '',
    typeof config.outlook_client_id === 'string' ? config.outlook_client_id : '',
    secretPart ?? '',
    oauthParts,
  ]);
}
/** The per-person OAuth credential parts of the one sealed Calendar envelope. */
export function calendarOauthParts(parts: Json): string {
  return JSON.stringify([
    typeof parts.google_oauth_client_secret === 'string' ? parts.google_oauth_client_secret : '',
    typeof parts.outlook_oauth_client_secret === 'string' ? parts.outlook_oauth_client_secret : '',
  ]);
}
const CALENDAR_FIELD_PATH = /^(?!.*(?:^|\.)(?:__proto__|constructor|prototype)(?:\.|$))[A-Za-z0-9_]+(\.[A-Za-z0-9_]+){0,5}$/;
/** Custom field mapping: read a provider field by a safe dotted path (never a prototype walk). */
export function calendarMappedField(item: Json, path: string | undefined, fallback: unknown): unknown {
  if (!path || !CALENDAR_FIELD_PATH.test(path)) return fallback;
  let cur: unknown = item;
  for (const seg of path.split('.')) {
    if (!cur || typeof cur !== 'object' || Array.isArray(cur)) return fallback;
    cur = (cur as Json)[seg];
  }
  return cur === undefined || cur === null || cur === '' ? fallback : cur;
}

const EXT_KINDS = ['scim', 'esign', 'erp', 'jira', 'release', 'teams', 'google_meet', 'slack', 'zoom', 'calendar'] as const;
export type ExtKind = (typeof EXT_KINDS)[number];

const reason = z.string().trim().min(3).max(1000);
const httpsUrl = z.string().trim().max(500).refine((v) => /^https:\/\/[^/\s]+/.test(v), 'An https URL.');
const configSchema = z.object({
  base_url: httpsUrl.optional(),
  test_path: z.string().trim().regex(/^\/[A-Za-z0-9/_?=&.-]{0,300}$/).optional(),
  provider: z.enum(['docusign', 'dropbox_sign', 'generic']).optional(),
  project_key: z.string().trim().regex(/^[A-Z][A-Z0-9_]{1,19}$/).optional(),
  system_name: z.string().trim().min(1).max(120).optional(),
  company_code: z.string().trim().min(1).max(60).optional(),
  issuer: z.string().trim().min(1).max(200).optional(),
  direction: z.enum(['two_way', 'inbound', 'outbound']).optional(),
  conflict_policy: z.enum(['manual', 'external_wins', 'local_wins']).optional(),
  sync_interval_minutes: z.number().int().min(5).max(1440).optional(),
  push_path: z.string().trim().regex(/^\/[A-Za-z0-9/_-]{0,200}$/).optional(),
  calendar_provider: z.enum(['google', 'outlook']).optional(),
  calendar_id: z.string().trim().min(1).max(500).optional(),
  // One calendar system: the per-person Google/Outlook connections are governed by this
  // same catalog kind (no separate setting, app store or environment client).
  per_user_enabled: z.boolean().optional(),
  google_client_id: z.string().trim().min(3).max(300).optional(),
  outlook_client_id: z.string().trim().min(3).max(300).optional(),
  pull_days: z.number().int().min(1).max(365).optional(),
  field_map_title: z.string().trim().regex(CALENDAR_FIELD_PATH).optional(),
  field_map_start: z.string().trim().regex(CALENDAR_FIELD_PATH).optional(),
  field_map_end: z.string().trim().regex(CALENDAR_FIELD_PATH).optional(),
  outlook_user_id: z.string().trim().regex(/^[A-Za-z0-9._%+\-@]{1,320}$/).optional(), // Outlook app-only mailbox owner (UPN or GUID); /me is delegated-only
  workspace_name: z.string().trim().min(1).max(200).optional(),
  channel: z.string().trim().min(1).max(200).optional(),
  // Google Meet (99989): ids are data, client_secret/refresh_token live in the sealed envelope.
  client_id: z.string().trim().min(1).max(300).optional(),
  organizer_email: z.string().trim().email().max(320).optional(),
  send_updates: z.enum(['all', 'externalOnly', 'none']).optional(),
  team_name: z.string().trim().min(1).max(200).optional(),
  ...adoptedConfigShape,
  // Teams Graph (99986): tenant/organizer/team/channel ids are data, the client secret
  // lives in the sealed secret envelope. Sovereign clouds are an enum, never a free URL (SSRF).
  // notify_on overrides the adopted shape with the Teams meeting events added.
  notify_on: z.array(z.enum(['task_created', 'task_completed', 'task_overdue', 'record_submitted', 'record_approved', 'sla_breach', 'release_published', 'meeting_created', 'meeting_cancelled', 'meeting_decision', 'minutes_ready', 'recording_ready', 'transcript_ready'])).max(20).optional(),
  graph_enabled: z.boolean().optional(),
  tenant_id: z.string().trim().regex(/^[A-Za-z0-9][A-Za-z0-9.-]{2,99}$/).optional(),
  message_format: z.enum(['card', 'text']).optional(),
  // Teams Graph (99986): tenant/client/organizer/team/channel ids are data, the client secret
  // lives in the encrypted secret envelope. Sovereign clouds are an enum, never a free URL (SSRF).
  organizer_upn: z.string().trim().email().max(320).optional(),
  team_id: z.string().trim().min(1).max(200).optional(),
  channel_id: z.string().trim().min(1).max(500).optional(),
  cloud: z.enum(['global', 'us_gov', 'china']).optional(),
  timezone: z.string().trim().min(1).max(100).optional(),
  auto_create_meetings: z.boolean().optional(),
  sync_recording: z.boolean().optional(),
  sync_transcript: z.boolean().optional(),
  apply_transcript_as_minutes: z.boolean().optional(),
  post_decisions: z.boolean().optional(),
  post_minutes: z.boolean().optional(),
  record_automatically: z.boolean().optional(),
  allow_transcription: z.boolean().optional(),
  lobby_bypass: z.enum(['organizer', 'organization', 'organizationAndFederated', 'everyone', 'invited']).optional(),
  auth_mode: z.enum(['server_to_server', 'oauth']).optional(),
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
  }).strict()).min(1).max(20),
  reason,
}).strict();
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


const calendarLinkBody = z.object({
  entity_type: z.enum(['task', 'record', 'site']),
  local_id: z.string().trim().min(1).max(200),
  external_event_id: z.string().trim().min(1).max(512).optional(),
  title: z.string().trim().max(300).optional(),
  start: z.string().trim().max(100).optional(),
  end: z.string().trim().max(100).optional(),
  direction: z.enum(['two_way', 'inbound', 'outbound']).default('two_way'),
  local_version: z.string().max(200).optional(),
  external_version: z.string().max(200).optional(),
  payload: z.record(z.string(), z.unknown()).default({}),
  reason,
}).strict();
const calendarTestBody = z.object({
  config: configSchema.optional(),
  secret: z.string().trim().min(1).max(8000).optional(),
  reason,
}).strict();
const calendarPullBody = z.object({
  time_min: z.string().trim().max(100).optional(),
  time_max: z.string().trim().max(100).optional(),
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
  if (typeof config.client_id !== 'string' || !config.client_id) missing.push('client_id');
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
  starts_at: z.string().datetime(),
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
 */
@Injectable()
export class ExternalIntegrationsService implements OnApplicationBootstrap, OnModuleDestroy {
  /**
   * One request to an admin-configured provider URL, connected only to the addresses that
   * passed the public-address check in the same attempt (Strix 2026-12-18): checkWebhookUrl
   * alone leaves a DNS-rebinding window because fetch resolves the name again at connect
   * time, and these requests carry provider secrets. Redirects are never followed.
   */
  private async pinnedFetch(url: string, init: { method?: string; headers?: Record<string, string>; body?: string; signal?: unknown; redirect?: unknown } = {}):
    Promise<{ status: number; ok: boolean; json: () => Promise<Json>; text: () => Promise<string>; arrayBuffer: () => Promise<ArrayBuffer> }> {
    const resolved = await resolveWebhookUrl(url);
    if ('error' in resolved) throw new Error(`provider URL refused: ${resolved.error}`);
    const res = await requestPinnedHttpsBody(resolved.target, {
      method: init.method ?? 'GET', headers: init.headers ?? {}, body: init.body,
      timeoutMs: 20_000, maxResponseBytes: 25 * 1024 * 1024,
    });
    const text = res.body.toString('utf8');
    return {
      status: res.status, ok: res.status >= 200 && res.status < 300,
      json: async () => JSON.parse(text) as Json,
      text: async () => text,
      arrayBuffer: async () => res.body.buffer.slice(res.body.byteOffset, res.body.byteOffset + res.body.byteLength) as ArrayBuffer,
    };
  }

  private readonly log = new Logger('ExternalIntegrations');
  private teamsTimer: NodeJS.Timeout | undefined;
  private teamsDispatchInflight = false;
  private zoomTimer: NodeJS.Timeout | undefined;
  private zoomBusy: Promise<unknown> | null = null;
  private calendarTimer: NodeJS.Timeout | undefined;
  private calendarBusy: Promise<unknown> | null = null;
  private calendarLastRunAt = 0;

  constructor(
    private readonly db: DbService,
    private readonly limiter: RateLimiter,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  private encKeys(): Buffer[] {
    const keys = integrationEncKeys(this.config.totpEncKey, this.config.integrationEncKey);
    if (!keys) throw new ProblemException(500, 'internal_error', { detail: 'The integration secret key is not configured.' });
    return keys;
  }

  /** The key new integration secrets encrypt under: INTEGRATION_ENC_KEY when set, else the derived key. */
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
    // Calendar scheduled sync (job_registry code calendar_sync, seeded ON): once a System
    // Admin enables Calendar, sync runs automatically every sync_interval_minutes
    // (default 15) respecting the configured direction; the manual push/pull endpoints
    // stay as admin overrides. Off/unconfigured Calendar is a silent no-op.
    this.calendarTimer = setInterval(() => {
      void gated(this.db, 'calendar_sync', () => this.calendarSyncTick())
        .catch((e: unknown) => this.log.warn(`calendar_sync failed: ${e instanceof Error ? e.message : 'error'}`));
    }, 60_000);
    this.calendarTimer.unref();
  }

  async onModuleDestroy(): Promise<void> {
    if (this.zoomTimer) clearInterval(this.zoomTimer);
    this.zoomTimer = undefined;
    if (this.teamsTimer) clearInterval(this.teamsTimer);
    this.teamsTimer = undefined;
    if (this.calendarTimer) clearInterval(this.calendarTimer);
    this.calendarTimer = undefined;
    if (this.zoomBusy) await this.zoomBusy.catch(() => undefined);
    if (this.calendarBusy) await this.calendarBusy.catch(() => undefined);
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
    let secret: string | null = null;
    if (typeof r.secret_enc === 'string' && r.secret_enc) {
      try {
        secret = makeVault(this.config.fileEnc, this.encKey()).decrypt(kind, r.secret_enc); // 9991 vault; legacy v1 readable
      } catch {
        throw new ProblemException(500, 'internal_error', { detail: 'The stored integration secret cannot be read.' });
      }
    }
    return { enabled: r.enabled === true, config: (r.config as Json) ?? {}, secret };
  }

  // ---- Settings (System Admin) ----
  async listSettings(): Promise<Json> {
    const r = await this.door(Prisma.sql`SELECT ext_settings_json() AS r`);
    const items = Array.isArray(r.items) ? (r.items as Json[]) : [];
    return { ...r, items: items.map((i) => ({ ...i, config: withoutExtActivationProof((i.config as Json) ?? {}) })) };
  }

  async saveSetting(rawKind: string, raw: unknown): Promise<Json> {
    const kind = this.kind(rawKind);
    const b = parse(settingBody, raw);
    if (b.enabled && (kind === 'esign' || kind === 'erp' || kind === 'jira') && !b.config.base_url) {
      throw problems.validation([{ path: '/config/base_url', code: 'invalid', message: 'A base URL is required to enable this integration.' }]);
    }
    if (b.enabled && kind === 'jira' && !b.config.project_key) {
      throw problems.validation([{ path: '/config/project_key', code: 'invalid', message: 'A project key is required to enable this integration.' }]);
    }
    if (b.enabled && kind === 'teams' && b.config.graph_enabled && b.config.client_id && !/^[0-9a-fA-F-]{36}$/.test(b.config.client_id)) {
      throw problems.validation([{ path: '/config/client_id', code: 'invalid', message: 'A Teams Graph client_id must be a GUID.' }]);
    }
    if (b.enabled && kind === 'slack' && !b.config.channel) {
      throw problems.validation([{ path: '/config/channel', code: 'invalid', message: 'A channel is required to enable this integration.' }]);
    }
    if (b.enabled && kind === 'zoom' && !b.config.client_id) {
      throw problems.validation([{ path: '/config/client_id', code: 'invalid', message: 'A Zoom client_id is required to enable this integration.' }]);
    }
    if (b.enabled && kind === 'zoom' && (b.config.auth_mode ?? 'server_to_server') === 'server_to_server' && !b.config.account_id) {
      throw problems.validation([{ path: '/config/account_id', code: 'invalid', message: 'A Zoom account_id is required for server-to-server OAuth.' }]);
    }
    if (b.enabled && kind === 'calendar') {
      const missing: { path: string; code: string; message: string }[] = [];
      if (!b.config.calendar_provider) missing.push({ path: '/config/calendar_provider', code: 'invalid', message: 'calendar_provider is required to enable Calendar sync.' });
      if (!b.config.calendar_id) missing.push({ path: '/config/calendar_id', code: 'invalid', message: 'calendar_id is required to enable Calendar sync.' });
      if (b.config.calendar_provider === 'outlook') {
        for (const f of ['client_id', 'tenant_id', 'outlook_user_id'] as const) {
          if (!b.config[f]) missing.push({ path: `/config/${f}`, code: 'invalid', message: `${f} is required to enable Outlook calendar sync (app-only).` });
        }
      }
      if (missing.length) throw problems.validation(missing);
    }
    if (b.enabled && kind === 'teams' && !b.config.channel) {
      throw problems.validation([{ path: '/config/channel', code: 'invalid', message: 'A channel is required to enable this integration.' }]);
    }
    // Teams {webhook_url, security_token, client_secret} and Google Meet
    // {client_secret, refresh_token} secrets are envelopes in the one sealed slot
    // (framework vault, 9991): a partial rotation from the screen (one password
    // field filled) merges over the stored envelope, so rotating one field never
    // wipes the others. Enabling/activating names every missing field.
    let secretToStore = b.secret;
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
    // Calendar partial rotation: the card sends only the credential being replaced; merge it
    // over the sealed envelope so the other provider credential survives (clear_secret wipes all).
    if (kind === 'calendar' && b.secret && !b.clear_secret) {
      secretToStore = await this.calendarMergedSecret(b.secret);
    }
    if (b.enabled && kind === 'calendar') {
      const part = b.config.calendar_provider === 'outlook' ? 'outlook_client_secret' : 'google_service_account_key';
      const effective = secretToStore && !b.clear_secret
        ? this.calendarSecretParts(secretToStore)
        : b.clear_secret ? {} : this.calendarSecretParts((await this.setting('calendar')).secret);
      if (!effective[part]) {
        throw problems.validation([{ path: `/secret/${part}`, code: 'invalid', message: `${part} is required to enable Calendar sync; save it in its own field first.` }]);
      }
    }
    // Calendar activation gate (point 37): enabling, or changing the tested
    // connection while enabled, needs a fresh successful test of exactly
    // these values. Saving other fields (direction, interval, timezone) of
    // an already-enabled, unchanged connection needs no retest. Delete
    // (disabled, empty config, cleared secret) drops the proof with the
    // config and clears every cached provider token, so nothing revives.
    let configToStore: Json = { ...(b.config as Json) };
    if (kind === 'calendar') {
      const stored = await this.setting('calendar');
      const part = b.config.calendar_provider === 'outlook' ? 'outlook_client_secret' : 'google_service_account_key';
      const effectiveParts = b.clear_secret ? {}
        : secretToStore ? this.calendarSecretParts(secretToStore)
        : this.calendarSecretParts(stored.secret);
      const fingerprint = calendarFingerprint(b.config as Json, String(effectiveParts[part] ?? ''), calendarOauthParts(effectiveParts));
      const storedPart = stored.config.calendar_provider === 'outlook' ? 'outlook_client_secret' : 'google_service_account_key';
      const storedFingerprint = calendarFingerprint(stored.config, String(this.calendarSecretParts(stored.secret)[storedPart] ?? ''), calendarOauthParts(this.calendarSecretParts(stored.secret)));
      const proof = stored.config[EXT_ACTIVATION_PROOF_KEY];
      const proofValid = extActivationProofValid(this.encKey(), proof, 'calendar', fingerprint);
      if (b.enabled && !(stored.enabled && fingerprint === storedFingerprint) && !proofValid) {
        throw problems.validation([{ path: '/enabled', code: 'invalid',
          message: 'Test the calendar connection successfully before enabling it; the test must match the provider, calendar and credential being saved.' }]);
      }
      if (proofValid) configToStore[EXT_ACTIVATION_PROOF_KEY] = proof;
    }
    const enc = secretToStore && !b.clear_secret ? makeVault(this.config.fileEnc, this.encKey()).encrypt(kind, secretToStore) : null; // 9991 vault envelope
    const saved = await this.door(Prisma.sql`SELECT ext_setting_save(${kind}::text, ${b.enabled}::boolean,
      ${JSON.stringify(configToStore)}::jsonb, ${enc}::text, ${b.clear_secret}::boolean, ${b.reason}::text) AS r`);
    if (kind === 'calendar') this.calTokenCache.clear();
    // A wipe save is a full delete, not a shell: links, log, per-person connections and
    // tokens, OAuth states and outbox rows go too, so nothing revives.
    if (kind === 'calendar' && !b.enabled && b.clear_secret
      && Object.keys(b.config as Json).length === 0) {
      return this.deleteCalendar(b.reason);
    }
    return { ...saved, config: withoutExtActivationProof((saved.config as Json) ?? {}) };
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
    return this.door(Prisma.sql`SELECT esign_create(${JSON.stringify(payload)}::jsonb, ${b.reason}::text) AS r`);
  }

  async listEnvelopes(): Promise<Json> {
    return this.door(Prisma.sql`SELECT esign_list() AS r`);
  }

  async getEnvelope(id: string): Promise<Json> {
    parse(z.string().uuid(), id);
    return this.door(Prisma.sql`SELECT esign_get(${id}::uuid) AS r`);
  }

  /** Sends a draft envelope through the configured provider; a provider failure keeps it a draft with the error. */
  async sendEnvelope(id: string): Promise<Json> {
    parse(z.string().uuid(), id);
    const env = await this.getEnvelope(id);
    const s = await this.setting('esign');
    if (!s.enabled || !s.secret || typeof s.config.base_url !== 'string') {
      throw new ProblemException(403, 'action_forbidden', { detail: 'E-signature is off. A System Admin enables it in Settings first.' });
    }
    const url = `${s.config.base_url.replace(/\/$/, '')}${(s.config.push_path as string) ?? '/envelopes'}`;
    // Pinned delivery (Strix 2026-12-18): resolve once, connect only to the validated
    // addresses; a second DNS answer can never steer the secret-bearing request elsewhere.
    const resolved = await resolveWebhookUrl(url);
    let externalId: string | null = null;
    let error: string | null = 'error' in resolved ? `provider URL refused: ${resolved.error}` : null;
    if (!error && 'target' in resolved) {
      try {
        const res = await requestPinnedHttpsBody(resolved.target, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${s.secret}` },
          body: JSON.stringify({
            subject: env.subject, document_ref: env.document_ref, signers: env.signers,
            record_register: env.record_register, record_id: env.record_id,
          }),
          timeoutMs: 10_000, maxResponseBytes: 1_000_000,
        });
        let body: Json = {};
        try { body = JSON.parse(res.body.toString('utf8')) as Json; } catch { body = {}; }
        if (res.status < 200 || res.status >= 300) error = `provider answered ${res.status}`;
        else externalId = typeof body.id === 'string' ? body.id : typeof body.envelope_id === 'string' ? body.envelope_id : null;
        if (!error && !externalId) error = 'provider returned no envelope id';
      } catch {
        error = 'provider request failed';
      }
    }
    return this.door(Prisma.sql`SELECT esign_mark_sent(${id}::uuid, ${externalId}::text, ${error}::text) AS r`);
  }

  async esignCallback(rawBody: Buffer | undefined, signature: string | undefined, body: Json, ip: string | null): Promise<Json> {
    await this.requireWebhook('esign', rawBody, signature, ip);
    return this.doorJob(Prisma.sql`SELECT esign_callback(${JSON.stringify(body)}::jsonb) AS r`, 'esign_callback');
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
    const where = b.entity_type ? `${b.entity_type}${b.local_id ? ` ${b.local_id}` : ''}` : 'Sham';
    if (config.message_format === 'text') return { text: `${b.title}\n${b.text}` };
    return {
      '@type': 'MessageCard', '@context': 'https://schema.org/extensions', summary: b.title, themeColor: '0078D4',
      sections: [{ activityTitle: b.title, activitySubtitle: `${b.event_type} · ${where}`, text: b.text }],
    };
  }

  /** Posts one notification to the configured channel; a provider failure keeps the message queued with the error. */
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

  async teamsWebhook(authHeader: string | undefined, rawBody: Buffer | undefined, body: Json, ip: string | null): Promise<Json> {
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
    const checks: Json[] = [
      { name: 'settings_complete', ok: missing.length === 0, detail: missing.join(', ') || 'complete' },
      { name: 'activation_state', ok: true, detail: s.enabled ? 'enabled' : 'not yet enabled (pre-activation test)' },
    ];
    const missing = s.enabled ? teamsGraphMissing(s.config, env) : ['enabled', ...teamsGraphMissing(s.config, env)];
    const checks: Json[] = [{ name: 'settings_complete', ok: missing.length === 0, detail: missing.join(', ') || 'complete' }];
    if (missing.length === 0) {
      try {
        await this.teamsToken(s.config, env);
        checks.push({ name: 'oauth_token', ok: true, detail: 'client-credentials token issued' });
        const org = await this.teamsGraph(s.config, env, 'GET', `/users/${encodeURIComponent(String(s.config.organizer_upn))}?$select=id,displayName,userPrincipalName`);
        checks.push({ name: 'organizer', ok: typeof org.id === 'string', detail: String(org.userPrincipalName ?? '') });
        if (typeof s.config.team_id === 'string' && typeof s.config.channel_id === 'string') {
          const ch = await this.teamsGraph(s.config, env, 'GET',
            `/teams/${encodeURIComponent(s.config.team_id)}/channels/${encodeURIComponent(s.config.channel_id)}?$select=id,displayName`);
          checks.push({ name: 'channel', ok: typeof ch.id === 'string', detail: String(ch.displayName ?? '') });
        }
      } catch (e) {
        checks.push({ name: 'graph', ok: false, detail: e instanceof Error ? e.message : 'graph request failed' });
      }
    }
    const ok = checks.every((c) => c.ok === true);
    const recorded = await this.door(Prisma.sql`SELECT teams_connection_record(${JSON.stringify({
      ok, detail: { checks, missing },
    })}::jsonb, ${b.reason}::text) AS r`);
    return { ok, checks, missing, recorded_at: recorded.created_at };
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
    return { ok, missing, enabled: s.enabled };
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

  async googleMeetMeetingGet(meetingId: string): Promise<Json> {
    parse(z.string().uuid(), meetingId);
    return this.door(Prisma.sql`SELECT google_meet_meeting_get(${meetingId}::uuid) AS r`);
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

  /** Enabled Slack setting with its sealed webhook/bot credentials, or the same refusal both callers raised inline. */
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

  /** One incoming-webhook post after the public-address check; returns the provider error text, or null when posted. */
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
    let error: string | null = null;
    let externalId: string | null = null;
    if (botToken) {
      const apiBase = (typeof s.config.base_url === 'string' ? s.config.base_url : 'https://slack.com/api').replace(/\/$/, '');
      const url = `${apiBase}/chat.postMessage`;
      const bad = await checkWebhookUrl(url);
      if (bad) error = `provider URL refused: ${bad}`;
      else {
        try {
          const res = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${botToken}` },
            body: JSON.stringify({ channel: s.config.channel, ...(this.slackBlocks(s.config, b) as Json) }),
            signal: AbortSignal.timeout(10_000),
            redirect: 'error',
          });
          const data = (await res.json().catch(() => ({}))) as Json;
          if (!res.ok || data.ok !== true) error = `provider answered ${res.status}`;
          else externalId = typeof data.ts === 'string' ? data.ts : null;
        } catch {
          error = 'provider request failed';
        }
      }
    } else {
      error = await this.slackWebhookPost(webhookUrl, this.slackBlocks(s.config, b));
    }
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
    return {
      ok: error === null, mode, message_id: created.id, team,
      checks: [{ name: mode === 'bot' ? 'auth.test' : 'webhook_post', ok: error === null, detail: error ?? 'ok' }],
    };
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

  // ---- Zoom (migration 99994) ----
  // Off by default like every external kind: a System Admin enters auth_mode, account_id/client_id
  // (config) and the secret envelope {"client_secret", "webhook_secret_token"} (encrypted, never
  // returned), tests the connection, and flips the toggle. After that data entry it is
  // activation-only: meetings are created through the Zoom API, invites are registered, recordings
  // and transcripts sync back to the meeting minutes, and decisions stay linked through the
  // framework (connect_meeting_id / entity_type + local_id), never through a Zoom-only copy.
  private zoomTokenCache: { token: string; expiresAt: number } | null = null;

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
    const host = new URL(url).hostname;
    if (host === 'api.zoom.us' || host === 'zoom.us') return true;
    return (await checkWebhookUrl(url)) === null;
  }

  private async zoomFetch(url: string, init: RequestInit): Promise<Response> {
    if (!(await this.zoomUrlAllowed(url))) {
      throw new ProblemException(422, 'validation_failed', { detail: 'The Zoom base URL was refused.' });
    }
    return this.pinnedFetch(url, init as { method?: string; headers?: Record<string, string>; body?: string }) as unknown as Promise<Response>;
  }

  private async zoomAccessToken(s: { enabled: boolean; config: Json; secret: string | null }, job = false): Promise<string> {
    if (this.zoomTokenCache && this.zoomTokenCache.expiresAt > Date.now() + 60_000) {
      return this.zoomTokenCache.token;
    }
    const cfg = this.zoomConfig(s);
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
      let refresh = '';
      try {
        const parsed = JSON.parse(decryptSecret(this.encKey(), 'ext:zoom:oauth', enc).toString('utf8')) as Json;
        if (typeof parsed.access_token === 'string' && typeof parsed.expires_at === 'number'
          && parsed.expires_at > Date.now() + 60_000) {
          this.zoomTokenCache = { token: parsed.access_token, expiresAt: parsed.expires_at };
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
    this.zoomTokenCache = { token, expiresAt };
    if (cfg.authMode === 'oauth' && typeof data.refresh_token === 'string') {
      const enc = encryptSecret(this.encKey(), 'ext:zoom:oauth', Buffer.from(JSON.stringify({
        access_token: token, refresh_token: data.refresh_token, expires_at: expiresAt, scope: data.scope,
      }), 'utf8'));
      await this.doorZoom(Prisma.sql`SELECT zoom_token_save(${enc}::text, ${'Zoom OAuth token refreshed.'}::text) AS r`, job);
    }
    return token;
  }

  private async zoomSetting(job = false): Promise<{ enabled: boolean; config: Json; secret: string | null }> {
    const s = await this.setting('zoom', job);
    if (!s.enabled || !s.secret) {
      throw new ProblemException(403, 'action_forbidden', { detail: 'Zoom is off. A System Admin enables it in Settings first.' });
    }
    return s;
  }

  /** Connection test: OAuth token + GET /v2/users/me. Never returns the secret or the token. */
  async zoomTestConnection(raw: unknown): Promise<Json> {
    parse(z.object({ reason }).strict(), raw);
    const s = await this.zoomSetting();
    this.zoomTokenCache = null;
    const token = await this.zoomAccessToken(s);
    const cfg = this.zoomConfig(s);
    const res = await this.zoomFetch(`${cfg.apiBase}/v2/users/me`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) throw new ProblemException(502, 'service_unavailable', { detail: `Zoom answered ${res.status}.` });
    const me = (await res.json()) as Json;
    return {
      ok: true, auth_mode: cfg.authMode,
      user_id: typeof me.id === 'string' ? me.id : null,
      email: typeof me.email === 'string' ? me.email : null,
      account_id: typeof me.account_id === 'string' ? me.account_id : cfg.accountId || null,
    };
  }

  /** Starts user OAuth: returns the Zoom authorize URL; the state is hashed, single-use, expiring. */
  async zoomOauthStart(raw: unknown): Promise<Json> {
    const b = parse(z.object({ redirect_uri: httpsUrl, reason }).strict(), raw);
    const s = await this.zoomSetting();
    const cfg = this.zoomConfig(s);
    if (!cfg.clientId) {
      throw problems.validation([{ path: '/config/client_id', code: 'invalid', message: 'A Zoom client_id is required.' }]);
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
    if (!s.enabled || !s.secret) throw problems.unauthenticated('This integration is off.');
    const cfg = this.zoomConfig(s);
    const env = this.secretEnvelope(s.secret);
    const clientSecret = typeof env.client_secret === 'string' ? env.client_secret : '';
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
    const s = await this.zoomSetting(job);
    const cfg = this.zoomConfig(s);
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
    let status = 'invited';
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

  /** Syncs cloud recordings + transcript for one meeting into zoom_artifacts (the minutes source). */
  async zoomSyncArtifacts(meetingRowId: string, raw: unknown): Promise<Json> {
    const b = parse(z.object({ reason }).strict(), raw);
    const s = await this.zoomSetting();
    const cfg = this.zoomConfig(s);
    const all = await this.zoomMeetings();
    const meeting = (all.items as Json[]).find((m) => m.id === meetingRowId);
    if (!meeting || typeof meeting.zoom_meeting_id !== 'string' || !meeting.zoom_meeting_id) {
      throw problems.notFound();
    }
    const token = await this.zoomAccessToken(s);
    const res = await this.zoomFetch(
      `${cfg.apiBase}/v2/meetings/${encodeURIComponent(meeting.zoom_meeting_id)}/recordings`,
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
        zoom_meeting_id: meetingRowId, zoom_meeting_ref: meeting.zoom_meeting_id, kind,
        zoom_file_id: typeof f.id === 'string' ? f.id : undefined, file_type: fileType,
        download_url: downloadUrl, transcript_text: transcriptText, status: 'available',
        dedup_key: `zoom:${meeting.zoom_meeting_id}:${typeof f.id === 'string' ? f.id : fileType}`,
        payload: { recording_type: f.recording_type, file_size: f.file_size },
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
    await this.zoomSetting(job);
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
          const starts = typeof payload.starts_at === 'string' ? payload.starts_at : new Date().toISOString();
          const ends = typeof payload.ends_at === 'string' ? Date.parse(payload.ends_at) : NaN;
          const duration = Number.isFinite(ends)
            ? Math.max(1, Math.min(1440, Math.round((ends - Date.parse(starts)) / 60_000))) : 60;
          const made = await this.zoomCreateMeeting({
            connect_meeting_id: q.connect_meeting_id, entity_type: 'meeting',
            local_id: q.connect_meeting_id, topic: String(payload.topic ?? 'Meeting'),
            agenda: String(payload.agenda ?? ''), starts_at: starts, duration_minutes: duration,
            invites: [],
            dedup_key: typeof q.connect_meeting_id === 'string' && q.connect_meeting_id
              ? `connect:${q.connect_meeting_id}` : `queue:${String(q.id)}`,
            reason: b.reason,
          }, job);
          if (made.status === 'failed' || made.status === 'creating') {
            throw new Error(made.status === 'creating' ? 'create in progress elsewhere' : 'create failed');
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
      } catch {
        // Transient failure: the mark requeues with backoff (5 attempts), never drops the row.
        const marked = await this.doorZoom(Prisma.sql`SELECT zoom_queue_mark(${String(q.id)}::uuid, ${'failed'}::text,
          ${'processing failed; retry scheduled'}::text) AS r`, job);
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
    return recorded;
  }

  // ---- Calendar sync (migration 9993) ----
  private calTokenCache = new Map<string, { token: string; exp: number }>();

  /**
   * The sealed Calendar secret is one JSON envelope entered part by part from the settings
   * card: {"google_service_account_key"?, "outlook_client_secret"?}. A legacy raw stored
   * secret is read as the part it plainly is (a service-account JSON key, else the Outlook
   * client secret) so an already-configured calendar keeps working and is upgraded to the
   * envelope on its next rotation. Values are never returned.
   */
  private calendarSecretParts(raw: string | null): Json {
    if (!raw) return {};
    try {
      const parsed: unknown = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const o = parsed as Json;
        if (typeof o.google_service_account_key === 'string' || typeof o.outlook_client_secret === 'string'
          || typeof o.google_oauth_client_secret === 'string' || typeof o.outlook_oauth_client_secret === 'string') {
          return {
            ...(typeof o.google_oauth_client_secret === 'string' && o.google_oauth_client_secret ? { google_oauth_client_secret: o.google_oauth_client_secret } : {}),
            ...(typeof o.outlook_oauth_client_secret === 'string' && o.outlook_oauth_client_secret ? { outlook_oauth_client_secret: o.outlook_oauth_client_secret } : {}),
            ...(typeof o.google_service_account_key === 'string' && o.google_service_account_key ? { google_service_account_key: o.google_service_account_key } : {}),
            ...(typeof o.outlook_client_secret === 'string' && o.outlook_client_secret ? { outlook_client_secret: o.outlook_client_secret } : {}),
          };
        }
        if (typeof o.client_email === 'string' && typeof o.private_key === 'string') {
          return { google_service_account_key: raw };
        }
      }
    } catch { /* not JSON: legacy Outlook client secret below */ }
    return { outlook_client_secret: raw };
  }

  /**
   * Merge a partial Calendar credential rotation over the stored sealed envelope. Only the
   * two known parts are accepted; an empty string removes that one credential; clear_secret
   * (handled by the caller) wipes the whole envelope. Rotating one provider credential
   * never silently drops the other.
   */
  private async calendarMergedSecret(incoming: string): Promise<string> {
    let parsed: unknown;
    try { parsed = JSON.parse(incoming); } catch { parsed = null; }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw problems.validation([{ path: '/secret', code: 'invalid', message: 'Enter the Google service-account key and the Outlook client secret in their own fields.' }]);
    }
    const keys = ['google_service_account_key', 'outlook_client_secret', 'google_oauth_client_secret', 'outlook_oauth_client_secret'];
    const bad = Object.entries(parsed as Json).filter(([k, v]) => !keys.includes(k) || typeof v !== 'string' || v.length > 4000);
    if (bad.length) {
      throw problems.validation(bad.map(([k]) => ({ path: `/secret/${k}`, code: 'invalid', message: `Unknown or invalid Calendar credential: ${k}.` })));
    }
    const cur = await this.setting('calendar');
    const merged: Json = { ...this.calendarSecretParts(cur.secret) };
    for (const k of keys) {
      const v = (parsed as Json)[k];
      if (typeof v !== 'string') continue;
      if (v.trim()) merged[k] = v.trim(); else delete merged[k];
    }
    if (typeof merged.google_service_account_key === 'string') {
      let key: Json | null = null;
      try { key = JSON.parse(merged.google_service_account_key) as Json; } catch { key = null; }
      if (!key || typeof key.client_email !== 'string' || !/@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.gserviceaccount\.com$/.test(key.client_email)
        || typeof key.private_key !== 'string' || !key.private_key.includes('PRIVATE KEY')) {
        throw problems.validation([{ path: '/secret/google_service_account_key', code: 'invalid', message: 'The Google service-account key must be the JSON key file content (client_email and private_key).' }]);
      }
    }
    if (typeof merged.outlook_client_secret === 'string' && merged.outlook_client_secret.length < 8) {
      throw problems.validation([{ path: '/secret/outlook_client_secret', code: 'invalid', message: 'The Outlook client secret is too short.' }]);
    }
    if (!Object.keys(merged).length) {
      throw problems.validation([{ path: '/secret', code: 'invalid', message: 'No Calendar credential remains; use clear secret to delete the stored secret.' }]);
    }
    return JSON.stringify(merged);
  }

  /** The one Outlook calendar path builder (app-only): /users/{outlook_user_id}/calendars/{id}. */
  private outlookCalendarUrl(config: Json, calendarId: string, suffix = ''): string {
    const user = encodeURIComponent(String(config.outlook_user_id ?? ''));
    return `https://graph.microsoft.com/v1.0/users/${user}/calendars/${encodeURIComponent(calendarId)}${suffix}`;
  }

  /**
   * Access token for the configured provider, acquired from the stored credential part
   * (never hardcoded, no pasted-token fallback): Google takes its service-account JSON key
   * (RS256 JWT exchange); Outlook takes the app-only client-credentials flow (client_id +
   * tenant_id in config, outlook_client_secret in the envelope). Every outbound call goes
   * through pinnedFetch (SSRF/DNS-rebinding blocked, redirects never followed). Tokens are
   * cached in memory under a key carrying the credential fingerprint, so a rotated or
   * deleted secret can never reuse a token minted from the old one; the connection test
   * passes noCache so it always proves the current credential.
   */
  private async calendarAccessToken(provider: string, config: Json, parts: Json, noCache = false): Promise<string> {
    const credential = provider === 'google' ? String(parts.google_service_account_key ?? '') : String(parts.outlook_client_secret ?? '');
    const cacheKey = [provider, String(config.calendar_id ?? ''), String(config.client_id ?? ''),
      String(config.tenant_id ?? ''), String(config.outlook_user_id ?? ''),
      createHash('sha256').update(credential).digest('hex')].join(':');
    const cached = noCache ? undefined : this.calTokenCache.get(cacheKey);
    if (cached && cached.exp > Date.now() / 1000 + 60) return cached.token;
    let token: string | null = null;
    let exp = 0;
    try {
      if (provider === 'google') {
        const key = JSON.parse(credential) as Json;
        const now = Math.floor(Date.now() / 1000);
        const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
        const claims = Buffer.from(JSON.stringify({
          iss: key.client_email, scope: 'https://www.googleapis.com/auth/calendar',
          aud: 'https://oauth2.googleapis.com/token', exp: now + 3600, iat: now,
        })).toString('base64url');
        const unsigned = `${header}.${claims}`;
        const sig = createSign('RSA-SHA256').update(unsigned).sign(key.private_key as string, 'base64url');
        const res = await this.pinnedFetch('https://oauth2.googleapis.com/token', {
          method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: `grant_type=${encodeURIComponent('urn:ietf:params:oauth:grant-type:jwt-bearer')}&assertion=${encodeURIComponent(`${unsigned}.${sig}`)}`,
        });
        const data = (await res.json().catch(() => ({}))) as Json;
        if (!res.ok || typeof data.access_token !== 'string') throw new Error('token exchange failed');
        token = data.access_token as string;
        exp = now + (typeof data.expires_in === 'number' ? data.expires_in : 3600);
      } else {
        const res = await this.pinnedFetch(`https://login.microsoftonline.com/${encodeURIComponent(String(config.tenant_id))}/oauth2/v2.0/token`, {
          method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: `client_id=${encodeURIComponent(String(config.client_id))}&client_secret=${encodeURIComponent(credential)}&scope=${encodeURIComponent('https://graph.microsoft.com/.default')}&grant_type=client_credentials`,
        });
        const data = (await res.json().catch(() => ({}))) as Json;
        if (!res.ok || typeof data.access_token !== 'string') throw new Error('token exchange failed');
        token = data.access_token as string;
        exp = Math.floor(Date.now() / 1000) + (typeof data.expires_in === 'number' ? data.expires_in : 3600);
      }
    } catch {
      token = null;
    }
    if (!token) throw new ProblemException(502, 'internal_error', { detail: 'The calendar provider could not be reached with the stored credentials.' });
    if (!noCache) this.calTokenCache.set(cacheKey, { token, exp });
    return token;
  }

  /**
   * Calendar setting with its credential parts. Push/pull/links/freebusy refuse while off
   * (403). The connection test is the one door allowed before activation: configured-but-off
   * is testable (no 403), while a missing field or credential part is a validation error
   * naming exactly what to save first.
   */
  private async calendarSetting(forTest = false, system = false): Promise<{ enabled: boolean; provider: string; calendarId: string; config: Json; parts: Json }> {
    const s = await this.setting('calendar', system);
    if (!s.enabled && !forTest) {
      throw new ProblemException(403, 'action_forbidden', { detail: 'Calendar sync is off. A System Admin enables it in Settings first.' });
    }
    const provider = typeof s.config.calendar_provider === 'string' ? s.config.calendar_provider : '';
    const calendarId = typeof s.config.calendar_id === 'string' ? s.config.calendar_id : '';
    const missing: { path: string; code: string; message: string }[] = [];
    if (provider !== 'google' && provider !== 'outlook') {
      missing.push({ path: '/config/calendar_provider', code: 'invalid', message: 'calendar_provider is required; save the Calendar settings first.' });
    }
    if (!calendarId) {
      missing.push({ path: '/config/calendar_id', code: 'invalid', message: 'calendar_id is required; save the Calendar settings first.' });
    }
    if (provider === 'outlook') {
      for (const f of ['client_id', 'tenant_id', 'outlook_user_id']) {
        if (typeof s.config[f] !== 'string' || !s.config[f]) {
          missing.push({ path: `/config/${f}`, code: 'invalid', message: `${f} is required for Outlook calendar sync (app-only).` });
        }
      }
    }
    const parts = this.calendarSecretParts(s.secret);
    const part = provider === 'outlook' ? 'outlook_client_secret' : 'google_service_account_key';
    if ((provider === 'google' || provider === 'outlook') && !parts[part]) {
      missing.push({ path: `/secret/${part}`, code: 'invalid', message: `${part} is required; save it in its own field first, then test the connection.` });
    }
    if (missing.length) throw problems.validation(missing);
    return { enabled: s.enabled, provider, calendarId, config: s.config, parts };
  }

  /** Calendar door: the signed calendar_sync job in the background, the signed-in admin otherwise. */
  private doorCalendar(sql: Prisma.Sql, job: boolean): Promise<Json> {
    return job ? this.doorJob(sql, 'calendar_sync') : this.door(sql);
  }

  /**
   * Automatic Calendar sync: runs at most once per sync_interval_minutes (5-1440,
   * default 15 when unset) while the kind is enabled. Direction is a real gate here
   * too: inbound/two_way pulls, outbound/two_way pushes every due link. A provider
   * failure is logged and retried next interval, never an error loop.
   */
  private async calendarSyncTick(): Promise<void> {
    if (this.calendarBusy) return;
    let s: { enabled: boolean; config: Json; secret: string | null };
    try { s = await this.setting('calendar', true); } catch { return; }
    if (!s.enabled || !s.secret) return;
    const rawInterval = s.config.sync_interval_minutes;
    const interval = typeof rawInterval === 'number' && rawInterval >= 5 && rawInterval <= 1440 ? rawInterval : 15;
    if (Date.now() - this.calendarLastRunAt < interval * 60_000) return;
    this.calendarLastRunAt = Date.now();
    const reason = 'Automatic Calendar sync (calendar_sync).';
    const run = async (): Promise<void> => {
      const direction = typeof s.config.direction === 'string' ? s.config.direction : 'two_way';
      // Sole Outbox drain: due pending pushes retry here (backoff/dead-letter in the
      // outbox row itself), before any new due-link push is enqueued.
      if (direction !== 'inbound') {
        const dueBox = await this.doorJob(Prisma.sql`SELECT calendar_outbox_due(50) AS r`, 'calendar_sync')
          .catch(() => ({ items: [] }) as Json);
        for (const item of (Array.isArray(dueBox.items) ? dueBox.items : []) as Json[]) {
          const subject = (item.subject as Json) ?? {};
          if (typeof subject.link_id !== 'string') continue;
          await this.pushCalendarLinkInternal(subject.link_id, reason, true)
            .catch((e: unknown) => this.log.warn(`calendar_sync outbox retry failed: ${e instanceof Error ? e.message : 'error'}`));
        }
      }
      if (direction !== 'outbound') {
        await this.pullCalendarInternal(reason, undefined, undefined, true)
          .catch((e: unknown) => this.log.warn(`calendar_sync pull failed: ${e instanceof Error ? e.message : 'error'}`));
      }
      if (direction !== 'inbound') {
        const due = await this.doorJob(Prisma.sql`SELECT calendar_links_due(50) AS r`, 'calendar_sync');
        const ids = Array.isArray(due.ids) ? due.ids : [];
        for (const id of ids) {
          if (typeof id !== 'string') continue;
          await this.pushCalendarLinkInternal(id, reason, true)
            .catch((e: unknown) => this.log.warn(`calendar_sync push failed: ${e instanceof Error ? e.message : 'error'}`));
        }
      }
    };
    this.calendarBusy = run();
    try { await this.calendarBusy; } finally { this.calendarBusy = null; }
  }

  async saveCalendarLink(raw: unknown): Promise<Json> {
    const b = parse(calendarLinkBody, raw);
    const { provider, calendarId } = await this.calendarSetting();
    const payload = { ...b, provider, calendar_id: calendarId };
    return this.door(Prisma.sql`SELECT calendar_link_save(${JSON.stringify(payload)}::jsonb, ${b.reason}::text) AS r`);
  }

  async listCalendarLinks(): Promise<Json> {
    return this.door(Prisma.sql`SELECT calendar_links_json() AS r`);
  }

  /** Pushes one link to the provider and records the result; the event log is the audit trail. */
  async pushCalendarLink(linkId: string, raw: unknown): Promise<Json> {
    const b = parse(pushBody, raw);
    return this.pushCalendarLinkInternal(linkId, b.reason, false);
  }

  private async pushCalendarLinkInternal(linkId: string, reason: string, job: boolean): Promise<Json> {
    parse(z.string().uuid(), linkId);
    const { provider, calendarId, config, parts } = await this.calendarSetting(false, job);
    // The configured direction is a real gate, not a label: inbound-only never writes out.
    if (config.direction === 'inbound') {
      throw new ProblemException(403, 'action_forbidden', { detail: 'Calendar sync direction is inbound only; push is disabled in Settings.' });
    }
    const ev = await this.doorCalendar(Prisma.sql`SELECT calendar_event_outbound(${linkId}::uuid, ${randomUUID()}::text, ${reason}::text) AS r`, job);
    const token = await this.calendarAccessToken(provider, config, parts);
    const tz = typeof config.timezone === 'string' ? config.timezone : undefined;
    const start = typeof ev.start === 'string' ? ev.start : null;
    const end = typeof ev.end === 'string' ? ev.end : null;
    let error: string | null = null;
    let externalId: string | null = typeof ev.external_event_id === 'string' ? ev.external_event_id : null;
    const googleTime = (v: string | null) => (v ? (/T00:00:00/.test(v) ? { date: v.slice(0, 10) } : { dateTime: v, timeZone: tz }) : undefined);
    const deterministicId = provider === 'google' && !externalId ? calendarGoogleEventId(linkId) : null;
    const body = provider === 'google'
      ? { ...(deterministicId ? { id: deterministicId } : {}), summary: ev.title, start: googleTime(start), end: googleTime(end),
          extendedProperties: { private: { sham_entity_type: ev.entity_type, sham_local_id: ev.local_id } } }
      : { transactionId: linkId, subject: ev.title,
          start: start ? { dateTime: start, timeZone: tz ?? 'UTC' } : undefined,
          end: end ? { dateTime: end, timeZone: tz ?? 'UTC' } : undefined };
    const url = provider === 'google'
      ? `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events${externalId ? `/${encodeURIComponent(externalId)}` : ''}`
      : this.outlookCalendarUrl(config, calendarId, `/events${externalId ? `/${encodeURIComponent(externalId)}` : ''}`);
    let attempts = 0;
    for (attempts = 1; attempts <= 3; attempts++) {
      error = null;
      let transient = false;
      try {
        let res = await this.pinnedFetch(url, {
          method: externalId ? 'PATCH' : 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify(body), signal: AbortSignal.timeout(10_000), redirect: 'error',
        });
        // The deterministic Google id already exists: an earlier ambiguous
        // attempt created it, so update that same event instead of duplicating.
        if (deterministicId && res.status === 409) {
          res = await this.pinnedFetch(`${url}/${encodeURIComponent(deterministicId)}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
            body: JSON.stringify(body), signal: AbortSignal.timeout(10_000), redirect: 'error',
          });
        }
        const data = (await res.json().catch(() => ({}))) as Json;
        if (!res.ok) { error = `provider answered ${res.status}`; transient = res.status === 429 || res.status >= 500; }
        else externalId = typeof data.id === 'string' ? data.id : externalId ?? deterministicId;
        if (!error && !externalId) error = 'provider returned no event id';
      } catch {
        error = 'provider request failed';
        transient = true;
      }
      if (!error || !transient || attempts === 3) break;
      await new Promise((resolve) => setTimeout(resolve, 250 * 2 ** (attempts - 1)));
    }
    if (error) error = `${error} after ${attempts} attempt${attempts === 1 ? '' : 's'} (dead-lettered in the sync log)`;
    const marked = await this.doorCalendar(Prisma.sql`SELECT calendar_event_mark(${ev.event_id as string}::uuid,
      ${error ? 'failed' : 'sent'}::text, ${error ?? 'pushed'}::text, ${externalId}::text) AS r`, job);
    return { ...ev, ...marked };
  }

  /** Lists the provider events in the window and applies each through calendar_event_inbound. */
  async pullCalendar(raw: unknown): Promise<Json> {
    const b = parse(calendarPullBody, raw);
    return this.pullCalendarInternal(b.reason, b.time_min, b.time_max, false);
  }

  private async pullCalendarInternal(reason: string, timeMinRaw: string | undefined, timeMaxRaw: string | undefined, job: boolean): Promise<Json> {
    const { provider, calendarId, config, parts } = await this.calendarSetting(false, job);
    // Outbound-only never pulls provider changes in.
    if (config.direction === 'outbound') {
      throw new ProblemException(403, 'action_forbidden', { detail: 'Calendar sync direction is outbound only; pull is disabled in Settings.' });
    }
    const token = await this.calendarAccessToken(provider, config, parts);
    const timeMin = timeMinRaw ?? new Date().toISOString();
    const timeMax = timeMaxRaw ?? new Date(Date.now() + 30 * 24 * 3600_000).toISOString();
    let items: Json[] = [];
    if (provider === 'google') {
      const rawItems: Json[] = [];
      let pageToken: string | null = null;
      for (let page = 0; page < 100; page++) {
        const url = `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events?timeMin=${encodeURIComponent(timeMin)}&timeMax=${encodeURIComponent(timeMax)}&singleEvents=true&maxResults=250${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ''}`;
        const res = await this.pinnedFetch(url, {
          headers: { Authorization: `Bearer ${token}` },
          signal: AbortSignal.timeout(15_000), redirect: 'error',
        });
        if (!res.ok) throw new ProblemException(502, 'internal_error', { detail: 'The calendar provider could not be reached.' });
        const data = (await res.json().catch(() => ({}))) as Json;
        rawItems.push(...(((data.items as Json[]) ?? [])));
        pageToken = typeof data.nextPageToken === 'string' && data.nextPageToken ? data.nextPageToken : null;
        if (!pageToken) break;
        if (page === 99) throw new ProblemException(502, 'internal_error', { detail: 'The calendar pull exceeded 100 pages; narrow the window instead of silently truncating.' });
      }
      items = rawItems.map((e) => {
        const priv = (((e.extendedProperties as Json) ?? {}).private as Json) ?? {};
        const start = (e.start as Json) ?? {};
        const end = (e.end as Json) ?? {};
        return {
          provider, calendar_id: calendarId, external_event_id: e.id,
          title: String(calendarMappedField(e, config.field_map_title as string | undefined,
            typeof e.summary === 'string' ? e.summary : '')),
          start: (calendarMappedField(e, config.field_map_start as string | undefined,
            typeof start.dateTime === 'string' ? start.dateTime : typeof start.date === 'string' ? start.date : null) as string | null),
          end: (calendarMappedField(e, config.field_map_end as string | undefined,
            typeof end.dateTime === 'string' ? end.dateTime : typeof end.date === 'string' ? end.date : null) as string | null),
          event_type: 'update',
          entity_type: typeof priv.sham_entity_type === 'string' ? priv.sham_entity_type : null,
          local_id: typeof priv.sham_local_id === 'string' ? priv.sham_local_id : null,
          external_version: typeof e.etag === 'string' ? e.etag : null,
          payload: { id: e.id, etag: e.etag ?? null },
        };
      });
    } else {
      const rawItems: Json[] = [];
      let nextUrl: string | null = this.outlookCalendarUrl(config, calendarId, `/events?$filter=start/dateTime ge '${encodeURIComponent(timeMin)}' and end/dateTime le '${encodeURIComponent(timeMax)}'&$top=250`);
      for (let page = 0; page < 100 && nextUrl; page++) {
        const res = await this.pinnedFetch(nextUrl, {
          headers: { Authorization: `Bearer ${token}` },
          signal: AbortSignal.timeout(15_000), redirect: 'error',
        });
        if (!res.ok) throw new ProblemException(502, 'internal_error', { detail: 'The calendar provider could not be reached.' });
        const data = (await res.json().catch(() => ({}))) as Json;
        rawItems.push(...(((data.value as Json[]) ?? [])));
        const rawNext = data['@odata.nextLink'];
        nextUrl = calendarOutlookNextLink(rawNext);
        if (rawNext && !nextUrl) throw new ProblemException(502, 'internal_error', { detail: 'The calendar provider returned an untrusted pagination link.' });
        if (nextUrl && page === 99) throw new ProblemException(502, 'internal_error', { detail: 'The calendar pull exceeded 100 pages; narrow the window instead of silently truncating.' });
      }
      items = rawItems.map((e) => {
        const start = (e.start as Json) ?? {};
        const end = (e.end as Json) ?? {};
        return {
          provider, calendar_id: calendarId, external_event_id: e.id,
          title: String(calendarMappedField(e, config.field_map_title as string | undefined,
            typeof e.subject === 'string' ? e.subject : '')),
          start: (calendarMappedField(e, config.field_map_start as string | undefined,
            typeof start.dateTime === 'string' ? start.dateTime : null) as string | null),
          end: (calendarMappedField(e, config.field_map_end as string | undefined,
            typeof end.dateTime === 'string' ? end.dateTime : null) as string | null),
          event_type: 'update',
          entity_type: null, local_id: null,
          external_version: typeof e.changeKey === 'string' ? e.changeKey : null,
          payload: { id: e.id, changeKey: e.changeKey ?? null },
        };
      });
    }
    let applied = 0; let duplicates = 0; let conflicts = 0; let unlinked = 0;
    for (const item of items) {
      const r = await this.doorCalendar(Prisma.sql`SELECT calendar_event_inbound(${JSON.stringify(item)}::jsonb, ${reason}::text) AS r`, job);
      if (r.duplicate === true) duplicates++;
      else if (r.status === 'conflict') conflicts++;
      else if (typeof r.note === 'string' && r.note.startsWith('unlinked')) unlinked++;
      else applied++;
    }
    return { provider, calendar_id: calendarId, received: items.length, applied, duplicates, conflicts, unlinked };
  }

  /** Reads busy times from the provider (busy blocks only, never event details). */
  async calendarFreeBusy(timeMin: string | undefined, timeMax: string | undefined): Promise<Json> {
    const { provider, calendarId, config, parts } = await this.calendarSetting();
    const token = await this.calendarAccessToken(provider, config, parts);
    const min = timeMin ?? new Date().toISOString();
    const max = timeMax ?? new Date(Date.now() + 7 * 24 * 3600_000).toISOString();
    if (provider === 'google') {
      const res = await this.pinnedFetch('https://www.googleapis.com/calendar/v3/freeBusy', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ timeMin: min, timeMax: max, items: [{ id: calendarId }] }),
        signal: AbortSignal.timeout(10_000), redirect: 'error',
      });
      if (!res.ok) throw new ProblemException(502, 'internal_error', { detail: 'The calendar provider could not be reached.' });
      const data = (await res.json().catch(() => ({}))) as Json;
      const cals = (data.calendars as Json) ?? {};
      const cal = (cals[calendarId] as Json) ?? {};
      return { provider, calendar_id: calendarId, busy: (cal.busy as unknown[]) ?? [] };
    }
    const res = await this.pinnedFetch(`https://graph.microsoft.com/v1.0/users/${encodeURIComponent(String(config.outlook_user_id))}/calendar/getSchedule`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        schedules: [String(config.outlook_user_id)],
        startTime: { dateTime: min, timeZone: 'UTC' }, endTime: { dateTime: max, timeZone: 'UTC' },
        availabilityViewInterval: 60,
      }),
      signal: AbortSignal.timeout(10_000), redirect: 'error',
    });
    if (!res.ok) throw new ProblemException(502, 'internal_error', { detail: 'The calendar provider could not be reached.' });
    const data = (await res.json().catch(() => ({}))) as Json;
    const first = ((data.value as Json[]) ?? [])[0] ?? {};
    return { provider, calendar_id: calendarId, busy: (first.scheduleItems as unknown[]) ?? [] };
  }

  /**
   * Connection test (activation criterion): proves the stored credential against the
   * provider itself - a fresh access token (no cache) is acquired from the sealed part and
   * the configured calendar is read back through pinnedFetch. It runs before activation
   * (configured but still off: no 403) and after it; push/pull/links/freebusy keep refusing
   * while off. Every attempt is recorded as a calendar_events connection_test row (audited,
   * visible in the sync log); the secret and token are never returned.
   */
  async calendarTestConnection(raw: unknown): Promise<Json> {
    const b = parse(calendarTestBody, raw);
    await this.listCalendarLinks();
    const stored = await this.setting('calendar');
    // Draft test: the unsaved config/secret parts from the settings card merge over the
    // stored ones and are what is actually tested; with no draft the stored connection
    // is tested. Nothing draft is persisted except the fingerprint-bound proof.
    const config: Json = { ...withoutExtActivationProof(stored.config), ...((b.config ?? {}) as Json) };
    let parts: Json = this.calendarSecretParts(stored.secret);
    if (b.secret) {
      const merged = await this.calendarMergedSecret(b.secret);
      parts = this.calendarSecretParts(merged);
    }
    const provider = typeof config.calendar_provider === 'string' ? config.calendar_provider : '';
    const calendarId = typeof config.calendar_id === 'string' ? config.calendar_id : '';
    const missing: { path: string; code: string; message: string }[] = [];
    if (provider !== 'google' && provider !== 'outlook') {
      missing.push({ path: '/config/calendar_provider', code: 'invalid', message: 'calendar_provider is required to test Calendar sync.' });
    }
    if (!calendarId) {
      missing.push({ path: '/config/calendar_id', code: 'invalid', message: 'calendar_id is required to test Calendar sync.' });
    }
    if (provider === 'outlook') {
      for (const f of ['client_id', 'tenant_id', 'outlook_user_id']) {
        if (typeof config[f] !== 'string' || !config[f]) {
          missing.push({ path: `/config/${f}`, code: 'invalid', message: `${f} is required to test Outlook calendar sync (app-only).` });
        }
      }
    }
    const part = provider === 'outlook' ? 'outlook_client_secret' : 'google_service_account_key';
    if ((provider === 'google' || provider === 'outlook') && !parts[part]) {
      missing.push({ path: `/secret/${part}`, code: 'invalid', message: `${part} is required; enter it in its own field, then test the connection.` });
    }
    if (config.per_user_enabled === true) {
      for (const [idField, secretPart] of [['google_client_id', 'google_oauth_client_secret'],
        ['outlook_client_id', 'outlook_oauth_client_secret']] as const) {
        if (config[idField] && !parts[secretPart]) {
          missing.push({ path: `/secret/${secretPart}`, code: 'invalid', message: `${secretPart} is required with ${idField} for per-person calendar connections.` });
        }
        if (!config[idField] && parts[secretPart]) {
          missing.push({ path: `/config/${idField}`, code: 'invalid', message: `${idField} is required with ${secretPart} for per-person calendar connections.` });
        }
      }
    }
    if (missing.length) throw problems.validation(missing);
    const enabled = stored.enabled;
    let summary: string | null = null;
    let error: string | null = null;
    try {
      const token = await this.calendarAccessToken(provider, config, parts, true);
      const url = provider === 'google'
        ? `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendarId)}`
        : this.outlookCalendarUrl(config, calendarId);
      const res = await this.pinnedFetch(url, { headers: { Authorization: `Bearer ${token}` } });
      if (!res.ok) error = `provider answered ${res.status}`;
      else {
        const data = (await res.json().catch(() => ({}))) as Json;
        summary = typeof data.summary === 'string' ? data.summary : typeof data.name === 'string' ? data.name : null;
      }
    } catch {
      error = 'provider request failed';
    }
    await this.door(Prisma.sql`SELECT calendar_test_record(${provider}::text, ${calendarId}::text,
      ${error === null}::boolean, ${error ?? 'connection test ok'}::text, ${enabled}::boolean, ${b.reason}::text) AS r`);
    // Activation proof: success stores it for exactly the tested (draft or stored)
    // fingerprint against the stored row, preserving its enabled/config/secret; a
    // failure revokes a proof for that same fingerprint only.
    const fingerprint = calendarFingerprint(config, String(parts[part] ?? ''), calendarOauthParts(parts));
    const exp = Date.now() + EXT_ACTIVATION_PROOF_TTL_MS;
    const fresh = await this.setting('calendar');
    const freshConfig: Json = { ...withoutExtActivationProof(fresh.config) };
    if (error === null) {
      freshConfig[EXT_ACTIVATION_PROOF_KEY] = extActivationProof(this.encKey(), 'calendar', fingerprint, exp);
    } else if (!extActivationProofValid(this.encKey(), fresh.config[EXT_ACTIVATION_PROOF_KEY], 'calendar', fingerprint)) {
      freshConfig[EXT_ACTIVATION_PROOF_KEY] = fresh.config[EXT_ACTIVATION_PROOF_KEY];
      if (freshConfig[EXT_ACTIVATION_PROOF_KEY] === undefined) delete freshConfig[EXT_ACTIVATION_PROOF_KEY];
    }
    await this.door(Prisma.sql`SELECT ext_setting_save('calendar'::text, ${fresh.enabled}::boolean,
      ${JSON.stringify(freshConfig)}::jsonb, ${null}::text, ${false}::boolean, ${b.reason}::text) AS r`);
    if (error) throw new ProblemException(502, 'service_unavailable', { detail: `The calendar provider could not be reached (${error}).` });
    return {
      ok: true, enabled, provider, calendar_id: calendarId, summary, draft: Boolean(b.config || b.secret),
      activation_proof_expires_at: new Date(exp).toISOString(),
      checks: [{ name: 'calendar_read', ok: true, detail: 'ok' }],
    };
  }

  /** Full delete of the one calendar system: config, sealed secret, links, log,
   *  per-person connections/tokens, OAuth states and outbox rows, audited. */
  async deleteCalendar(reason: string): Promise<Json> {
    const r = await this.door(Prisma.sql`SELECT calendar_delete_all(${reason}::text) AS r`);
    this.calTokenCache.clear();
    return r;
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
