import { Inject, Injectable } from '@nestjs/common';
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
import { checkWebhookUrl } from './outbound.service';
import { requestPinnedHttpsBody, resolveWebhookUrl } from './outbound.service';

type Json = Record<string, unknown>;
export const EXT_KINDS = ['scim', 'esign', 'erp', 'jira', 'release', 'teams', 'slack', 'calendar', 'schedule'] as const;
export type ExtKind = (typeof EXT_KINDS)[number];
/** Connector registrations of this carrier in the one registry (#3862): Jira/schedule are
 *  implementations; teams/slack/calendar register kind+config only, owner engines deliver. */
export const CONNECTOR_REGISTRATIONS = [
  { kind: 'jira', category: 'tracker', owner_engine: 'integration' },
  { kind: 'schedule', category: 'schedule', owner_engine: 'integration' },
  { kind: 'teams', category: 'messaging', owner_engine: 'notifications' },
  { kind: 'slack', category: 'messaging', owner_engine: 'notifications' },
  { kind: 'calendar', category: 'calendar', owner_engine: 'calendar' },
] as const;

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
  // Jira (FT-42, migration 9625): local entity_type -> Jira issue type, and local status -> Jira status.
  // Empty maps mean the provider default; unmapped values pass through unchanged.
  issue_type_map: z.record(z.enum(['task', 'record', 'site', 'contractor', 'invoice', 'document']),
    z.string().trim().min(1).max(100)).max(6).optional(),
  status_map: z.record(z.string().trim().min(1).max(100),
    z.string().trim().min(1).max(100)).max(50).optional(),
  push_path: z.string().trim().regex(/^\/[A-Za-z0-9/_-]{0,200}$/).optional(),
  channel: z.string().trim().min(1).max(200).optional(),
  team_name: z.string().trim().min(1).max(200).optional(),
  notify_on: z.array(z.enum(['task_created', 'task_completed', 'task_overdue', 'record_submitted', 'record_approved', 'sla_breach', 'release_published'])).max(20).optional(),
  message_format: z.enum(['card', 'text']).optional(),
  schedule_provider: z.enum(['ms_project', 'p6']).optional(),
  file_format: z.enum(['mpp', 'xml', 'xer']).optional(),
  calendar_provider: z.enum(['google', 'outlook']).optional(),
  calendar_id: z.string().trim().min(1).max(500).optional(),
  client_id: z.string().trim().min(1).max(500).optional(),
  tenant_id: z.string().trim().min(1).max(200).optional(),
  timezone: z.string().trim().min(1).max(80).optional(),
  workspace_name: z.string().trim().min(1).max(200).optional(),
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
/** Jira direct activation: test the draft (or stored) connection before enabling, and the
 *  system-generated import template whose identity the import verifies. */
const jiraTestBody = z.object({
  config: configSchema.optional(),
  secret: z.string().min(16).max(2000).optional(),
  reason,
}).strict();
const jiraImportRow = z.object({
  entity_type: z.enum(['task', 'record', 'site', 'contractor', 'invoice', 'document']),
  local_id: z.string().trim().min(1).max(200),
  external_id: z.string().trim().min(1).max(512),
  external_key: z.string().trim().max(200).optional(),
  direction: z.enum(['two_way', 'inbound', 'outbound']).default('two_way'),
  local_version: z.string().max(200).optional(),
  external_version: z.string().max(200).optional(),
  payload: z.record(z.string(), z.unknown()).default({}),
}).strict();
const jiraImportBody = z.object({
  template: z.literal('jira-import'),
  version: z.literal(1),
  project_key: z.string().trim().regex(/^[A-Z][A-Z0-9_]{1,19}$/),
  // preview classifies every row (new / duplicate / conflict / rejected) and writes nothing;
  // apply writes each new row once and never overwrites a conflicting link.
  mode: z.enum(['preview', 'apply']).default('apply'),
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
  tasks: z.array(z.object({
    external_id: z.string().trim().min(1).max(512),
    wbs: z.string().trim().max(100).optional(),
    name: z.string().trim().max(300).optional(),
    planned_start: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    planned_finish: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    predecessors: z.array(z.string().trim().min(1).max(512)).max(200).default([]),
    entity_type: z.enum(['task', 'site']).optional(),
    local_id: z.string().trim().min(1).max(200).optional(),
  }).passthrough()).max(5000),
  file_ref: z.string().trim().max(1000).optional(),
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

const jiraBaseUrl = (v: unknown): string => (typeof v === 'string' ? v.trim().replace(/\/+$/, '') : '');
const jiraProjectKey = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

function jiraProofMac(key: Buffer, baseUrl: string, projectKey: string, secret: string, exp: number): string {
  return createHmac('sha256', key)
    .update(['jira-activation-proof-v1', jiraBaseUrl(baseUrl), jiraProjectKey(projectKey), secret, String(exp)].join('\n'))
    .digest('hex');
}

export function jiraActivationProof(key: Buffer, baseUrl: string, projectKey: string, secret: string, exp: number): Json {
  return { v: 1, exp, mac: jiraProofMac(key, baseUrl, projectKey, secret, exp) };
}

export function jiraActivationProofValid(key: Buffer, proof: unknown, baseUrl: string, projectKey: string,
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

/**
 * FT-27/FT-39/FT-34/FT-42/FT-43 (migration 4296): SCIM provisioning, e-signature through a configured
 * provider, two-way ERP and tracker sync, and release management. External integrations are OFF by default:
 * a System Admin enables each one in Settings with its config and secret (stored encrypted, never returned).
 * SCIM and the webhooks authenticate with that secret; outbound calls only go to the admin-configured https
 * Team chat (migration 9619): channel messages (MessageCard) and inbound channel events. The
 * stored secret is a JSON envelope {"webhook_url", "security_token?"}; the webhook URL is the
 * credential, so it never sits in config.
 * Teams (9619), Slack (9615) and calendar (9621) are connector registrations only here: kind,
 * config and secret in the shared settings, registered in the one connector registry (#3862).
 * They own no message/calendar store in this carrier; delivery/inbound belong to the
 * notifications/calendar engines.
 * Project schedule sync (migration 9622): import/export of project schedules, WBS, tasks and
 * dependencies. The stored secret is the provider API token, used only for API calls.
 * Jira sync (migration 9625): issue_type_map / status_map in the Jira config, and the scheduled
 * sync tick that consumes direction, conflict_policy and sync_interval_minutes (every 5 minutes
 * in JobsService, registry code jira_sync; manual run-now POST
 * /settings/integrations/external/jira/sync). The stored secret is the Jira API token, used as
 * the Bearer token for the Jira REST calls, never hardcoded.
 * base URL after the same public-address check the outbound webhooks use.
 */
@Injectable()
export class ExternalIntegrationsService {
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
    const r = await this.door(Prisma.sql`SELECT ext_settings_json() AS r`);
    const items = Array.isArray(r.items) ? (r.items as Json[]).map((i) => (i.kind === 'jira'
      ? { ...i, config: withoutJiraActivationProof((i.config as Json) ?? {}) } : i)) : r.items;
    return { ...r, items };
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
    let configToSave: Json = { ...b.config };
    if (kind === 'jira') {
      // Activation gate (fail closed): enabling Jira, or changing its base URL, project key or
      // secret while it is on, needs a sealed secret and a recent successful connection test of
      // exactly those values. Saving other fields of an already-enabled, unchanged connection
      // needs no new test. A proof that no longer matches is dropped, never carried over.
      const stored = await this.setting('jira');
      const effectiveSecret = b.clear_secret ? null : (b.secret ?? stored.secret);
      const baseUrl = jiraBaseUrl(b.config.base_url);
      const projectKey = jiraProjectKey(b.config.project_key);
      if (b.enabled && !effectiveSecret) {
        throw problems.validation([{ path: '/secret', code: 'invalid', message: 'A secret is required to enable this integration.' }]);
      }
      const proof = stored.config[JIRA_ACTIVATION_PROOF_KEY];
      const proofValid = effectiveSecret !== null && baseUrl !== '' && projectKey !== ''
        && jiraActivationProofValid(this.encKey(), proof, baseUrl, projectKey, effectiveSecret);
      if (b.enabled && effectiveSecret !== null) {
        const connectionChanged = baseUrl !== jiraBaseUrl(stored.config.base_url)
          || projectKey !== jiraProjectKey(stored.config.project_key)
          || effectiveSecret !== stored.secret;
        if ((!stored.enabled || connectionChanged) && !proofValid) {
          throw problems.validation([{ path: '/enabled', code: 'invalid',
            message: 'Test the Jira connection successfully before enabling it. The test must match the base URL, project key and secret being saved and be less than 10 minutes old.' }]);
        }
      }
      if (proofValid) configToSave = { ...configToSave, [JIRA_ACTIVATION_PROOF_KEY]: proof };
    }
    const enc = b.secret ? encryptSecret(this.encKey(), `ext:${kind}`, Buffer.from(b.secret, 'utf8')) : null;
    const saved = await this.door(Prisma.sql`SELECT ext_setting_save(${kind}::text, ${b.enabled}::boolean,
      ${JSON.stringify(configToSave)}::jsonb, ${enc}::text, ${b.clear_secret}::boolean, ${b.reason}::text) AS r`);
    return kind === 'jira' ? { ...saved, config: withoutJiraActivationProof((saved.config as Json) ?? {}) } : saved;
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
    const s = await this.setting(system);
    // Disabled means no outbound send, even though the sealed secret is kept for re-enabling:
    // refuse before any outbound event is created, so nothing is recorded or sent and the
    // secret never leaves the server. Shared by Jira and ERP (syncKind admits only those two).
    if (!s.enabled) {
      throw new ProblemException(403, 'action_forbidden', { detail: 'This integration is off. A System Admin enables it in Settings first.' });
    }
    // Jira (migration 9625): map the entity to its Jira issue type and the payload status to its
    // Jira status before anything is stored or sent; unmapped values pass through unchanged.
    const storedPayload: Json = { ...b.payload };
    if (system === 'jira') {
      const links = await this.door(Prisma.sql`SELECT sync_links_json(${system}::text) AS r`);
      const link = ((links.items as Json[]) ?? []).find((l) => l.id === linkId);
      if (link) {
        const issueType = this.jiraIssueType(link.entity_type as string, s.config);
        if (issueType) storedPayload.issue_type = issueType;
        const localStatus = storedPayload.status;
        if (typeof localStatus === 'string' && localStatus) {
          storedPayload.status = this.jiraStatus(localStatus, s.config);
        }
      }
    }
    const ev = await this.door(Prisma.sql`SELECT sync_event_outbound(${linkId}::uuid, ${randomUUID()}::text,
      ${JSON.stringify(storedPayload)}::jsonb, ${b.reason}::text) AS r`);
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
              external_id: ev.external_id, external_key: ev.external_key, payload: storedPayload,
              ...(system === 'jira'
                ? { project_key: s.config.project_key,
                    ...(typeof storedPayload.issue_type === 'string' ? { issue_type: storedPayload.issue_type } : {}),
                    ...(typeof storedPayload.status === 'string' ? { status: storedPayload.status } : {}) }
                : { company_code: s.config.company_code }),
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
    const b = parse(jiraTestBody, raw);
    const s = await this.setting('jira');
    const config: Json = { ...s.config, ...(b.config ?? {}) };
    const secret = b.secret ?? s.secret;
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
        headers: { Authorization: `Bearer ${secret}`, Accept: 'application/json' },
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
          [JIRA_ACTIVATION_PROOF_KEY]: jiraActivationProof(this.encKey(), baseUrl, projectKey, secret, proofExpiresAt) };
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
      if (!jiraActivationProofValid(this.encKey(), proof, baseUrl, projectKey, secret)) return;
      await this.door(Prisma.sql`SELECT ext_setting_save('jira'::text, ${fresh.enabled}::boolean,
        ${JSON.stringify(withoutJiraActivationProof(fresh.config))}::jsonb, ${null}::text, false::boolean, ${reason}::text) AS r`);
    } catch { /* the failed test result stands; no proof is created here */ }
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
      modes: ['preview', 'apply'],
      rows: [],
    };
  }

  /** Separate door from Jira sync: wrong template/version/project refused whole; a row keyed to
   *  another project is out of scope. Preview classifies new/duplicate/conflict/rejected writing
   *  nothing; apply is atomic — any conflict/rejected refuses whole, clean file writes once. */
  async jiraImport(raw: unknown): Promise<Json> {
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
      previewed: toWrite.length, duplicates, conflicts, rejected, items, errors };
    if (b.mode === 'preview') return { ...base, status: 'preview', imported: 0 };
    if (conflicts > 0 || rejected > 0) return { ...base, status: 'refused', imported: 0 };
    let imported = 0;
    for (const w of toWrite) {
      const saved = await this.door(Prisma.sql`SELECT sync_link_save(${JSON.stringify({ ...w.data, system: 'jira' })}::jsonb, ${b.reason}::text) AS r`);
      imported += 1; const item = items.find((x) => x.row === w.row);
      if (item) { item.status = 'imported'; item.id = saved.id ?? null; }
    }
    return { ...base, status: 'applied', imported };
  }

  async jiraSyncRuns(): Promise<Json> {
    return this.door(Prisma.sql`SELECT jira_sync_runs_json() AS r`);
  }

  /** Runs one Jira sync pass now (System Admin, reason, audited). */
  async jiraSyncNow(raw: unknown): Promise<Json> {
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
    const note = error ?? (counts.conflicts > 0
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
        let error: string | null = null;
        const url = `${(s.config.base_url as string).replace(/\/$/, '')}${(s.config.push_path as string) ?? '/sync'}`;
        const resolved = await resolveWebhookUrl(url);
        if ('error' in resolved) error = `provider URL refused: ${resolved.error}`;
        else {
          try {
            const res = await requestPinnedHttpsBody(resolved.target, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${s.secret}` },
              body: JSON.stringify({
                system: 'jira', entity_type: ev.entity_type, local_id: ev.local_id,
                external_id: ev.external_id, external_key: ev.external_key, payload: mapped,
                project_key: s.config.project_key,
                ...(typeof mapped.issue_type === 'string' ? { issue_type: mapped.issue_type } : {}),
                ...(typeof mapped.status === 'string' ? { status: mapped.status } : {}),
              }),
              timeoutMs: 10_000, maxResponseBytes: 1_000_000,
            });
            if (res.status < 200 || res.status >= 300) error = `provider answered ${res.status}`;
          } catch {
            error = 'provider request failed';
          }
        }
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
        headers: { Authorization: `Bearer ${s.secret}`, Accept: 'application/json' },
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

  /** Applies a provider schedule: links are upserted and the linked tasks' planned dates are written. */
  async importSchedule(raw: unknown): Promise<Json> {
    const b = parse(scheduleImportBody, raw);
    const { provider, projectKey } = await this.scheduleSetting();
    const payload = { ...b, provider, project_key: projectKey };
    return this.door(Prisma.sql`SELECT schedule_import_apply(${JSON.stringify(payload)}::jsonb, ${b.reason}::text) AS r`);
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
    const resolved = await resolveWebhookUrl(url);
    let error: string | null = 'error' in resolved ? `provider URL refused: ${resolved.error}` : null;
    if (!error && 'target' in resolved) {
      try {
        const res = await requestPinnedHttpsBody(resolved.target, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${secret}` },
          body: JSON.stringify(payload),
          timeoutMs: 30_000, maxResponseBytes: 1_000_000,
        });
        if (res.status < 200 || res.status >= 300) error = `provider answered ${res.status}`;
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
