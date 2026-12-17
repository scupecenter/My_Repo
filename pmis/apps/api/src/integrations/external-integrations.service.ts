import { Inject, Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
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
import { checkWebhookUrl } from './outbound.service';

type Json = Record<string, unknown>;
const EXT_KINDS = ['scim', 'esign', 'erp', 'jira', 'release', 'teams', 'slack'] as const;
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
  workspace_name: z.string().trim().min(1).max(200).optional(),
  team_id: z.string().trim().min(1).max(60).optional(),
  bot_user_id: z.string().trim().min(1).max(60).optional(),
  oauth_client_id: z.string().trim().min(1).max(200).optional(),
  oauth_redirect_uri: httpsUrl.optional(),
  oauth_scopes: z.string().trim().regex(/^[a-z0-9_:,.-]{1,500}$/i).optional(),
  notify_on: z.array(z.enum(['task_created', 'task_completed', 'task_overdue', 'record_submitted', 'record_approved', 'sla_breach', 'release_published', 'decision_recorded', 'decision_approved'])).max(20).optional(),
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
  entity_type: z.enum(['task', 'record', 'site', 'contractor', 'invoice', 'document', 'decision', 'meeting']),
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
const NOTIFY_EVENTS = ['task_created', 'task_completed', 'task_overdue', 'record_submitted', 'record_approved', 'sla_breach', 'release_published', 'decision_recorded', 'decision_approved'] as const;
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


const PUBLIC_LIMIT = 120;

/**
 * FT-27/FT-39/FT-34/FT-42/FT-43 (migration 4296): SCIM provisioning, e-signature through a configured
 * provider, two-way ERP and tracker sync, and release management. External integrations are OFF by default:
 * a System Admin enables each one in Settings with its config and secret (stored encrypted, never returned).
 * SCIM and the webhooks authenticate with that secret; outbound calls only go to the admin-configured https
 * Team chat (migration 9619): channel messages (MessageCard) and inbound channel events. The
 * stored secret is a JSON envelope {"webhook_url", "security_token?"}; the webhook URL is the
 * credential, so it never sits in config.
 * Channel chat (migration 9620): the full Slack kind, activation only. Config carries channel,
 * workspace, the notify_on catalogue (including decision_recorded / decision_approved through this
 * one framework point), message format, API base URL and OAuth client data; the secret envelope is
 * {"webhook_url?", "bot_token?", "signing_secret?", "client_secret?"}, encrypted, never returned.
 * OAuth (signed single-use state), connection test, channel list, threaded replies, signed inbound
 * events and interactions, and a scheduler that drains the queue every minute once enabled.
 * base URL after the same public-address check the outbound webhooks use.
 */
@Injectable()
export class ExternalIntegrationsService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly log = new Logger('ExternalIntegrations');
  private slackTimer: NodeJS.Timeout | undefined;
  private slackDispatchInflight = false;

  onApplicationBootstrap(): void {
    if (!this.config.jobsEnabled) return;
    this.slackTimer = setInterval(() => void this.slackDispatchSystem(), 60_000);
    this.slackTimer.unref();
  }

  onModuleDestroy(): void {
    if (this.slackTimer) clearInterval(this.slackTimer);
    this.slackTimer = undefined;
  }
  constructor(
    private readonly db: DbService,
    private readonly limiter: RateLimiter,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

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
      if (b.secret) {
        let env: Json;
        try {
          const parsed: unknown = JSON.parse(b.secret);
          if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('not an object');
          env = parsed as Json;
        } catch {
          throw problems.validation([{ path: '/secret', code: 'invalid', message: 'The secret must be a JSON envelope with webhook_url, bot_token, signing_secret or client_secret.' }]);
        }
        const known = ['webhook_url', 'bot_token', 'signing_secret', 'client_secret'];
        if (!known.some((k) => typeof env[k] === 'string' && (env[k] as string).length > 0)) {
          throw problems.validation([{ path: '/secret', code: 'invalid', message: 'The secret envelope needs at least one of webhook_url, bot_token, signing_secret or client_secret.' }]);
        }
      }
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
          const res = await fetch(url, {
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


  // ---- Channel chat (migration 9620) ----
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
      const res = await fetch(url, {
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
      const res = await fetch(webhookUrl, {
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
    let nonce = '';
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
    let data: Json = {};
    try {
      const res = await fetch(url, {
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
      const payload = (m.payload as Json) ?? {};
      const posted = await this.slackPost(s.config, env, {
        channel: String(m.channel ?? s.config.channel ?? ''), event_type: String(m.event_type ?? 'notify'),
        entity_type: typeof m.entity_type === 'string' ? m.entity_type : undefined,
        local_id: typeof m.local_id === 'string' ? m.local_id : undefined,
        title: String(m.title ?? ''), text: String(m.text ?? ''),
        thread_ts: typeof payload.thread_ts === 'string' ? payload.thread_ts : undefined,
      });
      if (posted.error) failed += 1; else sent += 1;
      await this.door(Prisma.sql`SELECT slack_message_mark_job(${String(m.id)}::uuid,
        ${posted.error ? 'failed' : 'sent'}::text, ${posted.error ?? `dispatched (${b.reason})`}::text,
        ${posted.externalId}::text) AS r`).catch(() => undefined);
    }
    return { messages_sent: sent, messages_failed: failed, queued: messages.length };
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
        const payload = (m.payload as Json) ?? {};
        const posted = await this.slackPost(s.config, env, {
          channel: String(m.channel ?? s.config.channel ?? ''), event_type: String(m.event_type ?? 'notify'),
          entity_type: typeof m.entity_type === 'string' ? m.entity_type : undefined,
          local_id: typeof m.local_id === 'string' ? m.local_id : undefined,
          title: String(m.title ?? ''), text: String(m.text ?? ''),
          thread_ts: typeof payload.thread_ts === 'string' ? payload.thread_ts : undefined,
        });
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
      const unfurls: Json = {};
      for (const link of inner.links as Json[]) {
        const url = typeof link.url === 'string' ? link.url : '';
        const m = /\/(tasks?|records?|decisions?|meetings?)\/([A-Za-z0-9-]{1,200})/.exec(url);
        if (url && m) {
          unfurls[url] = { blocks: [{ type: 'section', text: { type: 'mrkdwn', text: `${m[1]} ${m[2]}` } }] };
        }
      }
      if (Object.keys(unfurls).length > 0) {
        await this.slackCall(config, env, 'chat.unfurl', { channel: inner.channel, ts: inner.message_ts, unfurls })
          .catch(() => undefined);
      }
    }
    return recorded;
  }

  /** Signed interactions (shortcuts, block actions): captured in the log, acknowledged ephemerally. */
  async slackInteractions(rawBody: Buffer | undefined, signature: string | undefined, timestamp: string | undefined, body: Json, ip: string | null): Promise<Json> {
    await this.requireSlackSigned(signature, timestamp, rawBody, ip);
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
    const kind = typeof payload.callback_id === 'string' ? payload.callback_id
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
      await fetch(responseUrl, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ response_type: 'ephemeral', text: 'Captured in the channel chat log.' }),
        signal: AbortSignal.timeout(10_000), redirect: 'error',
      }).catch(() => undefined);
    }
    return { ok: true, duplicate: recorded.duplicate === true };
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
