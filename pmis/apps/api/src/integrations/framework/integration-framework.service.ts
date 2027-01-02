import { Inject, Injectable, Logger } from '@nestjs/common';
import { TickingJobService } from '../../platform/ticking-job.service';
import { gated } from '../../jobs/job-gate';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { Prisma } from '../../generated/prisma/client';
import { z } from 'zod';
import { ProblemException, problems } from '../../common/problem';
import { parse } from '../../common/zod';
import { APP_CONFIG, AppConfig } from '../../config/config';
import { DbDoorService } from '../../platform/db-door';
import { applyContext, jobContext } from '../../common/context';
import { kmsProviderForConfig, type KmsProvider } from './secret-vault';
import { authorizeUrl, exchangeCode, hashState, newPkce, newState, OAuthError, refreshTokens, tokenExpired, OAuthProviderConfig } from './oauth';
import { runConnectionTest } from './connection-test';
import { requestPinnedHttpsBody, resolveWebhookUrl } from '../pinned-https';
import {
  applyTemplateDefaults, evaluateActivation, templateById, templateCatalogue,
  templateForProvider, webhookRenewalDue,
} from './activation';
import { StepUpService } from '../../auth/step-up.service';
import type { AuthContext } from '../../common/auth.types';
import { circuitSettings, circuitSettingsSchema } from './circuit-breaker';
import { CONNECTOR_TEMPLATES, visibleConnectorTemplates, connectorTemplate, evaluateSmokeGate, expiryState, templateMissing, type SmokeCheck } from './connector-templates';
import { pmoConnectorSeenKey } from '../../automation-tower/engine-adapters';
import { createHash } from 'node:crypto';
import {
  buildItsmRequest, itsmConflictDecision, itsmDeliveryKey, itsmFingerprint, itsmTestGate,
  mapItsmInbound, normaliseItsmConfig, parseItsmPage, type ItsmConfig,
} from './itsm-adapters';

type Json = Record<string, unknown>;
const reason = z.string().trim().min(3).max(1000);
const httpsUrl = z.string().trim().max(500).refine((v) => /^https:\/\/[^/\s]+/.test(v), 'An https URL.');
const keySchema = z.string().trim().regex(/^[a-z][a-z0-9_-]{1,60}$/);
/**
 * Main-connector config fields (scim/esign/erp/jira/release/teams, 4296/9619):
 * one definition shared by adoption here and by external-integrations, so the
 * config preserved verbatim by adoption round-trips through both schemas.
 */
export const adoptedConfigShape = {
  provider: z.enum(['docusign', 'dropbox_sign', 'generic', 'local', 'hsm', 'kms', 'pkcs11', 'aws_kms', 'azure_key_vault', 'gcp_kms', 'vault']).optional(),
  project_key: z.string().trim().regex(/^[A-Z][A-Z0-9_]{1,19}$/).optional(),
  system_name: z.string().trim().min(1).max(120).optional(),
  company_code: z.string().trim().min(1).max(60).optional(),
  issuer: z.string().trim().min(1).max(200).optional(),
  direction: z.enum(['two_way', 'inbound', 'outbound']).optional(),
  conflict_policy: z.enum(['manual', 'external_wins', 'local_wins', 'newest_wins']).optional(),
  sync_interval_minutes: z.number().int().min(5).max(1440).optional(),
  push_path: z.string().trim().regex(/^\/[A-Za-z0-9/_-]{0,200}$/).optional(),
  notify_on: z.array(z.enum(['task_created', 'task_completed', 'task_overdue', 'record_submitted', 'record_approved', 'sla_breach', 'release_published'])).max(20).optional(),
  message_format: z.enum(['card', 'text']).optional(),
};
/** Property names that must never be written through a field map: assigning
 *  them on a plain object mutates or shadows the prototype chain (CodeQL
 *  js/remote-property-injection). The map is admin-defined, so the write
 *  side is an allowlist: only targets literally present in the saved map
 *  and not in this forbidden list are ever written. */
const forbiddenPropertyNames: ReadonlySet<string> = new Set(['__proto__', 'constructor', 'prototype']);
const fieldMapEntry = z.object({
  source: z.string().trim().regex(/^[A-Za-z][A-Za-z0-9_.-]{0,119}$/)
    .refine((v) => !forbiddenPropertyNames.has(v), 'A field name must not be __proto__, constructor or prototype.'),
  target: z.string().trim().regex(/^[a-z][a-z0-9_.-]{0,119}$/)
    .refine((v) => !forbiddenPropertyNames.has(v), 'A field name must not be __proto__, constructor or prototype.'),
  required: z.boolean().default(false),
  transform: z.enum(['trim', 'lower', 'upper', 'number', 'boolean', 'iso_date']).optional(),
  fk_entity: z.string().trim().regex(/^[a-z][a-z0-9_]{0,60}$/).optional(),
  default_value: z.unknown().optional(),
}).strict();
export type ConnectorFieldMapEntry = z.infer<typeof fieldMapEntry>;

/** Pure field-map preview: classifies rows against the saved map and writes nothing.
 *  A foreign (unmapped) key or a missing required source rejects that row; a duplicate
 *  source/target in the map itself is a map error and refuses the whole preview, as is
 *  any __proto__/constructor/prototype source or target. Values are collected in a Map
 *  and materialised with Object.fromEntries, so no computed property assignment ever
 *  writes a map-controlled name onto a plain object. */
export function previewFieldMap(fieldMap: ConnectorFieldMapEntry[], rows: Record<string, unknown>[]):
  { previewed: number; rejected: number; items: { row: number; status: string; values?: Record<string, unknown>; error?: string }[] } {
  const sources = new Set<string>(); const targets = new Set<string>();
  for (const e of fieldMap) {
    if (forbiddenPropertyNames.has(e.source) || forbiddenPropertyNames.has(e.target)) {
      throw problems.validation([{ path: '/config/field_map', code: 'invalid', message: 'The field map must not use __proto__, constructor or prototype as a field name; nothing was written.' }]);
    }
    if (sources.has(e.source) || targets.has(e.target)) {
      throw problems.validation([{ path: '/config/field_map', code: 'invalid', message: 'The field map has a duplicate source or target; nothing was written.' }]);
    }
    sources.add(e.source); targets.add(e.target);
  }
  const items: { row: number; status: string; values?: Record<string, unknown>; error?: string }[] = [];
  let previewed = 0; let rejected = 0;
  rows.forEach((row, i) => {
    const sourceRoots = new Set([...sources].map((s) => s.split('.')[0]));
    const foreign = Object.keys(row).filter((k) => !sourceRoots.has(k));
    if (foreign.length > 0) {
      rejected += 1;
      items.push({ row: i + 1, status: 'rejected', error: `Foreign field(s) not in the field map: ${foreign.join(', ')}` });
      return;
    }
    const entries = new Map<string, unknown>(); let missing = '';
    for (const e of fieldMap) {
      // Dot-path source (fields.status.name), prototype-safe; transform and
      // default apply exactly as the central inbound engine applies them.
      let v: unknown = row;
      for (const part of e.source.split('.')) {
        if (forbiddenPropertyNames.has(part) || v === null || typeof v !== 'object') { v = undefined; break; }
        v = (v as Record<string, unknown>)[part];
      }
      if ((v === undefined || v === null || v === '') && e.default_value !== undefined) v = e.default_value;
      if (v !== undefined && v !== null && e.transform) {
        if (e.transform === 'trim' && typeof v === 'string') v = v.trim();
        else if (e.transform === 'lower' && typeof v === 'string') v = v.trim().toLowerCase();
        else if (e.transform === 'upper' && typeof v === 'string') v = v.trim().toUpperCase();
        else if (e.transform === 'number') { const n = Number(v); v = Number.isFinite(n) ? n : undefined; }
        else if (e.transform === 'boolean') v = v === true || v === 'true' || v === 1 ? true : v === false || v === 'false' || v === 0 ? false : undefined;
        else if (e.transform === 'iso_date') { const d = new Date(String(v)); v = Number.isNaN(d.getTime()) ? undefined : d.toISOString(); }
      }
      if (v === undefined || v === null || v === '') { if (e.required) missing = e.source; continue; }
      // Allowlist: write only a target literally present in the saved map and
      // never a prototype-chain name; the Map keeps the write off any object.
      if (!targets.has(e.target) || forbiddenPropertyNames.has(e.target)) continue;
      entries.set(e.target, v);
    }
    const values: Record<string, unknown> = Object.fromEntries(entries);
    if (missing) {
      rejected += 1;
      items.push({ row: i + 1, status: 'rejected', error: `Required source field is missing: ${missing}` });
      return;
    }
    previewed += 1;
    items.push({ row: i + 1, status: 'previewed', values });
  });
  return { previewed, rejected, items };
}

const configSchema = z.object({
  base_url: httpsUrl.optional(),
  field_map: z.array(fieldMapEntry).max(100).optional(),
  test_path: z.string().trim().regex(/^\/[A-Za-z0-9/_?=&.-]{0,300}$/).optional(),
  auth_header: z.string().trim().regex(/^[A-Za-z0-9-]{1,60}$/).optional(),
  client_id: z.string().trim().min(1).max(300).optional(),
  authorize_url: httpsUrl.optional(),
  token_url: httpsUrl.optional(),
  redirect_uri: httpsUrl.optional(),
  scopes: z.array(z.string().trim().min(1).max(120)).max(40).optional(),
  tenant: z.string().trim().min(1).max(200).optional(),
  // Unified activation contract (points 11-12): template, hosting mode,
  // smoke gate, expiry alerts and the auto-renewed webhook subscription.
  template: z.string().trim().regex(/^[a-z][a-z0-9-]{1,60}$/).optional(),
  hosting_mode: z.enum(['embedded', 'self_hosted', 'cloud']).optional(),
  smoke_gate: z.enum(['enforce', 'off']).optional(),
  smoke_max_age_hours: z.number().int().min(1).max(720).optional(),
  expiry_alert_days: z.number().int().min(0).max(365).optional(),
  secret_expires_at: z.string().trim().max(40).optional(),
  subscription_expires_at: z.string().trim().max(40).optional(),
  granted_scopes: z.array(z.string().trim().min(1).max(200)).max(60).optional(),
  cloud_type: z.enum(['global', 'us_gov', 'china']).optional(),
  model: z.string().trim().min(1).max(200).optional(),
  from_address: z.string().trim().min(3).max(320).optional(),
  webhook: z.object({
    callback_url: httpsUrl.optional(),
    events: z.array(z.string().trim().min(1).max(120)).max(40).optional(),
    subscription_id: z.string().trim().min(1).max(300).optional(),
    expires_at: z.string().trim().max(40).optional(),
    renew_before_hours: z.number().int().min(1).max(720).optional(),
    auto_renew: z.boolean().optional(),
  }).strict().optional(),
  circuit_breaker: circuitSettingsSchema.partial().strict().optional(),
  channel: z.string().trim().min(1).max(200).optional(),
  username: z.string().trim().min(1).max(320).optional(),
  table_name: z.string().trim().regex(/^[a-z][a-z0-9_]{0,60}$/).optional(),
  page_size: z.number().int().min(1).max(500).optional(),
  deployment_mode: z.enum(['cloud', 'embedded', 'self_hosted']).optional(),
  template_key: z.string().trim().regex(/^[a-z][a-z0-9_-]{1,60}$/).optional(),
  webhook_notification_url: httpsUrl.optional(),
  tenant_id: z.string().trim().max(200).optional(),
  organizer_upn: z.string().trim().max(320).optional(),
  team_id: z.string().trim().max(200).optional(),
  channel_id: z.string().trim().max(500).optional(),
  cloud: z.enum(['global', 'us_gov', 'china']).optional(),
  graph_enabled: z.boolean().optional(),
  calendar_id: z.string().trim().max(320).optional(),
  organizer_email: z.string().trim().max(320).optional(),
  send_updates: z.enum(['all', 'externalOnly', 'none']).optional(),
  auth_mode: z.enum(['server_to_server', 'oauth']).optional(),
  account_id: z.string().trim().max(200).optional(),
  host_email: z.string().trim().max(320).optional(),
  api_base_url: httpsUrl.optional(),
  oauth_base_url: httpsUrl.optional(),
  workspace_name: z.string().trim().max(200).optional(),
  timezone: z.string().trim().max(100).optional(),
  sync_attendance: z.boolean().optional(),
  import_window_days: z.number().int().min(1).max(365).optional(),
  auto_create_meetings: z.boolean().optional(),
  auto_create_on_meeting: z.boolean().optional(),
  sync_recording: z.boolean().optional(),
  sync_transcript: z.boolean().optional(),
  recording_enabled: z.boolean().optional(),
  transcript_enabled: z.boolean().optional(),
  waiting_room: z.boolean().optional(),
  team_name: z.string().trim().min(1).max(200).optional(),
  // Central connector contract (package 1) + KMS/HSM template fields: the
  // template defaults must round-trip through this strict schema on save.
  imposed: z.boolean().optional(),
  pkcs11_mode: z.enum(['network_https', 'local_library']).optional(),
  key_id: z.string().trim().min(1).max(500).optional(),
  endpoint: z.string().trim().min(1).max(500).optional(),
  pagination: z.object({
    style: z.enum(['cursor', 'next_link', 'offset', 'page']).optional(),
    page_size: z.number().int().min(1).max(1000).optional(),
    cursor_field: z.string().trim().max(120).optional(),
    items_path: z.string().trim().max(200).optional(),
    next_link_path: z.string().trim().max(200).optional(),
  }).strict().optional(),
  retry: z.object({
    max_attempts: z.number().int().min(1).max(20),
    backoff_minutes: z.array(z.number().int().min(1).max(1440)).min(1).max(10),
  }).strict().optional(),
  dead_letter: z.boolean().optional(),
  outbox: z.literal('automation_event_outbox').optional(),
  delivery_log: z.literal('intfw_events').optional(),
  ...adoptedConfigShape,
}).strict();
const saveBody = z.object({
  key: keySchema,
  provider: z.string().trim().min(1).max(80),
  display_name: z.string().trim().min(1).max(200),
  enabled: z.boolean().default(false),
  auth_type: z.enum(['api_key', 'oauth2', 'webhook', 'none']).default('api_key'),
  config: configSchema.default({}),
  secret: z.string().min(8).max(4000).optional(),
  clear_secret: z.boolean().default(false),
  reason,
}).strict();
const reasonBody = z.object({ reason }).strict();
const webhookRenewBody = z.object({ reason, force: z.boolean().default(false) }).strict();
const previewBody = z.object({
  rows: z.array(z.record(z.string(), z.unknown())).min(1).max(500),
  reason,
}).strict();
const callbackBody = z.object({
  code: z.string().trim().min(1).max(4000),
  state: z.string().trim().min(1).max(500),
}).strict();

/**
 * Generic Connect framework (migration 9991): one secret vault with key
 * rotation, one OAuth 2.0 + PKCE engine and one connection test for every
 * external program. Admin activation only — the admin enters data in
 * Settings and enables; connections are OFF by default, secrets/tokens are
 * vault-encrypted and never returned, and every door is audited in the
 * database (admin.settings permission + forced RLS there).
 */
@Injectable()
export class IntegrationFrameworkService extends TickingJobService {
  private readonly itsmLog = new Logger('ItsmSync');
  constructor(
    private readonly doorSvc: DbDoorService,
    @Inject(APP_CONFIG) config: AppConfig,
    private readonly stepUp: StepUpService,
  ) { super(doorSvc.underlyingDb(), doorSvc, 'ItsmSync', config, 60_000, 'itsm_sync'); }

  /** INT-06: scheduled ServiceNow/Zendesk sync (job itsm_sync, seeded OFF until enabled). */
  protected tick(): void {
    void gated(this.doorSvc, 'itsm_sync', () => this.itsmSyncTick())
      .catch((e: unknown) => this.itsmLog.warn(`itsm_sync failed: ${e instanceof Error ? e.message : 'error'}`));
  }

  /** Claim consumer='itsm' deliveries exactly once and push each to its provider. */
  async itsmSyncTick(): Promise<{ claimed: number; sent: number; failed: number }> {
    const out = { claimed: 0, sent: 0, failed: 0 };
    const claimed = await this.door(Prisma.sql`SELECT itsm_claim(${20}::int) AS j`).catch(() => ({} as Json));
    const rows = Array.isArray(claimed.items) ? claimed.items as Json[] : [];
    for (const row of rows) {
      out.claimed += 1;
      const key = String(row.connection_key ?? 'servicenow');
      try {
        const c = await this.connectionFor(key, true);
        const cfg = (c.config as Json | null) ?? {};
        const base = String(cfg.base_url ?? '').replace(/\/$/, '');
        if (!base || c.enabled !== true) throw new Error('ITSM connection is not enabled/configured');
        const path = typeof cfg.push_path === 'string' ? cfg.push_path
          : key === 'zendesk' ? '/api/v2/tickets.json' : '/api/now/table/incident';
        const resolved = await resolveWebhookUrl(`${base}${path}`);
        if ('error' in resolved) throw new Error('ITSM endpoint refused');
        const secret = this.decrypt(key, c.secret_enc);
        const r = await requestPinnedHttpsBody(resolved.target, {
          method: 'POST', timeoutMs: 15_000, maxResponseBytes: 65_536,
          headers: { 'Content-Type': 'application/json', Accept: 'application/json',
            ...(secret ? { Authorization: `Bearer ${secret}` } : {}) },
          body: JSON.stringify(row.payload ?? {}),
        });
        if (r.status < 200 || r.status >= 300) throw new Error(`provider answered ${r.status}`);
        await this.door(Prisma.sql`SELECT itsm_record(${String(row.id)}::uuid, ${true}::boolean, ${null}::text) AS j`);
        out.sent += 1;
      } catch (e) {
        out.failed += 1;
        await this.door(Prisma.sql`SELECT itsm_record(${String(row.id)}::uuid, ${false}::boolean, ${e instanceof Error ? e.message.slice(0, 500) : 'failed'}::text) AS j`).catch(() => undefined);
      }
    }
    return out;
  }

  /** INT-06 signed inbound webhook: HMAC over nonce+body with the sealed secret; replay refused in DB. */
  async itsmWebhook(rawKey: string, body: unknown, signature: string, nonce: string): Promise<Json> {
    const key = parse(keySchema, rawKey);
    const c = await this.connectionFor(key, true);
    const secret = this.decrypt(key, c.secret_enc);
    if (!secret || !nonce || !signature) throw problems.validation([{ path: '/', code: 'invalid', message: 'Signed webhook required.' }]);
    const expected = createHmac('sha256', secret).update(`${nonce}.${JSON.stringify(body ?? {})}`).digest('hex');
    const a = Buffer.from(expected); const b = Buffer.from(signature.replace(/^sha256=/, ''));
    if (a.length !== b.length || !timingSafeEqual(a, b))
      throw problems.validation([{ path: '/', code: 'invalid', message: 'Webhook signature refused.' }]);
    return this.door(Prisma.sql`SELECT itsm_webhook_record(${key}::text, ${nonce}::text, ${JSON.stringify(body ?? {})}::jsonb) AS j`);
  }

  private vault(): KmsProvider {
    // ARC-12: the KMS provider is the one vault door (envelope encryption
    // plus encrypted Shamir 2-of-3 KEK recovery export/restore), built on
    // the one vault construction (FILE_ENC ring + legacy key family).
    return kmsProviderForConfig(this.config);
  }

  private async door(sql: Prisma.Sql): Promise<Json> {
    return (await this.doorSvc.callJSavepoint('intfw_call', sql) as Json | null) ?? {};
  }

  /** Public OAuth callback: no person, so the signed ext_verify job is the proof (4296 pattern). */
  private async doorJob(sql: Prisma.Sql): Promise<Json> {
    if (this.doorSvc.underlyingDb().inRequestTx) {
      throw new ProblemException(500, 'internal_error', { detail: 'A public integration door was called inside a request transaction.' });
    }
    return (await this.doorSvc.doorJInOwnTransaction<Json>(
      (tx) => applyContext(tx, jobContext('ext_verify')), sql,
    )) ?? {};
  }

  /** Visible failure record in its OWN transaction (99994): the refresh
   * error still throws 422 and rolls the request transaction back, so the
   * expired/failed stamp, audit and alert must commit independently. */
  private async doorOwn(sql: Prisma.Sql): Promise<Json> {
    return (await this.doorSvc.doorJInOwnTransaction<Json>(
      (tx) => applyContext(tx, jobContext('ext_verify')), sql,
    )) ?? {};
  }

  /** Every connection with its unified health verdict, plus the template catalogue. */
  async list(): Promise<Json> {
    const data = await this.door(Prisma.sql`SELECT intfw_connections_json() AS j`);
    const items = Array.isArray(data.items) ? (data.items as Json[]) : [];
    return {
      ...data,
      items: items.map((c) => ({ ...c, activation: evaluateActivation(c) })),
      templates: templateCatalogue(),
      connector_templates: CONNECTOR_TEMPLATES,
    };
  }

  /** Ready-made connection templates for the fourteen connectors (points 11-12),
   *  with the 99999 deployment/scope/smoke template for each connector kind. */
  templates(): Json {
    return { items: visibleConnectorTemplates(), activation_templates: templateCatalogue() } as unknown as Json;
  }

  private async listedConnection(key: string): Promise<Json> {
    const data = await this.list();
    const items = Array.isArray(data.items) ? (data.items as Json[]) : [];
    const found = items.find((c) => c.key === key);
    if (!found) throw problems.notFound();
    return found;
  }

  /**
   * Connector health screen data (point 11): status, last successful sync,
   * recent errors, expiry alerts, smoke-gate verdict and the audit trail,
   * in one read. Secrets and tokens are never part of it.
   */
  async health(rawKey: string): Promise<Json> {
    const key = parse(keySchema, rawKey);
    const ext = await this.extSetting(key);
    if (ext && this.extConfigured(ext)) await this.adoptExt(key, 'connector health view');
    const connection = await this.listedConnection(key);
    const register = await this.door(Prisma.sql`SELECT intfw_health_json(${key}::text) AS j`)
      .catch(() => ({} as Json));
    const eventsData = await this.events(key);
    const events = Array.isArray(eventsData.items) ? (eventsData.items as Json[]) : [];
    const lastSuccess = events.find((e) => e.status === 'ok'
      || (typeof e.event_type === 'string' && /sync.*(ok|success)|connection_tested/.test(e.event_type) && e.status !== 'failed'));
    const errors = events.filter((e) => e.status === 'failed').slice(0, 10);
    const activation = evaluateActivation(connection);
    return {
      key,
      provider: connection.provider ?? null,
      display_name: connection.display_name ?? key,
      enabled: connection.enabled === true,
      status: activation.health.status,
      activation,
      last_successful_sync_at: typeof lastSuccess?.created_at === 'string' ? lastSuccess.created_at : null,
      last_test_status: connection.last_test_status ?? null,
      last_test_at: connection.last_test_at ?? null,
      errors,
      audit_trail: events.slice(0, 50),
      subscriptions: register.subscriptions ?? [],
      register_events: register.events ?? [],
      smoke_status: connection.smoke_status ?? 'never',
      last_success_at: connection.last_success_at ?? null,
      last_error: connection.last_error ?? activation.health.last_error,
    };
  }

  events(rawKey: string) {
    const key = parse(keySchema, rawKey);
    return this.door(Prisma.sql`SELECT intfw_events_json(${key}::text) AS j`);
  }

  async save(raw: unknown): Promise<Json> {
    const parsed = parse(saveBody, raw);
    // Package 54: a ServiceNow/Zendesk connection is always template-bound
    // and smoke-gated, however it was created; no save door bypasses the
    // fresh native Test Connection (point 4).
    const b = (parsed.provider === 'servicenow' || parsed.provider === 'zendesk')
      ? { ...parsed, config: { ...parsed.config, template: parsed.provider,
          template_key: parsed.provider, smoke_gate: 'enforce' as const } }
      : parsed;
    // Smoke Test Gate (99979): a templated connector may be enabled only after
    // the gate passed on this exact configuration; changing the config after
    // a pass re-arms the gate, so a broken edit never goes live silently.
    if (b.enabled && typeof b.config.template_key === 'string') {
      const existing = await this.door(Prisma.sql`SELECT intfw_connection_for(${b.key}::text) AS j`).catch(() => ({} as Json));
      const hash = createHash('sha256').update(JSON.stringify(b.config)).digest('hex');
      const health = existing.found === true
        ? await this.door(Prisma.sql`SELECT intfw_health_json(${b.key}::text) AS j`).catch(() => ({} as Json)) : {};
      const conn = (health.connection as Json | undefined) ?? {};
      if (conn.smoke_status !== 'passed'
        || (typeof conn.smoke_config_hash === 'string' && conn.smoke_config_hash !== hash)) {
        throw problems.validation([{ path: '/enabled', code: 'invalid',
          message: 'Run the smoke test and pass the gate on this exact configuration before enabling this connector.' }]);
      }
    }
    const config = applyTemplateDefaults(b.config as Json) as typeof b.config;
    const embedded = (config as Json).hosting_mode === 'embedded';
    if (b.enabled && b.auth_type !== 'none' && !embedded && !config.base_url) {
      throw problems.validation([{ path: '/config/base_url', code: 'invalid', message: 'A base URL is required to enable this connection.' }]);
    }
    if (b.config.field_map) previewFieldMap(b.config.field_map, []);
    // Smoke Test Gate (point 12): a template/enforced connection may only be
    // saved enabled when the stored connection already passes the gate with
    // this exact configuration and credential. A new connection, a changed
    // config or a new secret must be saved, tested, then enabled (the enable
    // door runs the smoke test and activates immediately on a pass).
    if (b.enabled && (config as Json).smoke_gate === 'enforce') {
      const existing = await this.door(Prisma.sql`SELECT intfw_connection_for(${b.key}::text) AS j`);
      const listed = existing.found === true
        ? (await this.list().then((d) => (d.items as Json[]).find((c) => c.key === b.key)).catch((e: unknown) => { this.log.error(`intfw smoke-gate connection list failed for ${b.key}: ${e instanceof Error ? e.message : 'error'}`); return undefined; }))
        : undefined;
      const canonical = (v: unknown): string => (Array.isArray(v)
        ? `[${v.map(canonical).join(',')}]`
        : v && typeof v === 'object'
          ? `{${Object.keys(v as Json).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)).map((k) => `${JSON.stringify(k)}:${canonical((v as Json)[k])}`).join(',')}}`
          : JSON.stringify(v) ?? 'null');
      const unchanged = listed !== undefined && !b.secret && !b.clear_secret
        && canonical(listed.config ?? {}) === canonical(config);
      const verdict = listed ? evaluateActivation(listed) : null;
      if (!unchanged || !verdict?.smoke.passed) {
        const failed = verdict?.smoke.checks.filter((c) => c.status === 'fail').map((c) => c.detail) ?? [];
        throw problems.validation([{
          path: '/enabled', code: 'smoke_gate',
          message: 'Smoke Test Gate: save the settings, run Test Connection, then Enable. '
            + (failed.length > 0 ? failed.join(' ') : 'The connection has not passed the smoke test yet.'),
        }]);
      }
    }
    const vault = this.vault();
    const enc = b.secret ? vault.encrypt(b.key, b.secret) : null;
    const pub = { key: b.key, provider: b.provider, display_name: b.display_name, enabled: b.enabled, auth_type: b.auth_type, config };
    return this.door(Prisma.sql`SELECT intfw_connection_save(${JSON.stringify(pub)}::jsonb, ${enc}::text,
      ${enc ? vault.activeKeyId : null}::text, ${b.clear_secret}::boolean, ${b.reason}::text) AS j`);
  }

  private async connectionFor(key: string, job = false): Promise<Json> {
    const sql = Prisma.sql`SELECT intfw_connection_for(${key}::text) AS j`;
    const c = job ? await this.doorJob(sql) : await this.door(sql);
    if (c.found !== true) throw problems.notFound();
    return c;
  }

  /** Existing main connectors (4296/9619 kinds) run on this same framework: one vault, one test, no duplicate secret entry. */
  private static readonly EXT_KINDS = ['scim', 'esign', 'erp', 'jira', 'release', 'teams', 'slack', 'zoom', 'google_meet'];

  private async extSetting(key: string): Promise<Json | null> {
    if (!IntegrationFrameworkService.EXT_KINDS.includes(key)) return null;
    return this.door(Prisma.sql`SELECT ext_setting_for(${key}::text) AS j`);
  }

  /** A deleted adopted connector is disabled with config and secret wiped: nothing is left to revive. */
  private extConfigured(ext: Json | null): boolean {
    if (!ext) return false;
    const cfg = (ext.config as Json | null) ?? {};
    return ext.enabled === true
      || (typeof ext.secret_enc === 'string' && ext.secret_enc.length > 0)
      || Object.keys(cfg).length > 0;
  }

  /**
   * Adopt an ext kind into intfw_connections through the atomic DB door:
   * the door locks the ext row, preserves its whole config (all six kinds)
   * and creates the mirror only when absent (ON CONFLICT DO NOTHING), so a
   * concurrent adoption or framework save is never overwritten. Returns the
   * mirror row plus `adopted` (true only for the creating call).
   */
  private async adoptExt(key: string, reasonText: string): Promise<Json> {
    return this.door(Prisma.sql`SELECT intfw_ext_adopt(${key}::text, ${reasonText}::text) AS j`);
  }

  /** The adopted connector's own config, allowlisted (never secret material). */
  private static readonly EXT_CONFIG_KEYS = [
    'base_url', 'test_path', 'provider', 'project_key', 'system_name', 'company_code',
    'issuer', 'direction', 'conflict_policy', 'sync_interval_minutes', 'push_path',
    'channel', 'team_name', 'notify_on', 'message_format', 'tenant_id', 'client_id',
    'organizer_upn', 'team_id', 'channel_id', 'cloud', 'timezone', 'graph_enabled',
    'calendar_id', 'organizer_email', 'send_updates', 'auth_mode', 'account_id',
    'host_email', 'api_base_url', 'oauth_base_url', 'workspace_name',
    'deployment_mode', 'secret_expires_at', 'webhook_notification_url',
  ];

  private extConfig(ext: Json): Json {
    const cfg = (ext.config as Json) ?? {};
    const out: Json = { test_path: '/' };
    for (const k of IntegrationFrameworkService.EXT_CONFIG_KEYS) {
      if (cfg[k] !== undefined) out[k] = cfg[k];
    }
    return out;
  }

  /** Field-map preview for a generic connector: maps sample rows through the saved field_map,
   *  classifies previewed/rejected and writes nothing; the result carries its source connector. */
  async preview(rawKey: string, raw: unknown): Promise<Json> {
    const key = parse(keySchema, rawKey);
    const b = parse(previewBody, raw);
    const c = await this.connectionFor(key);
    const cfg = (c.config as Json | null) ?? {};
    const fieldMap = parse(z.array(fieldMapEntry).min(1).max(100), cfg.field_map ?? []);
    const result = previewFieldMap(fieldMap, b.rows);
    return {
      source: key,
      provider: typeof c.provider === 'string' ? c.provider : null,
      mode: 'preview',
      writes: 0,
      field_map: fieldMap,
      ...result,
    };
  }

  /** Rewrap the stored secret + OAuth tokens under the active vault key (rotation without re-entry). */
  async rotate(rawKey: string, raw: unknown, auth?: AuthContext): Promise<Json> {
    const key = parse(keySchema, rawKey);
    const b = parse(reasonBody, raw);
    // Admin-settings edit is enforced by this read (viewer: 403) before the
    // step-up check, so step-up never masks a permission refusal.
    await this.door(Prisma.sql`SELECT intfw_connection_for(${key}::text) AS j`);
    if (auth) await this.stepUp.require(auth);
    const ext = await this.extSetting(key);
    if (ext && typeof ext.secret_enc === 'string' && ext.secret_enc) {
      // Rotate the connector's own stored secret in place through the vault.
      const rotated = this.vault().rotate(key, ext.secret_enc);
      await this.door(Prisma.sql`SELECT ext_setting_save(${key}::text, ${ext.enabled === true}::boolean,
        ${JSON.stringify(ext.config ?? {})}::jsonb, ${rotated}::text, ${false}::boolean, ${b.reason}::text) AS j`);
      await this.adoptExt(key, b.reason);
      return this.door(Prisma.sql`SELECT intfw_secret_rotated(${key}::text, ${rotated}::text, ${null}::text,
        ${null}::text, ${this.vault().activeKeyId}::text, ${b.reason}::text) AS j`);
    }
    const c = await this.connectionFor(key);
    const vault = this.vault();
    const rewrap = (enc: unknown): string | null => {
      if (typeof enc !== 'string' || !enc) return null;
      try {
        return vault.rotate(key, enc);
      } catch {
        throw new ProblemException(500, 'internal_error', { detail: 'The stored integration secret cannot be read with the configured keys.' });
      }
    };
    return this.door(Prisma.sql`SELECT intfw_secret_rotated(${key}::text, ${rewrap(c.secret_enc)}::text,
      ${rewrap(c.oauth_access_enc)}::text, ${rewrap(c.oauth_refresh_enc)}::text,
      ${vault.activeKeyId}::text, ${b.reason}::text) AS j`);
  }

  /**
   * Clear secret button: drops the stored secret and OAuth tokens and stops
   * the connection in the same audited write. Adopted main connectors are
   * cleared in their own store too, so no copy of the secret survives.
   */
  async clearSecret(rawKey: string, raw: unknown, auth?: AuthContext): Promise<Json> {
    const key = parse(keySchema, rawKey);
    const b = parse(reasonBody, raw);
    return this.stopOrClear(key, b.reason, true, auth);
  }

  /**
   * Delete connection button: removes the connection row with its config,
   * secret and OAuth tokens in one audited write (linked inbound sources are
   * disabled in the same door, so no webhook key stays live). An adopted
   * main connector is disabled with its config and secret wiped in its own
   * store first, so no copy survives and nothing can revive it; deleting an
   * already deleted connection is a plain 404.
   */
  async deleteConnection(rawKey: string, raw: unknown, auth?: AuthContext): Promise<Json> {
    const key = parse(keySchema, rawKey);
    const b = parse(reasonBody, raw);
    const ext = await this.extSetting(key);
    const found = await this.door(Prisma.sql`SELECT intfw_connection_for(${key}::text) AS j`);
    if (found.found !== true && !this.extConfigured(ext)) throw problems.notFound();
    // Destructive: step-up where it is needed (point 11), after permission.
    if (auth) await this.stepUp.require(auth);
    if (ext && this.extConfigured(ext)) {
      await this.door(Prisma.sql`SELECT ext_setting_save(${key}::text, ${false}::boolean,
        ${JSON.stringify({})}::jsonb, ${null}::text, ${true}::boolean, ${b.reason}::text) AS j`);
    }
    if (found.found !== true) return { key, deleted: true };
    // Package 54 point 5: deleting the connection deletes its ticket links
    // in the same audited flow; local support tickets stay as history.
    let links: Json | null = null;
    if (found.provider === 'servicenow' || found.provider === 'zendesk') {
      links = await this.door(Prisma.sql`SELECT itsm_links_delete(${String(found.provider)}::text, ${b.reason}::text) AS j`);
    }
    const deleted = await this.door(Prisma.sql`SELECT intfw_connection_delete(${key}::text, ${b.reason}::text) AS j`);
    return links ? { ...deleted, itsm_links: links } : deleted;
  }

  /** Stop button: disables the connection (and an adopted connector) at once; the secret stays stored. */
  async disable(rawKey: string, raw: unknown): Promise<Json> {
    const key = parse(keySchema, rawKey);
    const b = parse(reasonBody, raw);
    const out = await this.stopOrClear(key, b.reason, false);
    const loop = await this.door(Prisma.sql`SELECT connector_loop_activate(${key}::text, ${false}::boolean, ${b.reason}::text) AS j`).catch((e: unknown) => { this.log.error(`connector loop deactivate failed for ${key}: ${e instanceof Error ? e.message : 'error'}`); return null; });
    return { ...out, loop };
  }

  private async stopOrClear(key: string, reasonText: string, clear: boolean, auth?: AuthContext): Promise<Json> {
    const ext = await this.extSetting(key);
    const found = await this.door(Prisma.sql`SELECT intfw_connection_for(${key}::text) AS j`);
    if (found.found !== true && !this.extConfigured(ext)) throw problems.notFound();
    // Clearing the sealed secret is destructive: step-up (point 11).
    if (clear && auth) await this.stepUp.require(auth);
    if (ext && this.extConfigured(ext)) {
      await this.door(Prisma.sql`SELECT ext_setting_save(${key}::text, ${false}::boolean,
        ${JSON.stringify(ext.config ?? {})}::jsonb, ${null}::text, ${clear}::boolean, ${reasonText}::text) AS j`);
    }
    if (found.found !== true) {
      // Adopted connector with no framework row yet: the atomic door creates
      // the mirror from the already stopped/cleared ext row, config preserved.
      const adopted = await this.adoptExt(key, reasonText);
      if (adopted.adopted === true) return adopted;
      // A concurrent adoption created it first: fall through and stop that row.
      const raced = await this.door(Prisma.sql`SELECT intfw_connection_for(${key}::text) AS j`);
      if (raced.found !== true) return adopted;
      return this.door(Prisma.sql`SELECT intfw_connection_save(
        ${JSON.stringify({
          key, provider: raced.provider, display_name: raced.display_name ?? key, enabled: false,
          auth_type: raced.auth_type, config: raced.config ?? {},
        })}::jsonb,
        ${null}::text, ${null}::text, ${clear}::boolean, ${reasonText}::text) AS j`);
    }
    const c = found;
    return this.door(Prisma.sql`SELECT intfw_connection_save(
      ${JSON.stringify({
        key, provider: c.provider, display_name: c.display_name ?? key, enabled: false,
        auth_type: c.auth_type, config: c.config ?? {},
      })}::jsonb,
      ${null}::text, ${null}::text, ${clear}::boolean, ${reasonText}::text) AS j`);
  }

  private oauthConfig(c: Json): OAuthProviderConfig {
    const cfg = (c.config as Json) ?? {};
    const str = (k: string) => (typeof cfg[k] === 'string' ? (cfg[k] as string) : '');
    if (!str('client_id') || !str('authorize_url') || !str('token_url') || !str('redirect_uri')) {
      throw problems.validation([{ path: '/config', code: 'invalid', message: 'OAuth client id, authorize/token/redirect URLs are required.' }]);
    }
    return {
      authorizeUrl: str('authorize_url'), tokenUrl: str('token_url'), clientId: str('client_id'),
      scopes: Array.isArray(cfg.scopes) ? cfg.scopes.filter((s): s is string => typeof s === 'string') : [],
      redirectUri: str('redirect_uri'),
    };
  }

  private decrypt(key: string, enc: unknown): string | null {
    if (typeof enc !== 'string' || !enc) return null;
    try {
      return this.vault().decrypt(key, enc);
    } catch {
      throw new ProblemException(500, 'internal_error', { detail: 'The stored integration secret cannot be read with the configured keys.' });
    }
  }

  private async oauthConnection(rawKey: string, raw: unknown): Promise<{ key: string; reason: string; c: Json; cfg: OAuthProviderConfig }> {
    const key = parse(keySchema, rawKey);
    const b = parse(reasonBody, raw);
    const c = await this.connectionFor(key);
    if (c.enabled !== true || c.auth_type !== 'oauth2') {
      throw problems.validation([{ path: '/auth_type', code: 'invalid', message: 'Enable this OAuth connection in Settings first.' }]);
    }
    return { key, reason: b.reason, c, cfg: this.oauthConfig(c) };
  }

  /** Start OAuth: returns the provider authorize URL; state is single-use and expires in 10 minutes. */
  async oauthStart(rawKey: string, raw: unknown): Promise<Json> {
    const { key, reason, cfg } = await this.oauthConnection(rawKey, raw);
    const { verifier, challenge } = newPkce();
    const { state, stateHash } = newState();
    await this.door(Prisma.sql`SELECT intfw_oauth_state_save(${key}::text, ${stateHash}::text,
      ${this.vault().encrypt(key, verifier)}::text, ${cfg.redirectUri}::text, ${reason}::text) AS j`);
    return { key, authorize_url: authorizeUrl(cfg, state, challenge), expires_in_seconds: 600 };
  }

  /** OAuth callback (public): consumes the state once, exchanges the code, vault-stores the tokens. */
  async oauthCallback(raw: unknown): Promise<Json> {
    const b = parse(callbackBody, raw);
    const s = await this.doorJob(Prisma.sql`SELECT intfw_oauth_state_consume(${hashState(b.state)}::text) AS j`);
    const key = String(s.key);
    const c = await this.connectionFor(key, true);
    const cfg = this.oauthConfig(c);
    const clientSecret = this.decrypt(key, c.secret_enc);
    const verifier = this.decrypt(key, s.code_verifier_enc);
    if (!clientSecret || !verifier) {
      throw new ProblemException(500, 'internal_error', { detail: 'The OAuth client secret is not stored.' });
    }
    let tokens;
    try {
      tokens = await exchangeCode(cfg, clientSecret, b.code, verifier);
    } catch (e) {
      if (e instanceof OAuthError) throw problems.validation([{ path: '/code', code: 'invalid', message: e.message }]);
      throw e;
    }
    const vault = this.vault();
    return this.doorJob(Prisma.sql`SELECT intfw_oauth_tokens_save(${key}::text,
      ${vault.encrypt(key, tokens.accessToken)}::text,
      ${tokens.refreshToken ? vault.encrypt(key, tokens.refreshToken) : null}::text,
      ${tokens.expiresAt}::timestamptz, ${tokens.scope}::text, ${'oauth connect'}::text,
      ${tokens.refreshExpiresAt}::timestamptz) AS j`);
  }

  /**
   * Browser GET callback: only code/state are read (error/next/return_to are
   * ignored), the outcome is a plain boolean for the fixed redirect, and no
   * code, state or secret ever reaches the redirect or an error page.
   */
  async oauthCallbackRedirect(raw: unknown): Promise<boolean> {
    const q = (raw && typeof raw === 'object' ? raw : {}) as Json;
    if (typeof q.error === 'string' && q.error) return false;
    if (typeof q.code !== 'string' || !q.code || typeof q.state !== 'string' || !q.state) return false;
    try {
      await this.oauthCallback({ code: q.code, state: q.state });
      return true;
    } catch {
      return false;
    }
  }

  /** Refresh an expired/expiring OAuth access token before use; wrong/expired refresh token is a clean failure. */
  async oauthRefresh(rawKey: string, raw: unknown): Promise<Json> {
    const { key, reason, c, cfg } = await this.oauthConnection(rawKey, raw);
    return this.oauthRefreshWith(key, reason, c, cfg, false);
  }

  /** The one OAuth refresh engine: manual and automatic refresh record
   * failures, circuit outcomes and saved tokens the same way; only the
   * door that carries the success writes differs (request vs job). */
  private async oauthRefreshWith(
    key: string, reason: string, c: Json, cfg: OAuthProviderConfig, jobDoor: boolean,
  ): Promise<Json> {
    const clientSecret = this.decrypt(key, c.secret_enc);
    const refresh = this.decrypt(key, c.oauth_refresh_enc);
    const circuitCfg = circuitSettings(((c.config as Json | null) ?? {}).circuit_breaker);
    if (!clientSecret || !refresh) {
      // Visible, never silent (99994): recorded + audited + alerted.
      await this.doorOwn(Prisma.sql`SELECT intfw_oauth_refresh_failed(${key}::text, 'expired'::text,
        ${'No refresh token is stored; reconnect this connection.'}::text, ${reason}::text) AS j`).catch(() => undefined);
      throw problems.validation([{ path: '/oauth', code: 'invalid', message: 'No refresh token is stored; reconnect this connection.' }]);
    }
    let tokens;
    try {
      tokens = await refreshTokens(cfg, clientSecret, refresh);
    } catch (e) {
      if (e instanceof OAuthError) {
        const status = e.failure === 'invalid_grant' ? 'expired' : 'failed';
        await this.doorOwn(Prisma.sql`SELECT intfw_oauth_refresh_failed(${key}::text, ${status}::text,
          ${e.message}::text, ${reason}::text) AS j`).catch(() => undefined);
        await this.doorOwn(Prisma.sql`SELECT integration_circuit_record(${'intfw:' + key}::text,
          ${JSON.stringify(circuitCfg)}::jsonb, ${false}::boolean, ${e.message}::text) AS j`).catch(() => undefined);
        throw problems.validation([{ path: '/oauth', code: 'invalid', message: e.message }]);
      }
      throw e;
    }
    const record = Prisma.sql`SELECT integration_circuit_record(${'intfw:' + key}::text,
      ${JSON.stringify(circuitCfg)}::jsonb, ${true}::boolean, ${null}::text) AS j`;
    await (jobDoor ? this.doorOwn(record) : this.door(record)).catch(() => undefined);
    const vault = this.vault();
    const save = Prisma.sql`SELECT intfw_oauth_tokens_save(${key}::text,
      ${vault.encrypt(key, tokens.accessToken)}::text,
      ${tokens.refreshToken ? vault.encrypt(key, tokens.refreshToken) : null}::text,
      ${tokens.expiresAt}::timestamptz, ${tokens.scope}::text, ${reason}::text,
      ${tokens.refreshExpiresAt}::timestamptz) AS j`;
    return jobDoor ? this.doorJob(save) : this.door(save);
  }

  /** Apply a template: create/update the connection with template defaults
   *  merged under the admin's values, disabled until the smoke gate passes. */
  async applyTemplate(rawKey: string, raw: unknown): Promise<Json> {
    const key = parse(keySchema, rawKey);
    const b = parse(z.object({
      template_key: z.string().trim().min(1).max(60),
      deployment_mode: z.enum(['cloud', 'embedded', 'self_hosted']).optional(),
      config: configSchema.default({}),
      secret: z.string().min(8).max(4000).optional(),
      reason,
    }).strict(), raw);
    const template = connectorTemplate(b.template_key);
    if (!template) throw problems.notFound();
    const mode = b.deployment_mode ?? template.deployment_modes[0]!;
    if (!template.deployment_modes.includes(mode)) {
      throw problems.validation([{ path: '/deployment_mode', code: 'invalid',
        message: `${template.display_name} does not support ${mode} deployment.` }]);
    }
    return this.save({
      key, provider: template.provider, display_name: template.display_name,
      enabled: false, auth_type: template.auth_type,
      config: { ...template.config_defaults, scopes: template.scopes.map((s) => s.name),
        ...b.config, template_key: template.key,
        template: ({ teams: 'microsoft-teams', google_meet: 'google-meet' } as Record<string, string>)[template.key] ?? template.key.replace(/_/g, '-'),
        deployment_mode: mode, hosting_mode: mode, smoke_gate: 'enforce' },
      ...(b.secret ? { secret: b.secret } : {}),
      reason: b.reason,
    });
  }


  // ---- ServiceNow / Zendesk (package 54): native ticket sync in-framework ----
  private async itsmConnection(rawKey: string, requireEnabled = true): Promise<{ key: string; cfg: ItsmConfig; secret: string }> {
    const key = parse(keySchema, rawKey);
    const c = await this.connectionFor(key);
    const provider = typeof c.provider === 'string' ? c.provider : key;
    let cfg: ItsmConfig;
    try {
      cfg = normaliseItsmConfig(provider, (c.config as Json | null) ?? {});
    } catch (e) {
      throw problems.validation([{ path: '/config', code: 'invalid',
        message: e instanceof Error ? e.message : 'Invalid ITSM configuration.' }]);
    }
    const secret = this.decrypt(key, c.secret_enc) ?? '';
    if (!secret) {
      throw problems.validation([{ path: '/secret', code: 'required',
        message: 'Enter the sealed secret in Settings before syncing.' }]);
    }
    if (requireEnabled && c.enabled !== true) {
      throw problems.validation([{ path: '/enabled', code: 'invalid',
        message: 'This connection is OFF. Test it and enable it in Settings first.' }]);
    }
    if (requireEnabled) {
      // Point 4 on every use door (sync/push): enabled alone never suffices;
      // a fresh successful native test bound to this config fingerprint is
      // required, so a config/secret change re-arms the gate.
      const listed = await this.listedConnection(key);
      const maxAge = typeof (c.config as Json | null)?.smoke_max_age_hours === 'number'
        ? Number((c.config as Json).smoke_max_age_hours) : 24;
      const gate = itsmTestGate(cfg, secret, listed, new Date(), maxAge);
      if (!gate.ok) {
        throw problems.validation([{ path: '/enabled', code: 'smoke_gate', message: gate.detail }]);
      }
    }
    return { key, cfg, secret };
  }

  private async itsmCall(cfg: ItsmConfig, secret: string,
    action: 'test' | 'list' | 'create' | 'update' | 'close',
    opts: Parameters<typeof buildItsmRequest>[3],
    record?: { key: string; reason: string }): Promise<Json> {
    const req = buildItsmRequest(cfg, secret, action, opts);
    let lastError = '';
    for (let attempt = 1; attempt <= 3; attempt++) {
      const resolved = await resolveWebhookUrl(req.url);
      if ('error' in resolved) {
        throw problems.validation([{ path: '/config/base_url', code: 'invalid',
          message: `The provider address was refused: ${resolved.error}.` }]);
      }
      try {
        const res = await requestPinnedHttpsBody(resolved.target, {
          method: req.method, headers: req.headers, body: req.body,
          timeoutMs: 20_000, maxResponseBytes: 4 * 1024 * 1024,
        });
        if (res.status >= 200 && res.status < 300) {
          try { return JSON.parse(res.body.toString('utf8')) as Json; } catch { return {}; }
        }
        lastError = `http_${res.status}`;
        if (res.status < 500 && res.status !== 429) break;
      } catch {
        lastError = 'unreachable';
      }
      if (attempt < 3) await new Promise((r) => setTimeout(r, attempt * 500));
    }
    // Dead-letter: the failed delivery is recorded (audit + outbox) with its
    // idempotency key, never the secret or payload, so it stays visible and
    // retryable instead of vanishing.
    if (record) {
      await this.door(Prisma.sql`SELECT itsm_delivery_record(${cfg.provider}::text,
        ${action}::text, ${opts.external_id ?? ''}::text, 'failed'::text,
        ${lastError}::text, ${itsmDeliveryKey(cfg.provider, action, opts.external_id ?? '')}::text,
        ${record.reason}::text) AS j`).catch((err: unknown) => { console.warn('[p1] integration-framework.service.ts operation failed:', err instanceof Error ? err.name : 'unknown'); return undefined; });
    }
    throw new ProblemException(422, 'validation_failed',
      { detail: `${cfg.provider} refused the ${action} request (${lastError}); nothing was applied.` });
  }

  /**
   * Inbound sync: page through every provider ticket (no 100 cap), map
   * fields incl. custom fields, and apply each to the linked local support
   * ticket through itsm_link_apply (dedupe provider+external_id, synced
   * close, conflict policy honoured, audited, outbox event).
   */
  async itsmSync(rawKey: string, raw: unknown): Promise<Json> {
    const b = parse(reasonBody, raw);
    const { key, cfg, secret } = await this.itsmConnection(rawKey);
    if (cfg.direction === 'outbound') {
      throw problems.validation([{ path: '/config/direction', code: 'invalid',
        message: 'This connection is outbound-only; inbound sync is off.' }]);
    }
    let offset = 0; let cursor: string | undefined;
    let applied = 0; let skipped = 0; let pages = 0;
    for (;;) {
      const payload = await this.itsmCall(cfg, secret, 'list', { offset, cursor }, { key, reason: b.reason });
      const page = parseItsmPage(cfg.provider, payload, cfg.page_size, offset);
      pages += 1;
      for (const ticket of page.items) {
        let custom: Record<string, unknown>;
        try {
          custom = mapItsmInbound(cfg, ticket).custom;
        } catch { skipped += 1; continue; }
        const link = await this.door(Prisma.sql`SELECT itsm_link_lookup(${cfg.provider}::text,
          ${ticket.external_id}::text) AS j`).catch(() => ({} as Json));
        const decision = itsmConflictDecision(cfg.conflict_policy,
          typeof link.ticket_updated_at === 'string' ? link.ticket_updated_at : null,
          typeof ticket.raw.sys_updated_on === 'string' ? ticket.raw.sys_updated_on
            : typeof ticket.raw.updated_at === 'string' ? ticket.raw.updated_at : null);
        if (decision === 'keep_local') { skipped += 1; continue; }
        await this.door(Prisma.sql`SELECT itsm_link_apply(${cfg.provider}::text,
          ${ticket.external_id}::text, ${ticket.title}::text, ${ticket.body}::text,
          ${ticket.state}::text, ${ticket.priority}::text,
          ${JSON.stringify(custom)}::jsonb, ${decision}::text, ${b.reason}::text) AS j`);
        applied += 1;
      }
      if (page.next_offset !== null) { offset = page.next_offset; continue; }
      if (page.next_cursor) { cursor = page.next_cursor; continue; }
      break;
    }
    await this.door(Prisma.sql`SELECT itsm_delivery_record(${cfg.provider}::text,
      'sync'::text, ''::text, 'ok'::text,
      ${`pages=${pages} applied=${applied} skipped=${skipped}`}::text,
      ${itsmDeliveryKey(cfg.provider, 'sync', itsmFingerprint(cfg, secret))}::text,
      ${b.reason}::text) AS j`);
    return { provider: cfg.provider, pages, applied, skipped,
      config_fingerprint: itsmFingerprint(cfg, secret) };
  }

  /** Outbound: create/update/close the provider ticket for a local ticket. */
  async itsmPush(rawKey: string, raw: unknown): Promise<Json> {
    const b = parse(z.object({
      action: z.enum(['create', 'update', 'close']),
      external_id: z.string().trim().max(200).optional(),
      title: z.string().trim().min(1).max(300).optional(),
      body: z.string().trim().max(20000).optional(),
      custom: z.record(z.string().regex(/^[a-z][a-z0-9_.-]{0,119}$/),
        z.union([z.string().max(2000), z.number(), z.boolean()])).optional(),
      reason,
    }).strict(), raw);
    const { key, cfg, secret } = await this.itsmConnection(rawKey);
    if (cfg.direction === 'inbound') {
      throw problems.validation([{ path: '/config/direction', code: 'invalid',
        message: 'This connection is inbound-only; outbound push is off.' }]);
    }
    if (b.action !== 'create' && !b.external_id) {
      throw problems.validation([{ path: '/external_id', code: 'required',
        message: 'external_id is required to update or close.' }]);
    }
    const out = await this.itsmCall(cfg, secret, b.action,
      { external_id: b.external_id, title: b.title, body: b.body, custom: b.custom },
      { key, reason: b.reason });
    const result = (out.result as Json | undefined) ?? (out.ticket as Json | undefined) ?? out;
    const externalId = String(result.sys_id ?? result.id ?? b.external_id ?? '');
    const state = b.action === 'close' ? 'closed' : 'in_progress';
    // Link + delivery log for every outbound operation: the link is
    // recorded on the local support ticket itself (dedupe on
    // provider+external_id, audit + automation_event_outbox only).
    if (externalId) {
      await this.door(Prisma.sql`SELECT itsm_link_record(${cfg.provider}::text,
        ${externalId}::text, ${state}::text, ${b.title ?? ''}::text,
        ${b.body ?? ''}::text, ${JSON.stringify(b.custom ?? {})}::jsonb,
        ${b.reason}::text) AS j`);
    }
    await this.door(Prisma.sql`SELECT itsm_delivery_record(${cfg.provider}::text,
      ${b.action}::text, ${externalId}::text, 'ok'::text, ''::text,
      ${itsmDeliveryKey(cfg.provider, b.action, externalId)}::text,
      ${b.reason}::text) AS j`);
    return { provider: cfg.provider, action: b.action, external_id: externalId,
      config_fingerprint: itsmFingerprint(cfg, secret) };
  }

  /** Full delete of this provider's ticket links (config/secret delete is the framework door). */
  async itsmDeleteLinks(rawKey: string, raw: unknown): Promise<Json> {
    const b = parse(reasonBody, raw);
    const key = parse(keySchema, rawKey);
    const c = await this.connectionFor(key);
    const provider = typeof c.provider === 'string' ? c.provider : key;
    return this.door(Prisma.sql`SELECT itsm_links_delete(${provider}::text, ${b.reason}::text) AS j`);
  }

  /** All webhook subscriptions with expiry (renewal watch). */
  subscriptions(): Promise<Json> {
    return this.door(Prisma.sql`SELECT intfw_subscriptions_json() AS j`);
  }

  /** Expiry watch: alert admins about secrets/tokens/subscriptions expiring. */
  async expiryCheck(raw: unknown): Promise<Json> {
    const b = parse(reasonBody, raw);
    return this.door(Prisma.sql`SELECT intfw_expiry_check(${b.reason}::text) AS j`);
  }

  /**
   * Smoke Test Gate (99979): template completeness + the real connection test
   * + expiry state, evaluated against every check the template requires and
   * recorded with the config hash it proved. Activation requires a pass.
   */
  async smoke(rawKey: string, raw: unknown): Promise<Json> {
    const key = parse(keySchema, rawKey);
    const b = parse(reasonBody, raw);
    const ext = await this.extSetting(key);
    if (ext && this.extConfigured(ext)) await this.adoptExt(key, b.reason);
    const c = await this.connectionFor(key);
    const cfg = (c.config as Json | null) ?? {};
    const template = connectorTemplate(typeof cfg.template_key === 'string' ? cfg.template_key : key)
      ?? connectorTemplate(key);
    const checks: SmokeCheck[] = [];
    if (template) {
      const secretNames = typeof c.secret_enc === 'string' && c.secret_enc ? template.secret_fields : [];
      const missing = templateMissing(template, cfg, secretNames);
      checks.push({ name: 'settings_complete', ok: missing.length === 0,
        detail: missing.join(', ') || 'complete' });
    }
    const test = await this.test(key, { reason: b.reason });
    checks.push({ name: 'connection', ok: test.status === 'ok',
      detail: String(test.detail ?? test.status ?? '') });
    if (template?.smoke_checks.includes('oauth_token')) {
      checks.push({ name: 'oauth_token', ok: test.status === 'ok',
        detail: test.status === 'ok' ? 'provider accepted the credential' : String(test.detail ?? '') });
    }
    const expiry = expiryState(typeof cfg.secret_expires_at === 'string' ? cfg.secret_expires_at : null);
    checks.push({ name: 'expiry', ok: expiry !== 'expired', detail: expiry });
    const gate = template
      ? evaluateSmokeGate(template, checks.filter((x) => x.name !== 'expiry'))
      : { ok: checks.every((x) => x.ok), checks, missing_checks: [] as string[], failed_checks: checks.filter((x) => !x.ok).map((x) => x.name) };
    const ok = gate.ok && expiry !== 'expired';
    const hash = createHash('sha256').update(JSON.stringify(cfg)).digest('hex');
    const recorded = await this.door(Prisma.sql`SELECT intfw_smoke_record(${key}::text,
      ${ok}::boolean, ${JSON.stringify({ checks, missing_checks: gate.missing_checks,
        failed_checks: gate.failed_checks, expiry,
        summary: ok ? 'smoke gate passed' : `failed: ${[...gate.failed_checks, ...gate.missing_checks].join(', ')}` })}::jsonb,
      ${hash}::text, ${b.reason}::text) AS j`);
    return { ok, checks, missing_checks: gate.missing_checks,
      failed_checks: gate.failed_checks, expiry, connection: recorded };
  }

  /** A healthy connector proves itself: refresh pmo_connectors.last_seen_at
   * so the Control Tower never calls a working connector stale. Best-effort. */
  private async touchConnectorSeen(key: string): Promise<void> {
    const seenKey = pmoConnectorSeenKey(key);
    if (!seenKey) return;
    await this.door(Prisma.sql`SELECT pmo_connector_seen(${seenKey}::text) AS j`).catch(() => undefined);
  }

  /** Generic connection test: probes the configured endpoint with the stored credential and records the outcome. */
  async test(rawKey: string, raw: unknown): Promise<Json> {
    const key = parse(keySchema, rawKey);
    const b = parse(reasonBody, raw);
    // AUTO-01: an expiring OAuth token is refreshed before use, never sent
    // stale; a failed refresh is recorded by oauthRefresh itself.
    await this.refreshIfDue(key, b.reason).catch(() => undefined);
    let c: Json;
    const ext = await this.extSetting(key);
    if (ext && this.extConfigured(ext)) {
      await this.adoptExt(key, b.reason);
      c = await this.connectionFor(key);
      // The ext row is the adopted connector's source of truth: probe its
      // current config/credential even when the mirror predates a config edit.
      c = {
        ...c,
        auth_type: typeof ext.secret_enc === 'string' && ext.secret_enc ? 'api_key' : c.auth_type,
        config: { ...((c.config as Json) ?? {}), ...this.extConfig(ext) },
      };
      // Teams stores the webhook URL inside the secret envelope; probe it without presenting a credential.
      const secret = this.decrypt(key, ext.secret_enc);
      let webhookUrl = '';
      try { webhookUrl = String((JSON.parse(secret ?? '{}') as Json).webhook_url ?? ''); } catch { /* not a Teams envelope: probe the configured endpoint instead */ }
      if (webhookUrl) {
        const u = new URL(webhookUrl);
        c = { ...c, auth_type: 'none', config: { base_url: u.origin, test_path: u.pathname } };
      }
    } else {
      c = await this.connectionFor(key);
    }
    const cfg = (c.config as Json) ?? {};
    const authType = (typeof c.auth_type === 'string' ? c.auth_type : 'api_key') as 'api_key' | 'oauth2' | 'webhook' | 'none';
    const template = templateById(cfg.template) ?? templateForProvider(c.provider);
    // Package 54: ServiceNow/Zendesk test speaks the provider's own ticket
    // API (Table API / users-me) with the sealed secret, before activation;
    // the generic endpoint probe would not prove the native credentials.
    if (c.provider === 'servicenow' || c.provider === 'zendesk') {
      const started = Date.now();
      try {
        const { cfg: itsmCfg, secret } = await this.itsmConnection(key, false);
        await this.itsmCall(itsmCfg, secret, 'test', {});
        const detail = `${itsmCfg.provider} accepted the sealed credential (native test, fingerprint ${itsmFingerprint(itsmCfg, secret)}).`;
        const saved = await this.door(Prisma.sql`SELECT intfw_test_record(${key}::text, 'ok'::text,
          ${detail}::text, ${b.reason}::text) AS j`);
        await this.touchConnectorSeen(key);
        return { status: 'ok', httpStatus: 200, latencyMs: Date.now() - started,
          detail, checkedAt: new Date().toISOString(), connection: saved };
      } catch (e) {
        const detail = e instanceof Error ? e.message : 'Native ITSM test failed.';
        const saved = await this.door(Prisma.sql`SELECT intfw_test_record(${key}::text, 'unreachable'::text,
          ${detail.slice(0, 500)}::text, ${b.reason}::text) AS j`);
        return { status: 'unreachable', httpStatus: null, latencyMs: Date.now() - started,
          detail, checkedAt: new Date().toISOString(), connection: saved };
      }
    }
    // Embedded / credential-free connectors test internally: ready means the
    // settings are stored; there is no external endpoint to probe.
    if (cfg.hosting_mode === 'embedded' || (authType === 'none' && !cfg.base_url)) {
      const saved = await this.door(Prisma.sql`SELECT intfw_test_record(${key}::text, 'ok'::text,
        ${'Embedded connector is configured and ready.'}::text, ${b.reason}::text) AS j`);
      return { status: 'ok', httpStatus: null, latencyMs: 0,
        detail: 'Embedded connector is configured and ready.',
        checkedAt: new Date().toISOString(), connection: saved };
    }
    const expiresAt = typeof c.oauth_expires_at === 'string' ? new Date(c.oauth_expires_at) : null;
    const credential = authType === 'oauth2' ? this.decrypt(key, c.oauth_access_enc) : this.decrypt(key, c.secret_enc);
    const circuitCfg = circuitSettings(cfg.circuit_breaker);
    const gate = await this.door(Prisma.sql`SELECT integration_circuit_allow(${'intfw:' + key}::text,
      ${JSON.stringify(circuitCfg)}::jsonb) AS j`).catch(() => ({ allowed: true } as Json));
    if (gate.allowed !== true) {
      const saved = await this.door(Prisma.sql`SELECT intfw_test_record(${key}::text, 'unreachable'::text,
        ${'Circuit breaker open; retry after ' + String(gate.retry_after_seconds ?? 60) + 's.'}::text, ${b.reason}::text) AS j`);
      return { status: 'unreachable', httpStatus: null, latencyMs: 0,
        detail: 'Circuit breaker open; retry after ' + String(gate.retry_after_seconds ?? 60) + 's.',
        checkedAt: new Date().toISOString(), circuit: gate, connection: saved };
    }
    // Test Connection speaks the provider's own protocol: the template's
    // identity probe (path, method, auth header) unless the admin overrode it.
    const result = await runConnectionTest({
      baseUrl: typeof cfg.base_url === 'string' && cfg.base_url ? cfg.base_url : (template?.baseUrl ?? ''),
      testPath: typeof cfg.test_path === 'string' && cfg.test_path !== '/' ? cfg.test_path : (template?.testPath ?? '/'),
      authType,
      credential,
      authHeader: typeof cfg.auth_header === 'string' ? cfg.auth_header : (template?.authHeader ?? undefined),
      method: template?.testMethod ?? 'GET',
      credentialExpiresAt: authType === 'oauth2' && tokenExpired(expiresAt, new Date(), 0) ? expiresAt : null,
    });
    await this.door(Prisma.sql`SELECT integration_circuit_record(${'intfw:' + key}::text,
      ${JSON.stringify(circuitCfg)}::jsonb, ${result.status === 'ok'}::boolean,
      ${result.status === 'ok' ? null : result.detail}::text) AS j`).catch(() => undefined);
    const saved = await this.door(Prisma.sql`SELECT intfw_test_record(${key}::text, ${result.status}::text,
      ${result.detail}::text, ${b.reason}::text) AS j`);
    if (result.status === 'ok') await this.touchConnectorSeen(key);
    return { ...result, connection: saved };
  }

  /**
   * Smoke Test Gate run (point 12): a real Test Connection plus automatic
   * scope/permission, expiry and webhook-subscription checks. A due webhook
   * subscription is registered/renewed automatically when auto-renew is on.
   * Returns the gate verdict; nothing is enabled here.
   */
  async smokeTest(rawKey: string, raw: unknown): Promise<Json> {
    const key = parse(keySchema, rawKey);
    const b = parse(reasonBody, raw);
    const before = await this.listedConnection(key);
    const cfg = (before.config as Json | null) ?? {};
    const oauthPending = before.auth_type === 'oauth2' && before.oauth_connected !== true;
    let test: Json | null = null;
    if (!oauthPending) {
      test = await this.test(key, { reason: b.reason });
    }
    let webhook: Json | null = null;
    const template = templateById(cfg.template) ?? templateForProvider(before.provider);
    if (webhookRenewalDue(cfg, template, new Date())
      && (cfg.webhook as Json | undefined)?.auto_renew !== false
      && template?.webhook?.registerPath) {
      webhook = await this.webhookRenew(key, { reason: b.reason, force: false })
        .catch((e: unknown) => ({ renewed: false, detail: e instanceof Error ? e.message : 'Webhook renewal failed.' }));
    }
    const connection = await this.listedConnection(key);
    const activation = evaluateActivation(connection);
    return {
      key, passed: activation.smoke.passed, smoke: activation.smoke,
      scopes: activation.scopes, expiry_alerts: activation.expiry_alerts,
      webhook: webhook ?? activation.webhook, health: activation.health,
      test, connection,
    };
  }

  /** INT-13: public address from Settings (env is fallback only); lists provider redirect/webhook URLs. */
  async publicUrl(): Promise<Json> {
    return this.door(Prisma.sql`SELECT system_public_url_json() AS j`);
  }
  async setPublicUrl(raw: unknown): Promise<Json> {
    const b = parse(z.object({ url: z.string().trim().url().max(500), reason }).strict(), raw);
    let origin = b.url; while (origin.endsWith('/')) origin = origin.slice(0, -1);
    if (!/^https:\/\/[^/\s]+$/.test(origin)) {
      throw problems.validation([{ path: '/url', code: 'invalid', message: 'An https origin without a path is required.' }]);
    }
    // INT-13: declared in settings_registry (202612311106) and written through
    // the one settings engine door, never a per-key admin_set_* door.
    await this.door(Prisma.sql`SELECT admin_save_setting('system.public_url'::text, 'global'::text,
      NULL::text, NULL::uuid, NULL::text, ${JSON.stringify(origin)}::jsonb, ${b.reason}::text, NULL::int) AS j`);
    return this.publicUrl();
  }

  /** INT-11: run acceptance proofs and record them as system state (stale on config change). */
  async acceptanceRun(rawKey: string, raw: unknown): Promise<Json> {
    const key = parse(keySchema, rawKey);
    const b = parse(reasonBody, raw);
    const test = await this.test(key, { reason: b.reason });
    const health = await this.health(key);
    const proofs = [
      { proof: 'wrong_key_rejected', ok: false, detail: 'requires a live wrong-key run against the provider; not claimed' },
      { proof: 'right_key_accepted', ok: test.status === 'ok', detail: String(test.detail ?? test.status ?? '') },
      { proof: 'heartbeat', ok: health != null, detail: String((health as Json).status ?? 'seen') },
    ];
    return this.door(Prisma.sql`SELECT connector_acceptance_record(${key}::text, ${JSON.stringify(proofs)}::jsonb, ${b.reason}::text) AS j`);
  }

  /**
   * Enable door (points 11-12): runs the Smoke Test Gate and, only on a
   * pass, enables immediately from the database — no restart, no .env edit,
   * no code change. A failed gate is a plain 422 naming every failed check.
   */
  async enable(rawKey: string, raw: unknown): Promise<Json> {
    const key = parse(keySchema, rawKey);
    const b = parse(reasonBody, raw);
    const smoke = await this.smokeTest(key, { reason: b.reason });
    if (smoke.passed !== true) {
      const checks = (smoke.smoke as Json).checks as { status: string; detail: string }[];
      throw problems.validation([{
        path: '/enabled', code: 'smoke_gate',
        message: 'Smoke Test Gate failed: '
          + checks.filter((c) => c.status === 'fail').map((c) => c.detail).join(' '),
      }]);
    }
    const connection = await this.listedConnection(key);
    const ext = await this.extSetting(key);
    if (ext && this.extConfigured(ext)) {
      await this.door(Prisma.sql`SELECT ext_setting_save(${key}::text, ${true}::boolean,
        ${JSON.stringify(ext.config ?? {})}::jsonb, ${null}::text, ${false}::boolean, ${b.reason}::text) AS j`);
    }
    const saved = await this.door(Prisma.sql`SELECT intfw_connection_save(
      ${JSON.stringify({
        key, provider: connection.provider, display_name: connection.display_name ?? key,
        enabled: true, auth_type: connection.auth_type, config: connection.config ?? {},
      })}::jsonb,
      ${null}::text, ${null}::text, ${false}::boolean, ${b.reason}::text) AS j`);
    const health = await this.health(key);
    // INT-16: one guided switch — Enable also tests+activates the matching loop; disable stops it (below).
    const loop = await this.door(Prisma.sql`SELECT connector_loop_activate(${key}::text, ${true}::boolean, ${b.reason}::text) AS j`).catch((e: unknown) => { this.log.error(`connector loop activate failed for ${key}: ${e instanceof Error ? e.message : 'error'}`); return null; });
    return { key, enabled: true, effective: 'immediate', connection: saved, health, loop };
  }

  /**
   * Webhook subscription registration/renewal (point 12): one pinned https
   * call to the provider's own subscription endpoint with the vault-sealed
   * credential; the returned subscription id and expiry are stored in the
   * audited config. A provider refusal saves nothing.
   */
  async webhookRenew(rawKey: string, raw: unknown): Promise<Json> {
    const key = parse(keySchema, rawKey);
    const b = parse(webhookRenewBody, raw);
    const c = await this.connectionFor(key);
    const cfg = (c.config as Json | null) ?? {};
    const template = templateById(cfg.template) ?? templateForProvider(c.provider);
    const webhookCfg = (cfg.webhook as Json | undefined) ?? {};
    const callbackUrl = typeof webhookCfg.callback_url === 'string' ? webhookCfg.callback_url : '';
    const registerPath = template?.webhook?.registerPath ?? null;
    if (!callbackUrl || !registerPath) {
      throw problems.validation([{
        path: '/config/webhook', code: 'invalid',
        message: 'Set the webhook callback URL on a connector whose provider supports subscription registration.',
      }]);
    }
    if (!b.force && !webhookRenewalDue(cfg, template, new Date())) {
      return { key, renewed: false, detail: 'Webhook subscription is current; renewal is not due yet.' };
    }
    const baseUrl = typeof cfg.base_url === 'string' && cfg.base_url ? cfg.base_url : (template?.baseUrl ?? '');
    const credential = c.auth_type === 'oauth2'
      ? this.decrypt(key, c.oauth_access_enc) : this.decrypt(key, c.secret_enc);
    if (!baseUrl || !credential) {
      throw problems.validation([{
        path: '/config/webhook', code: 'invalid',
        message: 'A base URL and a stored credential are required to register the webhook subscription.',
      }]);
    }
    const subscriptionId = typeof webhookCfg.subscription_id === 'string' ? webhookCfg.subscription_id : '';
    const renewing = Boolean(subscriptionId) && template?.webhook?.renewMethod === 'PATCH';
    const url = new URL(renewing ? `${registerPath}/${subscriptionId}` : registerPath,
      baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`).toString();
    const resolved = await resolveWebhookUrl(url);
    if ('error' in resolved) {
      throw problems.validation([{
        path: '/config/webhook', code: 'invalid',
        message: 'The provider address is not a public https address.',
      }]);
    }
    const expiration = new Date(Date.now() + 48 * 3_600_000).toISOString();
    const events = Array.isArray(webhookCfg.events) && webhookCfg.events.length > 0
      ? webhookCfg.events : (template?.webhook?.events ?? []);
    const body = JSON.stringify({
      changeType: events.join(','),
      notificationUrl: callbackUrl,
      callback_url: callbackUrl,
      events,
      expirationDateTime: expiration,
      expires_at: expiration,
    });
    let status: number;
    let responseBody: string;
    try {
      const r = await requestPinnedHttpsBody(resolved.target, {
        method: renewing ? 'PATCH' : 'POST',
        headers: { Authorization: `Bearer ${credential}`, 'Content-Type': 'application/json', Accept: 'application/json' },
        body, timeoutMs: 10_000, maxResponseBytes: 65_536,
      });
      status = r.status;
      responseBody = r.body.toString('utf8');
    } catch {
      throw problems.validation([{
        path: '/config/webhook', code: 'invalid',
        message: 'The provider could not be reached to register the webhook subscription.',
      }]);
    }
    if (status < 200 || status >= 300) {
      throw problems.validation([{
        path: '/config/webhook', code: 'invalid',
        message: `The provider refused the webhook subscription (HTTP ${status}); nothing was saved.`,
      }]);
    }
    let parsed: Json = {};
    try { parsed = JSON.parse(responseBody) as Json; } catch { /* empty provider body: keep requested expiry */ }
    const newId = typeof parsed.id === 'string' ? parsed.id
      : (typeof parsed.subscription_id === 'string' ? parsed.subscription_id : subscriptionId);
    const newExpiry = typeof parsed.expirationDateTime === 'string' ? parsed.expirationDateTime
      : (typeof parsed.expires_at === 'string' ? parsed.expires_at : expiration);
    const listed = await this.listedConnection(key);
    const nextConfig = {
      ...cfg,
      webhook: { ...webhookCfg, callback_url: callbackUrl, events, subscription_id: newId, expires_at: newExpiry },
    };
    const saved = await this.door(Prisma.sql`SELECT intfw_connection_save(
      ${JSON.stringify({
        key, provider: listed.provider, display_name: listed.display_name ?? key,
        enabled: listed.enabled === true, auth_type: listed.auth_type, config: nextConfig,
      })}::jsonb,
      ${null}::text, ${null}::text, ${false}::boolean, ${b.reason}::text) AS j`);
    return {
      key, renewed: true, subscription_id: newId || null, expires_at: newExpiry,
      connection: saved,
    };
  }

  /** Refresh only when the stored access token is expired/expiring (AUTO-01, before use). */
  private async refreshIfDue(key: string, reasonText: string): Promise<void> {
    const c = await this.connectionFor(key).catch(() => null);
    if (!c || c.enabled !== true || c.auth_type !== 'oauth2') return;
    const expiresAt = typeof c.oauth_expires_at === 'string' ? new Date(c.oauth_expires_at) : null;
    if (!tokenExpired(expiresAt, new Date(), 30 * 60_000)) return;
    await this.oauthRefresh(key, { reason: reasonText });
  }

  /**
   * Automatic OAuth refresh (AUTO-01 self-healing tick): same engine and
   * visible-failure recording as the manual refresh, proof is the signed
   * ext_verify job instead of an admin request.
   */
  async oauthRefreshAuto(rawKey: string): Promise<Json> {
    const key = parse(keySchema, rawKey);
    const reasonText = 'automatic OAuth refresh (connector self-healing)';
    const c = await this.connectionFor(key, true);
    if (c.enabled !== true || c.auth_type !== 'oauth2') {
      throw problems.validation([{ path: '/auth_type', code: 'invalid', message: 'Enable this OAuth connection in Settings first.' }]);
    }
    return this.oauthRefreshWith(key, reasonText, c, this.oauthConfig(c), true);
  }

  /**
   * Circuit half-open probe (AUTO-01): for each enabled connection whose
   * breaker admits a probe, run the one connection test and record the
   * outcome on the breaker and the connection. Bounded; never throws.
   */
  async probeOpenCircuits(limit: number): Promise<number> {
    let probed = 0;
    const keys = await this.doorJob(Prisma.sql`
      SELECT jsonb_build_object('items', coalesce(
        (SELECT jsonb_agg(e ->> 'key') FROM jsonb_array_elements(
           intfw_connections_job_json(true, ${Math.min(Math.max(limit, 1), 100)}::int) -> 'items') e),
        '[]'::jsonb)) AS j`);
    const items = Array.isArray(keys.items) ? (keys.items as unknown[]) : [];
    for (const rawKey of items) {
      const key = String(rawKey);
      try {
        const c = await this.connectionFor(key, true);
        const cfg = (c.config as Json) ?? {};
        const circuitCfg = circuitSettings(cfg.circuit_breaker);
        const gate = await this.doorOwn(Prisma.sql`SELECT integration_circuit_allow(${'intfw:' + key}::text,
          ${JSON.stringify(circuitCfg)}::jsonb) AS j`).catch(() => ({ allowed: false }) as Json);
        // Only probe a breaker that is not simply closed: closed means
        // traffic already flows and the send paths record outcomes.
        if (gate.allowed !== true || gate.state === 'closed' || gate.state === 'disabled') continue;
        const authType = (typeof c.auth_type === 'string' ? c.auth_type : 'api_key') as 'api_key' | 'oauth2' | 'webhook' | 'none';
        const credential = authType === 'oauth2' ? this.decrypt(key, c.oauth_access_enc) : this.decrypt(key, c.secret_enc);
        const result = await runConnectionTest({
          baseUrl: typeof cfg.base_url === 'string' ? cfg.base_url : '',
          testPath: typeof cfg.test_path === 'string' ? cfg.test_path : '/',
          authType, credential,
          authHeader: typeof cfg.auth_header === 'string' ? cfg.auth_header : undefined,
        });
        await this.doorOwn(Prisma.sql`SELECT integration_circuit_record(${'intfw:' + key}::text,
          ${JSON.stringify(circuitCfg)}::jsonb, ${result.status === 'ok'}::boolean,
          ${result.status === 'ok' ? null : result.detail}::text) AS j`).catch(() => undefined);
        await this.doorOwn(Prisma.sql`SELECT intfw_test_record_auto(${key}::text,
          ${result.status}::text, ${result.detail}::text) AS j`).catch(() => undefined);
        probed += 1;
      } catch {
        // One bad connection never stops the probe pass.
      }
    }
    return probed;
  }
}

