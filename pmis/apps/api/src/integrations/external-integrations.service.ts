import { Inject, Injectable } from '@nestjs/common';
import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { RateLimiter } from '../auth/rate-limiter';
import { parseEncKey } from '../common/totp';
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

type Json = Record<string, unknown>;
const EXT_KINDS = ['scim', 'esign', 'erp', 'jira', 'release', 'teams', 'google_meet'] as const;
export type ExtKind = (typeof EXT_KINDS)[number];

const reason = z.string().trim().min(3).max(1000);
const httpsUrl = z.string().trim().max(500).refine((v) => /^https:\/\/[^/\s]+/.test(v), 'An https URL.');
const configSchema = z.object({
  base_url: httpsUrl.optional(),
  test_path: z.string().trim().regex(/^\/[A-Za-z0-9/_?=&.-]{0,300}$/).optional(),
  channel: z.string().trim().min(1).max(200).optional(),
  // Google Meet (99989): ids are data, client_secret/refresh_token live in the sealed envelope.
  client_id: z.string().trim().min(1).max(300).optional(),
  calendar_id: z.string().trim().min(1).max(320).optional(),
  organizer_email: z.string().trim().email().max(320).optional(),
  send_updates: z.enum(['all', 'externalOnly', 'none']).optional(),
  timezone: z.string().trim().min(1).max(80).optional(),
  team_name: z.string().trim().min(1).max(200).optional(),
  ...adoptedConfigShape,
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
export class ExternalIntegrationsService {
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

  constructor(
    private readonly db: DbService,
    private readonly limiter: RateLimiter,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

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
        secret = makeVault(this.config.fileEnc, this.encKey()).decrypt(kind, r.secret_enc); // 9991 vault; legacy v1 readable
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
    // Google Meet secret is an envelope {client_secret, refresh_token}: a partial rotation
    // merges over the stored envelope; enabling names every missing field (99989).
    let secretToStore = b.secret;
    if (kind === 'google_meet' && (b.secret || b.enabled)) {
      const existing = await this.setting('google_meet');
      const existingEnv = existing.secret ? this.secretEnvelope(existing.secret) : {};
      let env: Json = b.clear_secret && !b.secret ? {} : existingEnv;
      if (b.secret) {
        let incoming: Json;
        try { incoming = this.secretEnvelope(b.secret); } catch {
          throw problems.validation([{ path: '/secret', code: 'invalid', message: 'The Google Meet secret must be a JSON envelope.' }]);
        }
        env = {};
        for (const k of ['client_secret', 'refresh_token'] as const) {
          const stored = existingEnv[k];
          if (typeof stored === 'string' && stored) env[k] = stored;
          if (k in incoming) {
            const v = incoming[k];
            if (typeof v === 'string' && v) env[k] = v; else delete env[k];
          }
        }
        secretToStore = JSON.stringify(env);
      }
      if (b.enabled) {
        const missing = googleMeetMissing(b.config as Json, env);
        if (missing.length) {
          throw problems.validation(missing.map((m) => ({
            path: m === 'client_secret' || m === 'refresh_token' ? `/secret/${m}` : `/config/${m}`,
            code: 'invalid', message: `${m} is required to enable Google Meet.`,
          })));
        }
      }
    }
    const enc = secretToStore ? makeVault(this.config.fileEnc, this.encKey()).encrypt(kind, secretToStore) : null; // 9991 vault envelope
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


  // ---- Google Meet (migration 99989): real conference creation, admin-activated ----
  private async pinnedFetch(url: string, init: { method?: string; headers?: Record<string, string>; body?: string } = {}):
    Promise<{ status: number; ok: boolean; json: () => Promise<Json> }> {
    const resolved = await resolveWebhookUrl(url);
    if ('error' in resolved) throw new Error(`provider URL refused: ${resolved.error}`);
    const res = await requestPinnedHttpsBody(resolved.target, {
      method: init.method ?? 'GET', headers: init.headers ?? {}, body: init.body,
      timeoutMs: 20_000, maxResponseBytes: 5 * 1024 * 1024,
    });
    const text = res.body.toString('utf8');
    return { status: res.status, ok: res.status >= 200 && res.status < 300,
      json: async () => JSON.parse(text) as Json };
  }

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
