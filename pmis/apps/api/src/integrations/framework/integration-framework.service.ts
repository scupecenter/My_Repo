import { Inject, Injectable } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import { z } from 'zod';
import { parseEncKey } from '../../common/totp';
import { ProblemException, problems } from '../../common/problem';
import { parse } from '../../common/zod';
import { APP_CONFIG, AppConfig } from '../../config/config';
import { DbDoorService } from '../../platform/db-door';
import { applyContext, jobContext } from '../../common/context';
import { makeVault, Vault } from './secret-vault';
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
import { CONNECTOR_TEMPLATES, connectorTemplate, evaluateSmokeGate, expiryState, templateMissing, type SmokeCheck } from './connector-templates';
import { CONNECTOR_CATALOG, CONNECTOR_TABS, FORM_SECTIONS, catalogById, pinnedHostError } from './catalog';
import { configFingerprint, evaluateTestGate } from './fingerprint';
import { outboxEvent, redactDeliverySubject, retryPolicyOf } from './delivery';
import { applyInboundRows, inboundGetPath, type InboundConflictPolicy } from './inbound';
import { pmoConnectorSeenKey } from '../../automation-tower/engine-adapters';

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
  provider: z.enum(['docusign', 'dropbox_sign', 'generic']).optional(),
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
    const foreign = Object.keys(row).filter((k) => !sources.has(k));
    if (foreign.length > 0) {
      rejected += 1;
      items.push({ row: i + 1, status: 'rejected', error: `Foreign field(s) not in the field map: ${foreign.join(', ')}` });
      return;
    }
    const entries = new Map<string, unknown>(); let missing = '';
    for (const e of fieldMap) {
      const v = inboundGetPath(row, e.source);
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
  retry: z.object({
    max_attempts: z.number().int().min(1).max(20),
    backoff_minutes: z.array(z.number().int().min(1).max(1440)).min(1).max(10),
  }).strict().optional(),
  dead_letter: z.boolean().optional(),
  outbox: z.literal('automation_event_outbox').optional(),
  pagination: z.object({
    style: z.enum(['cursor', 'next_link', 'offset', 'page']).optional(),
    page_size: z.number().int().min(1).max(1000).optional(),
    cursor_field: z.string().trim().max(120).optional(),
    items_path: z.string().trim().max(200).optional(),
    next_link_path: z.string().trim().max(200).optional(),
  }).strict().optional(),
  max_file_mb: z.number().int().min(1).max(10240).optional(),
  retention_days: z.number().int().min(0).max(36500).optional(),
  link_previews: z.boolean().optional(),
  push_notifications: z.boolean().optional(),
  scope: z.string().trim().min(1).max(200).optional(),
  site_hostname: z.string().trim().min(1).max(300).optional(),
  site_path: z.string().trim().max(500).optional(),
  drive_id: z.string().trim().max(300).optional(),
  user_principal_name: z.string().trim().max(320).optional(),
  account: z.string().trim().max(300).optional(),
  app_id: z.string().trim().max(300).optional(),
  brokers: z.array(z.string().trim().min(1).max(300)).max(20).optional(),
  bucket: z.string().trim().max(300).optional(),
  bundle_id: z.string().trim().max(300).optional(),
  container: z.string().trim().max(300).optional(),
  database: z.string().trim().max(300).optional(),
  domain: z.string().trim().max(300).optional(),
  extension: z.string().trim().max(100).optional(),
  host: z.string().trim().max(300).optional(),
  key_id: z.string().trim().max(300).optional(),
  oracle_organization_code: z.string().trim().max(300).optional(),
  partner_id: z.string().trim().max(300).optional(),
  phone_number_id: z.string().trim().max(300).optional(),
  port: z.number().int().min(1).max(65535).optional(),
  project: z.string().trim().max(300).optional(),
  project_id: z.string().trim().max(300).optional(),
  region: z.string().trim().max(100).optional(),
  repository: z.string().trim().max(500).optional(),
  sender: z.string().trim().max(320).optional(),
  system_id: z.string().trim().max(300).optional(),
  username: z.string().trim().max(300).optional(),
  workspace_id: z.string().trim().max(300).optional(),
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
export class IntegrationFrameworkService {
  constructor(
    private readonly doorSvc: DbDoorService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly stepUp: StepUpService,
  ) {}

  private vault(): Vault {
    return makeVault(this.config.fileEnc, parseEncKey(this.config.totpEncKey));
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
      catalog: { tabs: CONNECTOR_TABS, sections: FORM_SECTIONS, entries: CONNECTOR_CATALOG },
    };
  }

  /** Ready-made connection templates for the fourteen connectors (points 11-12),
   *  with the 99999 deployment/scope/smoke template for each connector kind. */
  templates(): Json {
    return { items: CONNECTOR_TEMPLATES, activation_templates: templateCatalogue(),
      catalog: { tabs: CONNECTOR_TABS, sections: FORM_SECTIONS, entries: CONNECTOR_CATALOG } } as unknown as Json;
  }

  /** Queue one delivery on the ONE outbox (automation_event_outbox) with a
   *  delivery-log row; dedupe_key makes the enqueue idempotent. */
  async enqueueDelivery(rawKey: string, raw: unknown): Promise<Json> {
    const key = parse(keySchema, rawKey);
    const b = parse(z.object({
      event: z.string().trim().min(1).max(120),
      subject: z.record(z.string(), z.unknown()).default({}),
      dedupe_key: z.string().trim().min(1).max(200),
      reason,
    }).strict(), raw);
    if (JSON.stringify(b.subject).length > 10_000) {
      throw problems.validation([{ path: '/subject', code: 'invalid', message: 'The delivery subject is too large.' }]);
    }
    const c = await this.connectionFor(key);
    const policy = retryPolicyOf((c.config as Json | null) ?? {});
    const event = outboxEvent(key, b.event, { ...(redactDeliverySubject(b.subject) as Record<string, unknown>), retry_policy: policy }, b.dedupe_key);
    const queued = await this.door(Prisma.sql`SELECT intfw_delivery_enqueue(${key}::text,
      ${b.event}::text, ${JSON.stringify(event.subject)}::jsonb,
      ${b.dedupe_key}::text, ${b.reason}::text) AS j`);
    return { ...queued, retry_policy: policy, table: event.table };
  }

  /**
   * Central inbound application (point 6): provider rows are mapped
   * through the connection's custom field_map (dot-path sources,
   * transforms, defaults), FK values resolve external -> local id
   * against intfw_inbound_links, and the configured conflict_policy
   * (manual / external_wins / local_wins / newest_wins) decides each
   * linked row. An unmatched row (no link/local_id) and an unmatched FK
   * create their new local entity in intfw_inbound_apply instead of being
   * rejected; FK/check failures there are per-row conflicts. Applied rows
   * emit on automation_event_outbox. The connector must be enabled.
   */
  async inboundApply(rawKey: string, raw: unknown): Promise<Json> {
    const key = parse(keySchema, rawKey);
    const b = parse(z.object({
      rows: z.array(z.object({
        entity_type: z.string().trim().regex(/^[a-z][a-z0-9_]{0,60}$/),
        external_id: z.string().trim().min(1).max(500),
        local_id: z.string().trim().min(1).max(200).nullable().optional(),
        external_version: z.string().trim().max(200).nullable().optional(),
        row: z.record(z.string(), z.unknown()),
        local: z.record(z.string(), z.unknown()).nullable().optional(),
        provider_updated_at: z.string().trim().max(64).nullable().optional(),
        local_updated_at: z.string().trim().max(64).nullable().optional(),
      }).strict()).min(1).max(1000),
      reason,
    }).strict(), raw);
    const c = await this.connectionFor(key);
    if (c.enabled !== true) {
      throw new ProblemException(403, 'action_forbidden', {
        detail: 'The connector is OFF; inbound rows apply only for an enabled, tested connection.',
      });
    }
    const cfg = (c.config as Json | null) ?? {};
    const fieldMap = parse(z.array(fieldMapEntry).min(1).max(100), cfg.field_map ?? []);
    const policy = (typeof cfg.conflict_policy === 'string'
      ? cfg.conflict_policy : 'manual') as InboundConflictPolicy;
    const links = await this.door(Prisma.sql`SELECT intfw_inbound_links_json(${key}::text) AS j`);
    const fk = new Map<string, string>();
    const linkByKey = new Map<string, Json>();
    for (const l of ((links.items as Json[] | undefined) ?? [])) {
      linkByKey.set(`${String(l.entity_type)}:${String(l.external_id)}`, l);
      if (typeof l.local_id === 'string' && l.local_id) {
        fk.set(`${String(l.entity_type)}:${String(l.external_id)}`, l.local_id);
      }
    }
    // Rows in this same batch can satisfy FK references of later rows.
    for (const r of b.rows) {
      if (r.local_id) fk.set(`${r.entity_type}:${r.external_id}`, r.local_id);
    }
    // A linked row decides conflict against its stored snapshot even when
    // the caller sent no local_id/local: unmatched stays unmatched and the
    // database door creates the new local entity for it.
    const enriched = b.rows.map((r) => {
      const link = linkByKey.get(`${r.entity_type}:${r.external_id}`);
      if (!link) return r;
      return {
        ...r,
        local_id: r.local_id ?? (typeof link.local_id === 'string' ? link.local_id : null),
        local: r.local ?? ((link.mapped as Record<string, unknown> | undefined) ?? null),
        local_updated_at: r.local_updated_at
          ?? (typeof link.updated_at === 'string' ? link.updated_at : null),
      };
    });
    const results = applyInboundRows(fieldMap, policy, enriched,
      (entity, externalId) => fk.get(`${entity}:${externalId}`) ?? null);
    const persisted = await this.door(Prisma.sql`SELECT intfw_inbound_apply(${key}::text,
      ${JSON.stringify(results)}::jsonb, ${b.reason}::text) AS j`);
    const persistedItems = Array.isArray(persisted.items) ? persisted.items as Json[] : [];
    const items = results.map((r, i) => {
      const p = persistedItems[i];
      if (!p) return r;
      return {
        ...r,
        status: typeof p.status === 'string' ? p.status : r.status,
        local_id: typeof p.local_id === 'string' ? p.local_id : r.local_id,
        created: p.created === true,
        ...(typeof p.error === 'string' && p.error ? { error: p.error } : {}),
      };
    });
    return { source: key, conflict_policy: policy, ...persisted, items };
  }

  /** Mobile summary surface (point 9): per-tab connector state for the
   *  Connect mobile app; counts and health only, never secrets/config. */
  async mobileSummary(): Promise<Json> {
    const data = await this.list();
    const items = Array.isArray(data.items) ? (data.items as Json[]) : [];
    const tabs = CONNECTOR_TABS.map((t) => {
      const entries = CONNECTOR_CATALOG.filter((e) => e.tab === t.id);
      const keys = new Set(entries.map((e) => e.ext_kind ?? e.key));
      const mine = items.filter((c) => keys.has(String(c.key)));
      return { id: t.id, key: t.key, label_en: t.label_en, label_ar: t.label_ar,
        connectors: entries.length,
        configured: mine.length,
        enabled: mine.filter((c) => c.enabled === true).length,
        failing: mine.filter((c) => c.last_test_status !== undefined
          && c.last_test_status !== null && c.last_test_status !== 'ok').length };
    });
    return { surface: 'connectmobile', tabs,
      totals: { connectors: CONNECTOR_CATALOG.length, configured: items.length,
        enabled: items.filter((c) => c.enabled === true).length } };
  }

  /** Report Center surface (point 9): one report row per catalog
   *  connector with its live connection state; no secret material. */
  async reportCenter(): Promise<Json> {
    const data = await this.list();
    const items = Array.isArray(data.items) ? (data.items as Json[]) : [];
    const byKey = new Map(items.map((c) => [String(c.key), c]));
    const rows = CONNECTOR_CATALOG.map((e) => {
      const c = byKey.get(e.ext_kind ?? e.key) ?? byKey.get(e.key);
      return { connector: e.id, package: e.package, tab: e.tab,
        display_name: e.display_name, display_name_ar: e.display_name_ar,
        status: e.status, configured: Boolean(c), enabled: c?.enabled === true,
        last_test_status: c?.last_test_status ?? null, last_test_at: c?.last_test_at ?? null,
        last_success_at: c?.last_success_at ?? null, last_error: c?.last_error ?? null };
    });
    return { surface: 'report_center', rows,
      totals: { connectors: rows.length, configured: rows.filter((r) => r.configured).length,
        enabled: rows.filter((r) => r.enabled).length } };
  }

  /** Relations surface (point 9): catalog relations connector -> tab /
   *  package / adopted ext kind, plus inbound-link entity relations. */
  async relationsMap(): Promise<Json> {
    const data = await this.list();
    const items = Array.isArray(data.items) ? (data.items as Json[]) : [];
    const configured = new Set(items.map((c) => String(c.key)));
    return { surface: 'relations',
      tabs: CONNECTOR_TABS,
      relations: CONNECTOR_CATALOG.map((e) => ({
        connector: e.id, tab: e.tab, package: e.package, provider: e.provider,
        ext_kind: e.ext_kind, configured: configured.has(e.ext_kind ?? e.key),
        webhook_events: e.webhook_events,
        inbound: { field_map: 'config.field_map', conflict_policy: 'config.conflict_policy',
          pagination: 'config.pagination', links: 'intfw_inbound_links' },
        delivery: { outbox: 'automation_event_outbox', log: 'intfw_events' },
      })) };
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
    const b = parse(saveBody, raw);
    const config = applyTemplateDefaults(b.config as Json) as typeof b.config;
    const entry = catalogById((config as Json).template) ?? catalogById((config as Json).template_key)
      ?? catalogById(b.provider);
    const explicitEntry = catalogById((config as Json).template)
      ?? catalogById((config as Json).template_key);
    if (explicitEntry && explicitEntry.status === 'package') {
      throw problems.validation([{ path: '/config/template', code: 'invalid',
        message: `${explicitEntry.display_name} is declared in the catalog and lands with package ${explicitEntry.package}; it cannot be configured yet.` }]);
    }
    for (const field of ['base_url', 'api_base_url', 'oauth_base_url', 'authorize_url', 'token_url'] as const) {
      const pinError = pinnedHostError(entry, (config as Json)[field]);
      if (pinError) {
        throw problems.validation([{ path: `/config/${field}`, code: 'invalid', message: pinError }]);
      }
    }
    const embedded = (config as Json).hosting_mode === 'embedded';
    if (b.enabled && b.auth_type !== 'none' && !embedded && !config.base_url) {
      throw problems.validation([{ path: '/config/base_url', code: 'invalid', message: 'A base URL is required to enable this connection.' }]);
    }
    if (b.config.field_map) previewFieldMap(b.config.field_map, []);
    // Test fingerprint gate (package 1): enabling is a transition that
    // needs a fresh successful Test Connection on this exact configuration
    // with the stored secret unchanged. A new connection, a config edit or
    // a new/cleared secret is saved as a draft, tested, then enabled. The
    // database door enforces the same gate; there is no gate-off switch.
    if (b.enabled) {
      const existing = await this.door(Prisma.sql`SELECT intfw_connection_for(${b.key}::text) AS j`);
      const listed = existing.found === true
        ? (await this.list().then((d) => (d.items as Json[]).find((c) => c.key === b.key)).catch(() => undefined))
        : undefined;
      const fingerprint = configFingerprint(
        { provider: b.provider, auth_type: b.auth_type, config: config as Json });
      const continuation = listed?.enabled === true && !b.secret && !b.clear_secret
        && configFingerprint({ provider: String(listed.provider ?? ''),
          auth_type: String(listed.auth_type ?? ''), config: (listed.config as Json) ?? {} }) === fingerprint;
      const gate = evaluateTestGate(listed ? {
        status: typeof listed.last_test_status === 'string' ? listed.last_test_status : null,
        at: typeof listed.last_test_at === 'string' ? listed.last_test_at : null,
        fingerprint: typeof listed.smoke_config_hash === 'string' ? listed.smoke_config_hash : null,
      } : null, fingerprint);
      if (!continuation && (!listed || b.secret || b.clear_secret || !gate.allowed)) {
        throw problems.validation([{
          path: '/enabled', code: 'test_fingerprint_gate',
          message: 'Test fingerprint gate: ' + (b.secret || b.clear_secret
            ? 'a secret change needs a new test; save as a draft, run Test Connection, then Enable.'
            : gate.detail),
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
  private static readonly EXT_KINDS = ['scim', 'esign', 'erp', 'jira', 'release', 'teams', 'slack', 'zoom', 'google_meet', 'sharepoint', 'onedrive'];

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
    'site_hostname', 'site_path', 'drive_id', 'user_principal_name',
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
      // Rotation changes the sealed secret: the connection stops until it
      // is tested again on the rotated secret, then re-enabled.
      await this.door(Prisma.sql`SELECT ext_setting_save(${key}::text, ${false}::boolean,
        ${JSON.stringify(ext.config ?? {})}::jsonb, ${rotated}::text, ${false}::boolean, ${b.reason}::text) AS j`);
      await this.adoptExt(key, b.reason);
      const mirror = await this.connectionFor(key);
      await this.door(Prisma.sql`SELECT intfw_connection_save(
        ${JSON.stringify({ key, provider: mirror.provider, display_name: mirror.display_name ?? key,
          enabled: false, auth_type: mirror.auth_type, config: mirror.config ?? {} })}::jsonb,
        ${null}::text, ${null}::text, ${false}::boolean, ${b.reason}::text) AS j`);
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
    if (found.found !== true) {
      await this.door(Prisma.sql`SELECT ext_setting_delete(${key}::text, ${b.reason}::text) AS j`);
      return { key, deleted: true };
    }
    return this.door(Prisma.sql`SELECT intfw_connection_delete(${key}::text, ${b.reason}::text) AS j`);
  }

  /** Stop button: disables the connection (and an adopted connector) at once; the secret stays stored. */
  async disable(rawKey: string, raw: unknown): Promise<Json> {
    const key = parse(keySchema, rawKey);
    const b = parse(reasonBody, raw);
    return this.stopOrClear(key, b.reason, false);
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
    if (c.auth_type !== 'oauth2') {
      throw problems.validation([{ path: '/auth_type', code: 'invalid', message: 'This connection is not an OAuth connection.' }]);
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
    const entry = catalogById(b.template_key);
    if (entry && entry.status === 'package') {
      throw problems.validation([{ path: '/template_key', code: 'invalid',
        message: `${entry.display_name} is declared in the catalog and lands with package ${entry.package}; it cannot be configured yet.` }]);
    }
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
      config: { ...template.config_defaults, ...b.config, template_key: template.key,
        template: ({ teams: 'microsoft-teams', google_meet: 'google-meet' } as Record<string, string>)[template.key] ?? template.key.replace(/_/g, '-'),
        deployment_mode: mode, hosting_mode: mode, smoke_gate: 'enforce' },
      ...(b.secret ? { secret: b.secret } : {}),
      reason: b.reason,
    });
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
    if (template) {
      const granted = new Set([
        ...(typeof c.oauth_scope === 'string' ? c.oauth_scope.split(/\s+/) : []),
        ...(Array.isArray(cfg.granted_scopes) ? cfg.granted_scopes.filter((x): x is string => typeof x === 'string') : []),
        ...(Array.isArray(cfg.scopes) ? cfg.scopes.filter((x): x is string => typeof x === 'string') : []),
      ]);
      for (const name of template.smoke_checks) {
        if (checks.some((x) => x.name === name)) continue;
        if (name.startsWith('scope:')) {
          const scope = name.slice('scope:'.length);
          checks.push({ name, ok: test.status === 'ok' && granted.has(scope),
            detail: granted.has(scope) ? scope : `missing scope ${scope}` });
        } else if (name === 'account') {
          checks.push({ name, ok: test.status === 'ok' && Boolean(cfg.account_id),
            detail: cfg.account_id ? String(cfg.account_id) : 'account_id missing' });
        } else if (name === 'webhook_secret') {
          checks.push({ name, ok: test.status === 'ok' && Boolean(c.secret_enc),
            detail: c.secret_enc ? 'sealed secret present' : 'sealed secret missing' });
        } else if (name === 'calendar') {
          checks.push({ name, ok: test.status === 'ok' && Boolean(cfg.calendar_id),
            detail: cfg.calendar_id ? String(cfg.calendar_id) : 'calendar_id missing' });
        } else if (name === 'policies_valid') {
          checks.push({ name, ok: checks.find((x) => x.name === 'settings_complete')?.ok === true,
            detail: 'connector policies are complete' });
        }
      }
    }
    const expiry = expiryState(typeof cfg.secret_expires_at === 'string' ? cfg.secret_expires_at : null);
    checks.push({ name: 'expiry', ok: expiry !== 'expired', detail: expiry });
    const gate = template
      ? evaluateSmokeGate(template, checks.filter((x) => x.name !== 'expiry'))
      : { ok: checks.every((x) => x.ok), checks, missing_checks: [] as string[], failed_checks: checks.filter((x) => !x.ok).map((x) => x.name) };
    const ok = gate.ok && expiry !== 'expired';
    const hash = configFingerprint({ provider: String(c.provider ?? key),
      auth_type: String(c.auth_type ?? 'api_key'), config: cfg });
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
    const entry = catalogById(cfg.template) ?? catalogById(cfg.template_key) ?? catalogById(c.provider) ?? catalogById(key);
    const testPath = typeof cfg.test_path === 'string' ? cfg.test_path : '/';
    const pinError = pinnedHostError(entry, cfg.base_url)
      ?? (/^[a-z][a-z0-9+.-]*:/i.test(testPath) || testPath.startsWith('//')
        ? 'The test path must stay on the pinned base URL.' : null);
    if (pinError && cfg.hosting_mode !== 'embedded') {
      const saved = await this.door(Prisma.sql`SELECT intfw_test_record(${key}::text, 'provider_error'::text,
        ${pinError}::text, ${b.reason}::text) AS j`);
      if (ext && this.extConfigured(ext)) {
        await this.door(Prisma.sql`SELECT ext_test_record(${key}::text, 'provider_error'::text,
          ${pinError}::text, ${b.reason}::text) AS j`);
      }
      return { status: 'provider_error', httpStatus: null, latencyMs: 0, detail: pinError,
        checkedAt: new Date().toISOString(), connection: saved };
    }
    // Embedded / credential-free connectors test internally: ready means the
    // settings are stored; there is no external endpoint to probe.
    if (cfg.hosting_mode === 'embedded' || (authType === 'none' && !cfg.base_url)) {
      const saved = await this.door(Prisma.sql`SELECT intfw_test_record(${key}::text, 'ok'::text,
        ${'Embedded connector is configured and ready.'}::text, ${b.reason}::text) AS j`);
      if (ext && this.extConfigured(ext)) {
        await this.door(Prisma.sql`SELECT ext_test_record(${key}::text, 'ok'::text,
          ${'Embedded connector is configured and ready.'}::text, ${b.reason}::text) AS j`);
      }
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
      const detail = 'Circuit breaker open; retry after ' + String(gate.retry_after_seconds ?? 60) + 's.';
      const saved = await this.door(Prisma.sql`SELECT intfw_test_record(${key}::text, 'unreachable'::text,
        ${detail}::text, ${b.reason}::text) AS j`);
      if (ext && this.extConfigured(ext)) {
        await this.door(Prisma.sql`SELECT ext_test_record(${key}::text, 'unreachable'::text,
          ${detail}::text, ${b.reason}::text) AS j`);
      }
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
    if (ext && this.extConfigured(ext)) {
      await this.door(Prisma.sql`SELECT ext_test_record(${key}::text, ${result.status}::text,
        ${result.detail}::text, ${b.reason}::text) AS j`);
    }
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
      const saved = await this.door(Prisma.sql`SELECT intfw_enable_with_ext(${key}::text, ${b.reason}::text) AS j`);
      const health = await this.health(key);
      return { key, enabled: true, effective: 'immediate', connection: saved, health };
    }
    const saved = await this.door(Prisma.sql`SELECT intfw_connection_save(
      ${JSON.stringify({
        key, provider: connection.provider, display_name: connection.display_name ?? key,
        enabled: true, auth_type: connection.auth_type, config: connection.config ?? {},
      })}::jsonb,
      ${null}::text, ${null}::text, ${false}::boolean, ${b.reason}::text) AS j`);
    const health = await this.health(key);
    return { key, enabled: true, effective: 'immediate', connection: saved, health };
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
    const entry = catalogById(cfg.template) ?? catalogById(cfg.template_key) ?? catalogById(c.provider) ?? catalogById(key);
    const pinError = pinnedHostError(entry, baseUrl);
    if (pinError) {
      throw problems.validation([{ path: '/config/base_url', code: 'invalid', message: pinError }]);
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
      SELECT jsonb_build_object('items', coalesce(jsonb_agg(key ORDER BY key), '[]'::jsonb)) AS j
        FROM (SELECT key FROM intfw_connections WHERE enabled ORDER BY key
               LIMIT ${Math.min(Math.max(limit, 1), 100)}::int) s`).catch(() => ({ items: [] }) as Json);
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

