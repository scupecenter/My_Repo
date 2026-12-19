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
import { JobRunsService } from '../jobs/job-runs.service';
import { gated } from '../jobs/job-gate';
import { checkWebhookUrl } from './outbound.service';

type Json = Record<string, unknown>;
const EXT_KINDS = ['scim', 'esign', 'erp', 'jira', 'release', 'teams'] as const;
export type ExtKind = (typeof EXT_KINDS)[number];
/** One integration engine: ERP registers in the connector registry (#3862, kind erp); this carrier
 *  only adds its company_code gate + scheduled sync tick over the shared sync_links/outbox doors. */
export const ERP_CONNECTOR_REGISTRATION = { kind: 'erp', category: 'erp', owner_engine: 'integration', capabilities: ['sync', 'scheduled_tick'] } as const;

/** One scheduled-sync pass for one system (migration 9631). */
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
 * FT-34 audit gap #2 (migration 9631): the scheduled sync tick, every minute. A pass only pushes the links whose
 * last successful push is older than the integration's sync_interval_minutes (5-1440, set by the System Admin
 * with the toggle). No interval configured means nothing is scheduled; the integration stays off by default.
 */
const SYNC_TICK_MS = 60_000;
/** At most this many due links per system per pass; the next minute's pass picks up the rest. */
const SYNC_TICK_MAX_LINKS = 50;

const reason = z.string().trim().min(3).max(1000);
const httpsUrl = z.string().trim().max(500).refine((v) => /^https:\/\/[^/\s]+/.test(v), 'An https URL.');
const configSchema = z.object({
  base_url: httpsUrl.optional(),
  provider: z.enum(['docusign', 'dropbox_sign', 'generic']).optional(),
  project_key: z.string().trim().regex(/^[A-Z][A-Z0-9_]{1,19}$/).optional(),
  system_name: z.string().trim().min(1).max(120).optional(),
  company_code: z.string().trim().min(1).max(60).optional(),
  erp_provider: z.enum(['sap', 'oracle', 'dynamics', 'odoo', 'generic']).optional(),
  issuer: z.string().trim().min(1).max(200).optional(),
  direction: z.enum(['two_way', 'inbound', 'outbound']).optional(),
  conflict_policy: z.enum(['manual', 'external_wins', 'local_wins']).optional(),
  sync_interval_minutes: z.number().int().min(5).max(1440).optional(),
  push_path: z.string().trim().regex(/^\/[A-Za-z0-9/_-]{0,200}$/).optional(),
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
  private readonly log = new Logger('ExternalIntegrations');
  private syncTimer: NodeJS.Timeout | undefined;
  private syncBusy: Promise<{ systems: ExtSyncTickResult[] }> | null = null;

  constructor(
    private readonly db: DbService,
    private readonly limiter: RateLimiter,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly runs: JobRunsService,
  ) {}

  onApplicationBootstrap(): void {
    if (!this.config.jobsEnabled) return;
    this.syncTimer = setInterval(() => void gated(this.db, 'ext_sync', () => this.runSyncTickPass()), SYNC_TICK_MS);
    this.syncTimer.unref();
  }

  async onModuleDestroy(): Promise<void> {
    if (this.syncTimer) clearInterval(this.syncTimer);
    this.syncTimer = undefined;
    if (this.syncBusy) await this.syncBusy.catch(() => undefined);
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
   * The stored setting with the secret decrypted. `verify` is for the calls with no person and no request transaction: they read it in a
   * transaction of their own with a signed job context (`job`, ext_verify for the public SCIM and webhook checks, ext_sync_tick for the
   * scheduled sync tick), which is the proof ext_setting_for accepts without a signed-in person.
   * Signed-in callers use their request transaction and need the integration write right (checked in the database).
   */
  private async setting(kind: ExtKind, verify = false, job = 'ext_verify'): Promise<{ enabled: boolean; config: Json; secret: string | null }> {
    const q = (tx: Prisma.TransactionClient) =>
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
    if (b.enabled && kind === 'erp' && !b.config.company_code) {
      throw problems.validation([{ path: '/config/company_code', code: 'invalid', message: 'A company code is required to enable the ERP integration.' }]);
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
        const res = await fetch(url, {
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
    const s = await this.setting(system);
    if (!s.enabled) {
      throw new ProblemException(403, 'action_forbidden', { detail: 'This integration is off. A System Admin enables it in Settings first.' });
    }
    if (system === 'erp' && typeof s.config.company_code !== 'string') {
      throw new ProblemException(403, 'action_forbidden', { detail: 'This integration is not fully configured.' });
    }
    const ev = await this.door(Prisma.sql`SELECT sync_event_outbound(${linkId}::uuid, ${randomUUID()}::text,
      ${JSON.stringify(b.payload)}::jsonb, ${b.reason}::text) AS r`);
    const error = await this.pushToProvider(system, s, ev, b.payload);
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
    if (!s.secret || typeof s.config.base_url !== 'string') return 'integration is not fully configured';
    if (system === 'erp' && typeof s.config.company_code !== 'string') return 'integration is not fully configured';
    const url = `${s.config.base_url.replace(/\/$/, '')}${(s.config.push_path as string) ?? '/sync'}`;
    const bad = await checkWebhookUrl(url);
    if (bad) return `provider URL refused: ${bad}`;
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${s.secret}` },
        body: JSON.stringify({
          system, entity_type: ev.entity_type, local_id: ev.local_id,
          external_id: ev.external_id, external_key: ev.external_key, payload,
          ...(system === 'jira' ? { project_key: s.config.project_key } : { company_code: s.config.company_code, provider: typeof s.config.erp_provider === 'string' ? s.config.erp_provider : 'generic' }),
        }),
        signal: AbortSignal.timeout(10_000),
        redirect: 'error',
      });
      if (!res.ok) return `provider answered ${res.status}`;
      return null;
    } catch {
      return 'provider request failed';
    }
  }

  /** Runs a sync now for one system (System Admin): pushes every link that is due, ignoring the schedule. */
  async runSyncNow(rawKind: string, raw: unknown): Promise<Json> {
    const system = this.syncKind(rawKind);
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
   * The timer's pass: one tick for ERP and Jira, one job_runs row (`ext_sync`) when anything was due.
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
   * signed ext_sync_tick job (migration 9631), so it runs with no signed-in person. A system that is off,
   * has no sync_interval_minutes, or is not fully configured is skipped, never pushed.
   */
  async runSyncTick(rawKind?: string): Promise<{ systems: ExtSyncTickResult[] }> {
    const systems = rawKind === undefined ? (['erp', 'jira'] as const) : [this.syncKind(rawKind)];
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
    const expected = createHmac('sha256', s.secret).update(rawBody ?? Buffer.alloc(0)).digest('hex');
    const ok = /^[0-9a-f]{64}$/.test(given) && timingSafeEqual(Buffer.from(given, 'hex'), Buffer.from(expected, 'hex'));
    if (!ok) throw problems.unauthenticated('The webhook signature does not match.');
  }

  async syncWebhook(rawKind: string, rawBody: Buffer | undefined, signature: string | undefined,
    delivery: string | undefined, body: Json, ip: string | null): Promise<Json> {
    const system = this.syncKind(rawKind);
    await this.requireWebhook(system, rawBody, signature, ip);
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
        const res = await fetch(webhookUrl, {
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
