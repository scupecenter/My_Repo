import { Inject, Injectable, Logger } from '@nestjs/common';
import { createHash, createHmac, createSign, randomUUID, timingSafeEqual } from 'node:crypto';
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

type Json = Record<string, unknown>;
const EXT_KINDS = ['scim', 'esign', 'erp', 'jira', 'release', 'teams', 'slack', 'calendar', 'schedule'] as const;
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
  schedule_provider: z.enum(['ms_project', 'p6']).optional(),
  file_format: z.enum(['mpp', 'xml', 'xer']).optional(),
  calendar_provider: z.enum(['google', 'outlook']).optional(),
  calendar_id: z.string().trim().min(1).max(500).optional(),
  client_id: z.string().trim().min(1).max(500).optional(),
  tenant_id: z.string().trim().min(1).max(200).optional(),
  timezone: z.string().trim().min(1).max(80).optional(),
  workspace_name: z.string().trim().min(1).max(200).optional(),
  channel: z.string().trim().min(1).max(200).optional(),
  team_name: z.string().trim().min(1).max(200).optional(),
  notify_on: z.array(z.enum(['task_created', 'task_completed', 'task_overdue', 'record_submitted', 'record_approved', 'sla_breach', 'release_published'])).max(20).optional(),
  message_format: z.enum(['card', 'text']).optional(),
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


const scheduleLinkBody = z.object({
  entity_type: z.enum(['task', 'site']),
  local_id: z.string().trim().min(1).max(200),
  external_id: z.string().trim().min(1).max(512),
  wbs: z.string().trim().max(100).optional(),
  external_key: z.string().trim().max(200).optional(),
  direction: z.enum(['two_way', 'inbound', 'outbound']).default('two_way'),
  local_version: z.string().max(200).optional(),
  external_version: z.string().max(200).optional(),
  predecessors: z.array(z.string().trim().min(1).max(512)).max(200).default([]),
  planned_start: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  planned_finish: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  payload: z.record(z.string(), z.unknown()).default({}),
  reason,
}).strict();
const scheduleImportBody = z.object({
  template: z.literal('schedule-import'),
  version: z.literal(1),
  provider: z.enum(['ms_project', 'p6']),
  project_key: z.string().trim().regex(/^[A-Z][A-Z0-9_]{1,19}$/),
  mode: z.enum(['preview', 'apply']).default('apply'),
  // One explicit confirmation for the writing door: apply without it writes nothing.
  confirm: z.boolean().default(false),
  tasks: z.array(z.object({
    external_id: z.string().trim().min(1).max(512),
    wbs: z.string().trim().max(100).optional(),
    name: z.string().trim().max(300).optional(),
    planned_start: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    planned_finish: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    predecessors: z.array(z.string().trim().min(1).max(512)).max(200).default([]),
    entity_type: z.enum(['task', 'site']).optional(),
    local_id: z.string().trim().min(1).max(200).optional(),
  }).strict()).max(5000),
  file_ref: z.string().trim().max(1000).optional(),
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
const calendarPullBody = z.object({
  time_min: z.string().trim().max(100).optional(),
  time_max: z.string().trim().max(100).optional(),
  reason,
}).strict();



const PUBLIC_LIMIT = 120;

/**
 * FT-27/FT-39/FT-34/FT-42/FT-43 (migration 4296): SCIM provisioning, e-signature through a configured
 * provider, two-way ERP and tracker sync, and release management. External integrations are OFF by default:
 * a System Admin enables each one in Settings with its config and secret (stored encrypted, never returned).
 * SCIM and the webhooks authenticate with that secret; outbound calls only go to the admin-configured https
 * Team chat (migration 9619): channel messages (MessageCard) and inbound channel events. The
 * stored secret is a JSON envelope {"webhook_url", "security_token?", "bot_token?", "signing_secret?"}; the webhook URL is the
 * credential, so it never sits in config.
 * Channel chat (migration 9615): channel messages (Block Kit) and inbound channel events, via
 * the incoming webhook or the bot API. The stored secret is a JSON envelope {"webhook_url",
 * "bot_token?", "signing_secret?"}; the webhook URL is the credential, so it never sits in config.
 * Calendar sync (migration 9621): task dates to and from an external calendar, plus busy times.
 * The stored secret is the OAuth client secret or a service-account JSON key; access tokens are
 * acquired by the service, never hardcoded.
 * Project schedule sync (migration 9622): import/export of project schedules, WBS, tasks and
 * dependencies. The stored secret is the provider API token, used only for API calls.
 * base URL after the same public-address check the outbound webhooks use.
 */
@Injectable()
export class ExternalIntegrationsService {
  constructor(
    private readonly db: DbService,
    private readonly limiter: RateLimiter,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  private readonly log = new Logger('external-integrations');

  /**
   * One outbound provider call through the proven egress door: resolve once, validate every
   * address, connect only to the pinned addresses, never follow redirects, cap the reply.
   * No bare fetch: a configured URL can never steer the socket to a private address through a
   * second DNS answer. A reply that is not a JSON object (when JSON is expected) is logged
   * structured and reported as parseError so callers fail closed instead of reading it as {}.
   */
  private async providerRequest(
    url: string,
    init: { method?: string; headers: Record<string, string>; body?: string; timeoutMs: number; expectJson?: boolean },
  ): Promise<{ status: number; ok: boolean; data: Json; parseError: boolean }> {
    const resolved = await resolveWebhookUrl(url);
    if ('error' in resolved) throw new Error(`provider URL refused: ${resolved.error}`);
    const reply = await requestPinnedHttpsBody(resolved.target, {
      method: init.method ?? 'GET', headers: init.headers, body: init.body,
      timeoutMs: init.timeoutMs, maxResponseBytes: 8 * 1024 * 1024,
    });
    let data: Json = {};
    let parseError = false;
    if (init.expectJson) {
      const text = reply.body.toString('utf8').trim();
      try {
        const parsed: unknown = text ? JSON.parse(text) : null;
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('reply is not a JSON object');
        data = parsed as Json;
      } catch (e) {
        parseError = true;
        this.log.warn(JSON.stringify({
          event: 'provider_invalid_json', host: resolved.target.host, status: reply.status,
          error: e instanceof Error ? e.message : 'invalid JSON',
        }));
      }
    }
    return { status: reply.status, ok: reply.status >= 200 && reply.status < 300, data, parseError };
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
    if (b.enabled && kind === 'schedule' && b.config.file_format
      && ((b.config.schedule_provider === 'p6' && b.config.file_format === 'mpp')
        || (b.config.schedule_provider === 'ms_project' && b.config.file_format === 'xer'))) {
      throw problems.validation([{ path: '/config/file_format', code: 'invalid', message: 'The file format does not belong to the chosen schedule provider (MS Project: mpp/xml, P6: xer/xml).' }]);
    }
    if (b.enabled && kind === 'schedule' && (!b.config.schedule_provider || !b.config.project_key)) {
      throw problems.validation([{ path: '/config/project_key', code: 'invalid', message: 'A schedule provider and project key are required to enable this integration.' }]);
    }
    if (b.enabled && kind === 'calendar' && (!b.config.calendar_provider || !b.config.calendar_id)) {
      throw problems.validation([{ path: '/config/calendar_id', code: 'invalid', message: 'A calendar provider and calendar id are required to enable this integration.' }]);
    }
    if (b.enabled && kind === 'slack' && !b.config.channel) {
      throw problems.validation([{ path: '/config/channel', code: 'invalid', message: 'A channel is required to enable this integration.' }]);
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
        const res = await this.providerRequest(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${s.secret}` },
          body: JSON.stringify({
            subject: env.subject, document_ref: env.document_ref, signers: env.signers,
            record_register: env.record_register, record_id: env.record_id,
          }),
          timeoutMs: 10_000, expectJson: true,
        });
        const body = res.data;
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
          const res = await this.providerRequest(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${s.secret}` },
            body: JSON.stringify({
              system, entity_type: ev.entity_type, local_id: ev.local_id,
              external_id: ev.external_id, external_key: ev.external_key, payload: b.payload,
              ...(system === 'jira' ? { project_key: s.config.project_key } : { company_code: s.config.company_code }),
            }),
            timeoutMs: 10_000,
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
        const res = await this.providerRequest(webhookUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(this.teamsCard(s.config, b)),
          timeoutMs: 10_000,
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


  // ---- Channel chat (migration 9615) ----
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

  /** Posts one notification to the configured channel (bot API when a bot token is set, else the incoming webhook). A provider failure keeps the message queued with the error. */
  async slackNotify(raw: unknown): Promise<Json> {
    const b = parse(notifyBody, raw);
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
          const res = await this.providerRequest(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${botToken}` },
            body: JSON.stringify({ channel: s.config.channel, ...(this.slackBlocks(s.config, b) as Json) }),
            timeoutMs: 10_000, expectJson: true,
          });
          const data = res.data;
          if (!res.ok || data.ok !== true) error = `provider answered ${res.status}`;
          else externalId = typeof data.ts === 'string' ? data.ts : null;
        } catch {
          error = 'provider request failed';
        }
      }
    } else {
      const bad = await checkWebhookUrl(webhookUrl);
      if (bad) error = `provider URL refused: ${bad}`;
      else {
        try {
          const res = await this.providerRequest(webhookUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(this.slackBlocks(s.config, b)),
            timeoutMs: 10_000,
          });
          if (!res.ok) error = `provider answered ${res.status}`;
        } catch {
          error = 'provider request failed';
        }
      }
    }
    return this.door(Prisma.sql`SELECT slack_message_mark(${created.id as string}::uuid,
      ${error ? 'failed' : 'sent'}::text, ${error ?? 'posted'}::text, ${externalId}::text) AS r`);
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

  // ---- Calendar sync (migration 9621) ----
  private calTokenCache = new Map<string, { token: string; exp: number }>();

  /**
   * Access token for the configured provider, acquired from the stored secret (never hardcoded):
   * Google takes a service-account JSON key (RS256 JWT exchange); Outlook takes the client-credentials
   * flow (client_id + tenant_id in config, client_secret in the secret); a plain pasted Bearer token is
   * used as-is. Tokens are cached in memory until a minute before expiry.
   */
  private async calendarAccessToken(provider: string, config: Json, secret: string): Promise<string> {
    const cacheKey = `${provider}:${(config.calendar_id as string) ?? ''}`;
    const cached = this.calTokenCache.get(cacheKey);
    if (cached && cached.exp > Date.now() / 1000 + 60) return cached.token;
    let token: string | null = null;
    let exp = 0;
    if (provider === 'google') {
      try {
        const key = JSON.parse(secret) as Json;
        if (typeof key.client_email === 'string' && typeof key.private_key === 'string') {
          const now = Math.floor(Date.now() / 1000);
          const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
          const claims = Buffer.from(JSON.stringify({
            iss: key.client_email, scope: 'https://www.googleapis.com/auth/calendar',
            aud: 'https://oauth2.googleapis.com/token', exp: now + 3600, iat: now,
          })).toString('base64url');
          const unsigned = `${header}.${claims}`;
          const sig = createSign('RSA-SHA256').update(unsigned).sign(key.private_key as string, 'base64url');
          const res = await this.providerRequest('https://oauth2.googleapis.com/token', {
            method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: `grant_type=${encodeURIComponent('urn:ietf:params:oauth:grant-type:jwt-bearer')}&assertion=${encodeURIComponent(`${unsigned}.${sig}`)}`,
            timeoutMs: 10_000, expectJson: true,
          });
          const data = res.data;
          if (!res.ok || typeof data.access_token !== 'string') throw new Error('token exchange failed');
          token = data.access_token; exp = now + (typeof data.expires_in === 'number' ? data.expires_in : 3600);
        }
      } catch {
        token = null;
      }
    } else if (provider === 'outlook') {
      const clientId = config.client_id as string | undefined;
      const tenant = config.tenant_id as string | undefined;
      if (clientId && tenant) {
        try {
          const res = await this.providerRequest(`https://login.microsoftonline.com/${encodeURIComponent(tenant)}/oauth2/v2.0/token`, {
            method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: `client_id=${encodeURIComponent(clientId)}&client_secret=${encodeURIComponent(secret)}&scope=${encodeURIComponent('https://graph.microsoft.com/.default')}&grant_type=client_credentials`,
            timeoutMs: 10_000, expectJson: true,
          });
          const data = res.data;
          if (!res.ok || typeof data.access_token !== 'string') throw new Error('token exchange failed');
          token = data.access_token; exp = Math.floor(Date.now() / 1000) + (typeof data.expires_in === 'number' ? data.expires_in : 3600);
        } catch {
          token = null;
        }
      }
    }
    if (!token && /^[A-Za-z0-9._-]{16,}$/.test(secret.trim())) {
      // Fallback: the secret is a pasted Bearer access token, used as-is.
      token = secret.trim(); exp = Math.floor(Date.now() / 1000) + 600;
    }
    if (!token) throw new ProblemException(502, 'internal_error', { detail: 'The calendar provider could not be reached with the stored credentials.' });
    this.calTokenCache.set(cacheKey, { token, exp });
    return token;
  }

  private async calendarSetting(): Promise<{ provider: string; calendarId: string; config: Json; secret: string }> {
    const s = await this.setting('calendar');
    if (!s.enabled || !s.secret) {
      throw new ProblemException(403, 'action_forbidden', { detail: 'Calendar sync is off. A System Admin enables it in Settings first.' });
    }
    const provider = typeof s.config.calendar_provider === 'string' ? s.config.calendar_provider : '';
    const calendarId = typeof s.config.calendar_id === 'string' ? s.config.calendar_id : '';
    if (provider !== 'google' && provider !== 'outlook') {
      throw problems.validation([{ path: '/config/calendar_provider', code: 'invalid', message: 'A calendar provider is required.' }]);
    }
    if (!calendarId) {
      throw problems.validation([{ path: '/config/calendar_id', code: 'invalid', message: 'A calendar id is required.' }]);
    }
    return { provider, calendarId, config: s.config, secret: s.secret };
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
    parse(z.string().uuid(), linkId);
    const b = parse(pushBody, raw);
    const { provider, calendarId, config, secret } = await this.calendarSetting();
    const ev = await this.door(Prisma.sql`SELECT calendar_event_outbound(${linkId}::uuid, ${randomUUID()}::text, ${b.reason}::text) AS r`);
    const token = await this.calendarAccessToken(provider, config, secret);
    const tz = typeof config.timezone === 'string' ? config.timezone : undefined;
    const start = typeof ev.start === 'string' ? ev.start : null;
    const end = typeof ev.end === 'string' ? ev.end : null;
    let error: string | null = null;
    let externalId: string | null = typeof ev.external_event_id === 'string' ? ev.external_event_id : null;
    const googleTime = (v: string | null) => (v ? (/T00:00:00/.test(v) ? { date: v.slice(0, 10) } : { dateTime: v, timeZone: tz }) : undefined);
    const body = provider === 'google'
      ? { summary: ev.title, start: googleTime(start), end: googleTime(end),
          extendedProperties: { private: { sham_entity_type: ev.entity_type, sham_local_id: ev.local_id } } }
      : { subject: ev.title,
          start: start ? { dateTime: start, timeZone: tz ?? 'UTC' } : undefined,
          end: end ? { dateTime: end, timeZone: tz ?? 'UTC' } : undefined };
    const url = provider === 'google'
      ? `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events${externalId ? `/${encodeURIComponent(externalId)}` : ''}`
      : `https://graph.microsoft.com/v1.0/me/calendars/${encodeURIComponent(calendarId)}/events${externalId ? `/${encodeURIComponent(externalId)}` : ''}`;
    try {
      const res = await this.providerRequest(url, {
        method: externalId ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify(body), timeoutMs: 10_000, expectJson: true,
      });
      const data = res.data;
      if (!res.ok) error = `provider answered ${res.status}`;
      else externalId = typeof data.id === 'string' ? data.id : externalId;
      if (!error && !externalId) error = 'provider returned no event id';
    } catch {
      error = 'provider request failed';
    }
    const marked = await this.door(Prisma.sql`SELECT calendar_event_mark(${ev.event_id as string}::uuid,
      ${error ? 'failed' : 'sent'}::text, ${error ?? 'pushed'}::text, ${externalId}::text) AS r`);
    return { ...ev, ...marked };
  }

  /** Lists the provider events in the window and applies each through calendar_event_inbound. */
  async pullCalendar(raw: unknown): Promise<Json> {
    const b = parse(calendarPullBody, raw);
    const { provider, calendarId, config, secret } = await this.calendarSetting();
    const token = await this.calendarAccessToken(provider, config, secret);
    const timeMin = b.time_min ?? new Date().toISOString();
    const timeMax = b.time_max ?? new Date(Date.now() + 30 * 24 * 3600_000).toISOString();
    let items: Json[];
    if (provider === 'google') {
      const url = `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events?timeMin=${encodeURIComponent(timeMin)}&timeMax=${encodeURIComponent(timeMax)}&singleEvents=true&maxResults=250`;
      const res = await this.providerRequest(url, {
        headers: { Authorization: `Bearer ${token}` },
        timeoutMs: 15_000, expectJson: true,
      });
      if (!res.ok || res.parseError) throw new ProblemException(502, 'internal_error', { detail: 'The calendar provider could not be reached.' });
      const data = res.data;
      items = ((data.items as Json[]) ?? []).map((e) => {
        const priv = (((e.extendedProperties as Json) ?? {}).private as Json) ?? {};
        const start = (e.start as Json) ?? {};
        const end = (e.end as Json) ?? {};
        return {
          provider, calendar_id: calendarId, external_event_id: e.id,
          title: typeof e.summary === 'string' ? e.summary : '',
          start: typeof start.dateTime === 'string' ? start.dateTime : typeof start.date === 'string' ? start.date : null,
          end: typeof end.dateTime === 'string' ? end.dateTime : typeof end.date === 'string' ? end.date : null,
          event_type: 'update',
          entity_type: typeof priv.sham_entity_type === 'string' ? priv.sham_entity_type : null,
          local_id: typeof priv.sham_local_id === 'string' ? priv.sham_local_id : null,
          external_version: typeof e.etag === 'string' ? e.etag : null,
          payload: e,
        };
      });
    } else {
      const url = `https://graph.microsoft.com/v1.0/me/calendars/${encodeURIComponent(calendarId)}/events?$filter=start/dateTime ge '${encodeURIComponent(timeMin)}' and end/dateTime le '${encodeURIComponent(timeMax)}'&$top=250`;
      const res = await this.providerRequest(url, {
        headers: { Authorization: `Bearer ${token}` },
        timeoutMs: 15_000, expectJson: true,
      });
      if (!res.ok || res.parseError) throw new ProblemException(502, 'internal_error', { detail: 'The calendar provider could not be reached.' });
      const data = res.data;
      items = ((data.value as Json[]) ?? []).map((e) => {
        const start = (e.start as Json) ?? {};
        const end = (e.end as Json) ?? {};
        return {
          provider, calendar_id: calendarId, external_event_id: e.id,
          title: typeof e.subject === 'string' ? e.subject : '',
          start: typeof start.dateTime === 'string' ? start.dateTime : null,
          end: typeof end.dateTime === 'string' ? end.dateTime : null,
          event_type: 'update',
          entity_type: null, local_id: null,
          external_version: typeof e.changeKey === 'string' ? e.changeKey : null,
          payload: e,
        };
      });
    }
    let applied = 0; let duplicates = 0; let conflicts = 0; let unlinked = 0;
    for (const item of items) {
      const r = await this.door(Prisma.sql`SELECT calendar_event_inbound(${JSON.stringify(item)}::jsonb, ${b.reason}::text) AS r`);
      if (r.duplicate === true) duplicates++;
      else if (r.status === 'conflict') conflicts++;
      else if (typeof r.note === 'string' && r.note.startsWith('unlinked')) unlinked++;
      else applied++;
    }
    return { provider, calendar_id: calendarId, received: items.length, applied, duplicates, conflicts, unlinked };
  }

  /** Reads busy times from the provider (busy blocks only, never event details). */
  async calendarFreeBusy(timeMin: string | undefined, timeMax: string | undefined): Promise<Json> {
    const { provider, calendarId, config, secret } = await this.calendarSetting();
    const token = await this.calendarAccessToken(provider, config, secret);
    const min = timeMin ?? new Date().toISOString();
    const max = timeMax ?? new Date(Date.now() + 7 * 24 * 3600_000).toISOString();
    if (provider === 'google') {
      const res = await this.providerRequest('https://www.googleapis.com/calendar/v3/freeBusy', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ timeMin: min, timeMax: max, items: [{ id: calendarId }] }),
        timeoutMs: 10_000, expectJson: true,
      });
      if (!res.ok || res.parseError) throw new ProblemException(502, 'internal_error', { detail: 'The calendar provider could not be reached.' });
      const data = res.data;
      const cals = (data.calendars as Json) ?? {};
      const cal = (cals[calendarId] as Json) ?? {};
      return { provider, calendar_id: calendarId, busy: (cal.busy as unknown[]) ?? [] };
    }
    const res = await this.providerRequest('https://graph.microsoft.com/v1.0/me/calendar/getSchedule', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        schedules: [calendarId],
        startTime: { dateTime: min, timeZone: 'UTC' }, endTime: { dateTime: max, timeZone: 'UTC' },
        availabilityViewInterval: 60,
      }),
      timeoutMs: 10_000, expectJson: true,
    });
    if (!res.ok || res.parseError) throw new ProblemException(502, 'internal_error', { detail: 'The calendar provider could not be reached.' });
    const data = res.data;
    const first = ((data.value as Json[]) ?? [])[0] ?? {};
    return { provider, calendar_id: calendarId, busy: (first.scheduleItems as unknown[]) ?? [] };
  }

  // ---- Project schedule sync (migration 9622) ----
  private async scheduleSetting(): Promise<{ provider: string; projectKey: string; config: Json; secret: string }> {
    const s = await this.setting('schedule');
    if (!s.enabled || !s.secret) {
      throw new ProblemException(403, 'action_forbidden', { detail: 'Project schedule sync is off. A System Admin enables it in Settings first.' });
    }
    const provider = typeof s.config.schedule_provider === 'string' ? s.config.schedule_provider : '';
    const projectKey = typeof s.config.project_key === 'string' ? s.config.project_key : '';
    if (provider !== 'ms_project' && provider !== 'p6') {
      throw problems.validation([{ path: '/config/schedule_provider', code: 'invalid', message: 'A schedule provider is required.' }]);
    }
    if (!/^[A-Z][A-Z0-9_]{1,19}$/.test(projectKey)) {
      throw problems.validation([{ path: '/config/project_key', code: 'invalid', message: 'A project key is required.' }]);
    }
    return { provider, projectKey, config: s.config, secret: s.secret };
  }

  async saveScheduleLink(raw: unknown): Promise<Json> {
    const b = parse(scheduleLinkBody, raw);
    const { provider, projectKey } = await this.scheduleSetting();
    const payload = { ...b, provider, project_key: projectKey };
    return this.door(Prisma.sql`SELECT schedule_link_save(${JSON.stringify(payload)}::jsonb, ${b.reason}::text) AS r`);
  }

  async listScheduleLinks(): Promise<Json> {
    const s = await this.setting('schedule');
    const provider = typeof s.config.schedule_provider === 'string' ? s.config.schedule_provider : null;
    const projectKey = typeof s.config.project_key === 'string' ? s.config.project_key : null;
    return this.door(Prisma.sql`SELECT schedule_links_json(${provider}::text, ${projectKey}::text) AS r`);
  }

  /** The system-generated schedule import template for the configured provider (MS Project and
   *  P6 are separate provider positions): identity, structure and field map the import verifies. */
  async scheduleImportTemplate(): Promise<Json> {
    const s = await this.setting('schedule');
    const provider = typeof s.config.schedule_provider === 'string' ? s.config.schedule_provider : null;
    return {
      template: 'schedule-import',
      version: 1,
      provider,
      providers: ['ms_project', 'p6'],
      project_key: typeof s.config.project_key === 'string' ? s.config.project_key : null,
      fields: [
        { name: 'external_id', required: true, type: 'string', max_length: 512 },
        { name: 'wbs', required: false, type: 'string', max_length: 100 },
        { name: 'name', required: false, type: 'string', max_length: 300 },
        { name: 'planned_start', required: false, type: 'date' },
        { name: 'planned_finish', required: false, type: 'date' },
        { name: 'predecessors', required: false, type: 'string[]', default: [] },
        { name: 'entity_type', required: false, type: 'enum', values: ['task', 'site'] },
        { name: 'local_id', required: false, type: 'string', max_length: 200 },
      ],
      field_map: { external_id: 'link.external_id', local_id: 'link.local_id', wbs: 'link.wbs',
        planned_start: 'link.planned_start', planned_finish: 'link.planned_finish', predecessors: 'link.predecessors' },
      modes: ['preview', 'apply'],
      requires_confirmation_for_apply: true,
      tasks: [],
    };
  }

  /** System template only: identity/provider/project must match the stored setting or the whole
   *  file is refused. Preview classifies new/existing/duplicate/conflict writing nothing; apply
   *  refuses whole on any conflict (no partial), SQL pre-validates every row before any write. */
  async importSchedule(raw: unknown): Promise<Json> {
    const b = parse(scheduleImportBody, raw);
    const { provider, projectKey } = await this.scheduleSetting();
    if (b.provider !== provider || b.project_key !== projectKey) {
      throw problems.validation([{ path: '/provider', code: 'invalid', message: 'The file belongs to another schedule provider or project; nothing was applied.' }]);
    }
    const stored = await this.listScheduleLinks();
    const storedLinks = ((stored.items as Json[]) ?? []).map((l) => ({
      entity_type: String(l.entity_type ?? ''), local_id: String(l.local_id ?? ''), external_id: String(l.external_id ?? ''),
    }));
    const seen = new Map<string, string>(); const tasks: typeof b.tasks = []; const items: Json[] = [];
    let duplicates = 0; let conflicts = 0;
    for (let i = 0; i < b.tasks.length; i += 1) {
      const task = b.tasks[i]!;
      const pairing = `${task.entity_type ?? ''}\u0000${task.local_id ?? ''}`;
      const prior = seen.get(task.external_id);
      const sameExternal = storedLinks.find((l) => l.external_id === task.external_id);
      const sameLocal = task.local_id ? storedLinks.find((l) => l.entity_type === (task.entity_type ?? 'task') && l.local_id === task.local_id) : undefined;
      if (prior !== undefined && prior === pairing) { duplicates += 1; items.push({ row: i + 1, status: 'duplicate', external_id: task.external_id }); continue; }
      if (prior !== undefined || (sameExternal && task.local_id && sameExternal.local_id !== task.local_id) || (sameLocal && sameLocal.external_id !== task.external_id)) {
        conflicts += 1; items.push({ row: i + 1, status: 'conflict', external_id: task.external_id }); continue;
      }
      seen.set(task.external_id, pairing); tasks.push(task);
      items.push({ row: i + 1, status: sameExternal ? 'existing' : 'new', external_id: task.external_id });
    }
    const classified = { template: b.template, version: b.version, provider, project_key: projectKey,
      requires_confirmation: b.mode !== 'apply' || !b.confirm,
      previewed: items.filter((x) => x.status === 'new').length, existing: items.filter((x) => x.status === 'existing').length,
      duplicates, conflicts, items };
    if (b.mode === 'preview') return { ...classified, mode: 'preview', imported: 0 };
    if (!b.confirm) return { ...classified, mode: 'apply', status: 'confirmation_required', imported: 0 };
    if (conflicts > 0) return { ...classified, mode: 'apply', status: 'refused', imported: 0 };
    const rest: Record<string, unknown> = { ...b };
    delete rest.confirm;
    const payload = { ...rest, tasks, provider, project_key: projectKey };
    const applied = await this.door(Prisma.sql`SELECT schedule_import_apply(${JSON.stringify(payload)}::jsonb, ${b.reason}::text) AS r`);
    return { ...applied, ...classified, mode: 'apply' };
  }

  /** Exports the linked schedule: posts it to the provider API when one is configured, else returns the payload for file download. */
  async exportSchedule(raw: unknown): Promise<Json> {
    const b = parse(pushBody, raw);
    const { provider, projectKey, config, secret } = await this.scheduleSetting();
    const run = await this.door(Prisma.sql`SELECT schedule_run_start(${provider}::text, ${projectKey}::text, 'export'::text, NULL::text, ${b.reason}::text) AS r`);
    const payload = await this.door(Prisma.sql`SELECT schedule_export_json(${provider}::text, ${projectKey}::text) AS r`);
    const baseUrl = typeof config.base_url === 'string' ? config.base_url : '';
    if (!baseUrl) {
      const marked = await this.door(Prisma.sql`SELECT schedule_run_mark(${run.id as string}::uuid, 'processed'::text, 'export payload returned for file download'::text, NULL::jsonb) AS r`);
      return { ...run, ...marked, payload };
    }
    const url = baseUrl.replace(/\/$/, '');
    const bad = await checkWebhookUrl(url);
    let error: string | null = bad ? `provider URL refused: ${bad}` : null;
    if (!error) {
      try {
        const res = await this.providerRequest(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${secret}` },
          body: JSON.stringify(payload),
          timeoutMs: 30_000,
        });
        if (!res.ok) error = `provider answered ${res.status}`;
      } catch {
        error = 'provider request failed';
      }
    }
    const marked = await this.door(Prisma.sql`SELECT schedule_run_mark(${run.id as string}::uuid,
      ${error ? 'failed' : 'sent'}::text, ${error ?? 'exported'}::text, NULL::jsonb) AS r`);
    return { ...run, ...marked };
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
