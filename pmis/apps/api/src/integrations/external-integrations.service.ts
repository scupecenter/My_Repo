import { Inject, Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { RateLimiter } from '../auth/rate-limiter';
import { decryptSecret, encryptSecret, parseEncKey } from '../common/totp';
import { runDbDoor } from '../platform/db-door';
import { mapDbError } from '../common/db-errors';
import { ProblemException, problems } from '../common/problem';
import { parse } from '../common/zod';
import { APP_CONFIG, AppConfig } from '../config/config';
import { DbService } from '../db/db.service';
import { applyContext, jobContext } from '../common/context';
import { checkWebhookUrl, requestPinnedHttpsBody, resolveWebhookUrl } from './outbound.service';
import { gated } from '../jobs/job-gate';

type Json = Record<string, unknown>;
const EXT_KINDS = ['scim', 'esign', 'erp', 'jira', 'release', 'teams', 'zoom'] as const;
export type ExtKind = (typeof EXT_KINDS)[number];

const reason = z.string().trim().min(3).max(1000);
const httpsUrl = z.string().trim().max(500).refine((v) => /^https:\/\/[^/\s]+/.test(v), 'An https URL.');
const configSchema = z.object({
  base_url: httpsUrl.optional(),
  provider: z.enum(['docusign', 'dropbox_sign', 'generic']).optional(),
  project_key: z.string().trim().regex(/^[A-Z][A-Z0-9_]{1,19}$/).optional(),
  system_name: z.string().trim().min(1).max(120).optional(),
  company_code: z.string().trim().min(1).max(60).optional(),
  issuer: z.string().trim().min(1).max(200).optional(),
  direction: z.enum(['two_way', 'inbound', 'outbound']).optional(),
  conflict_policy: z.enum(['manual', 'external_wins', 'local_wins']).optional(),
  sync_interval_minutes: z.number().int().min(5).max(1440).optional(),
  push_path: z.string().trim().regex(/^\/[A-Za-z0-9/_-]{0,200}$/).optional(),
  channel: z.string().trim().min(1).max(200).optional(),
  team_name: z.string().trim().min(1).max(200).optional(),
  notify_on: z.array(z.enum(['task_created', 'task_completed', 'task_overdue', 'record_submitted', 'record_approved', 'sla_breach', 'release_published'])).max(20).optional(),
  message_format: z.enum(['card', 'text']).optional(),
  auth_mode: z.enum(['server_to_server', 'oauth']).optional(),
  account_id: z.string().trim().min(1).max(200).optional(),
  client_id: z.string().trim().min(1).max(200).optional(),
  host_email: z.string().trim().max(320).optional(),
  api_base_url: httpsUrl.optional(),
  oauth_base_url: httpsUrl.optional(),
  timezone: z.string().trim().min(1).max(100).optional(),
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
  secret: z.string().min(16).max(2000).optional(),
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
const NOTIFY_EVENTS = ['task_created', 'task_completed', 'task_overdue', 'record_submitted', 'record_approved', 'sla_breach', 'release_published'] as const;
const notifyBody = z.object({
  event_type: z.enum(NOTIFY_EVENTS),
  entity_type: z.enum(['task', 'record', 'site', 'contractor', 'invoice', 'document']).optional(),
  local_id: z.string().trim().min(1).max(200).optional(),
  title: z.string().trim().min(1).max(300),
  text: z.string().trim().max(2000).default(''),
  reason,
}).strict();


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
 * FT-27/FT-39/FT-34/FT-42/FT-43 (migration 4296): SCIM provisioning, e-signature through a configured
 * provider, two-way ERP and tracker sync, and release management. External integrations are OFF by default:
 * a System Admin enables each one in Settings with its config and secret (stored encrypted, never returned).
 * SCIM and the webhooks authenticate with that secret; outbound calls only go to the admin-configured https
 * Team chat (migration 9619): channel messages (MessageCard) and inbound channel events. The
 * stored secret is a JSON envelope {"webhook_url", "security_token?"}; the webhook URL is the
 * credential, so it never sits in config.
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

  private readonly log = new Logger('external-integrations');
  private zoomTimer: NodeJS.Timeout | undefined;
  private zoomBusy: Promise<unknown> | null = null;

  constructor(
    private readonly db: DbService,
    private readonly limiter: RateLimiter,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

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
  }

  async onModuleDestroy(): Promise<void> {
    if (this.zoomTimer) clearInterval(this.zoomTimer);
    this.zoomTimer = undefined;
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

  private encKey(): Buffer {
    const k = parseEncKey(this.config.totpEncKey);
    if (!k) throw new ProblemException(500, 'internal_error', { detail: 'The integration secret key is not configured.' });
    return k;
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
        secret = decryptSecret(this.encKey(), `ext:${kind}`, r.secret_enc).toString('utf8');
      } catch {
        throw new ProblemException(500, 'internal_error', { detail: 'The stored integration secret cannot be read.' });
      }
    }
    return { enabled: r.enabled === true, config: (r.config as Json) ?? {}, secret };
  }

  // ---- Settings (System Admin) ----
  async listSettings(): Promise<Json> {
    return this.door(Prisma.sql`SELECT ext_settings_json() AS r`);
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
    if (b.enabled && kind === 'zoom' && !b.config.client_id) {
      throw problems.validation([{ path: '/config/client_id', code: 'invalid', message: 'A Zoom client_id is required to enable this integration.' }]);
    }
    if (b.enabled && kind === 'zoom' && (b.config.auth_mode ?? 'server_to_server') === 'server_to_server' && !b.config.account_id) {
      throw problems.validation([{ path: '/config/account_id', code: 'invalid', message: 'A Zoom account_id is required for server-to-server OAuth.' }]);
    }
    if (b.enabled && kind === 'teams' && !b.config.channel) {
      throw problems.validation([{ path: '/config/channel', code: 'invalid', message: 'A channel is required to enable this integration.' }]);
    }
    const enc = b.secret ? encryptSecret(this.encKey(), `ext:${kind}`, Buffer.from(b.secret, 'utf8')) : null;
    return this.door(Prisma.sql`SELECT ext_setting_save(${kind}::text, ${b.enabled}::boolean,
      ${JSON.stringify(b.config)}::jsonb, ${enc}::text, ${b.clear_secret}::boolean, ${b.reason}::text) AS r`);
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
    const bad = await checkWebhookUrl(url);
    let externalId: string | null = null;
    let error: string | null = bad ? `provider URL refused: ${bad}` : null;
    if (!error) {
      try {
        const res = await this.pinnedFetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${s.secret}` },
          body: JSON.stringify({
            subject: env.subject, document_ref: env.document_ref, signers: env.signers,
            record_register: env.record_register, record_id: env.record_id,
          }),
          signal: AbortSignal.timeout(10_000),
          redirect: 'error',
        });
        const body = (await res.json().catch(() => ({}))) as Json;
        if (!res.ok) error = `provider answered ${res.status}`;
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
      const bad = await checkWebhookUrl(url);
      if (bad) error = `provider URL refused: ${bad}`;
      else {
        try {
          const res = await this.pinnedFetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${s.secret}` },
            body: JSON.stringify({
              system, entity_type: ev.entity_type, local_id: ev.local_id,
              external_id: ev.external_id, external_key: ev.external_key, payload: b.payload,
              ...(system === 'jira' ? { project_key: s.config.project_key } : { company_code: s.config.company_code }),
            }),
            signal: AbortSignal.timeout(10_000),
            redirect: 'error',
          });
          if (!res.ok) error = `provider answered ${res.status}`;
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
    if (!/^https:\/\/[^/\s]+/.test(webhookUrl)) {
      throw problems.validation([{ path: '/config/webhook_url', code: 'invalid', message: 'A Teams incoming-webhook URL is required.' }]);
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
    const bad = await checkWebhookUrl(webhookUrl);
    let error: string | null = bad ? `provider URL refused: ${bad}` : null;
    if (!error) {
      try {
        const res = await this.pinnedFetch(webhookUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(this.teamsCard(s.config, b)),
          signal: AbortSignal.timeout(10_000),
          redirect: 'error',
        });
        if (!res.ok) error = `provider answered ${res.status}`;
      } catch {
        error = 'provider request failed';
      }
    }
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

  // ---- Zoom (migration 12403) ----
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

  // ---- Release management (FT-43) ----
  async listReleases(): Promise<Json> {
    return this.door(Prisma.sql`SELECT releases_json() AS r`);
  }

  async releaseHub(): Promise<Json> {
    return this.door(Prisma.sql`SELECT release_hub_json() AS r`);
  }

  async createRelease(raw: unknown): Promise<Json> {
    const b = parse(releaseBody, raw);
    return this.door(Prisma.sql`SELECT release_save(${JSON.stringify(b)}::jsonb, ${b.reason}::text) AS r`);
  }

  async updateRelease(id: string, raw: unknown): Promise<Json> {
    parse(z.string().uuid(), id);
    const b = parse(releaseBody, raw);
    return this.door(Prisma.sql`SELECT release_save(${JSON.stringify({ ...b, id })}::jsonb, ${b.reason}::text) AS r`);
  }

  async saveReleaseItem(id: string, raw: unknown): Promise<Json> {
    parse(z.string().uuid(), id);
    const b = parse(releaseItemBody, raw);
    const payload = { ...b, release_id: id };
    return this.door(Prisma.sql`SELECT release_item_save(${JSON.stringify(payload)}::jsonb, ${b.reason}::text) AS r`);
  }
}
