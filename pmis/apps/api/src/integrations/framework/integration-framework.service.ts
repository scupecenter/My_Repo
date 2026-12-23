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
import { circuitSettings, circuitSettingsSchema } from './circuit-breaker';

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
  conflict_policy: z.enum(['manual', 'external_wins', 'local_wins']).optional(),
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
      const v = row[e.source];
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
  circuit_breaker: circuitSettingsSchema.partial().strict().optional(),
  channel: z.string().trim().min(1).max(200).optional(),
  team_name: z.string().trim().min(1).max(200).optional(),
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

  list() {
    return this.door(Prisma.sql`SELECT intfw_connections_json() AS j`);
  }

  events(rawKey: string) {
    const key = parse(keySchema, rawKey);
    return this.door(Prisma.sql`SELECT intfw_events_json(${key}::text) AS j`);
  }

  async save(raw: unknown): Promise<Json> {
    const b = parse(saveBody, raw);
    if (b.enabled && b.auth_type !== 'none' && !b.config.base_url) {
      throw problems.validation([{ path: '/config/base_url', code: 'invalid', message: 'A base URL is required to enable this connection.' }]);
    }
    if (b.config.field_map) previewFieldMap(b.config.field_map, []);
    const vault = this.vault();
    const enc = b.secret ? vault.encrypt(b.key, b.secret) : null;
    const pub = { key: b.key, provider: b.provider, display_name: b.display_name, enabled: b.enabled, auth_type: b.auth_type, config: b.config };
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
  private static readonly EXT_KINDS = ['scim', 'esign', 'erp', 'jira', 'release', 'teams'];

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
    'channel', 'team_name', 'notify_on', 'message_format',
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
  async rotate(rawKey: string, raw: unknown): Promise<Json> {
    const key = parse(keySchema, rawKey);
    const b = parse(reasonBody, raw);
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
  async clearSecret(rawKey: string, raw: unknown): Promise<Json> {
    const key = parse(keySchema, rawKey);
    const b = parse(reasonBody, raw);
    return this.stopOrClear(key, b.reason, true);
  }

  /**
   * Delete connection button: removes the connection row with its config,
   * secret and OAuth tokens in one audited write (linked inbound sources are
   * disabled in the same door, so no webhook key stays live). An adopted
   * main connector is disabled with its config and secret wiped in its own
   * store first, so no copy survives and nothing can revive it; deleting an
   * already deleted connection is a plain 404.
   */
  async deleteConnection(rawKey: string, raw: unknown): Promise<Json> {
    const key = parse(keySchema, rawKey);
    const b = parse(reasonBody, raw);
    const ext = await this.extSetting(key);
    const found = await this.door(Prisma.sql`SELECT intfw_connection_for(${key}::text) AS j`);
    if (found.found !== true && !this.extConfigured(ext)) throw problems.notFound();
    if (ext && this.extConfigured(ext)) {
      await this.door(Prisma.sql`SELECT ext_setting_save(${key}::text, ${false}::boolean,
        ${JSON.stringify({})}::jsonb, ${null}::text, ${true}::boolean, ${b.reason}::text) AS j`);
    }
    if (found.found !== true) return { key, deleted: true };
    return this.door(Prisma.sql`SELECT intfw_connection_delete(${key}::text, ${b.reason}::text) AS j`);
  }

  /** Stop button: disables the connection (and an adopted connector) at once; the secret stays stored. */
  async disable(rawKey: string, raw: unknown): Promise<Json> {
    const key = parse(keySchema, rawKey);
    const b = parse(reasonBody, raw);
    return this.stopOrClear(key, b.reason, false);
  }

  private async stopOrClear(key: string, reasonText: string, clear: boolean): Promise<Json> {
    const ext = await this.extSetting(key);
    const found = await this.door(Prisma.sql`SELECT intfw_connection_for(${key}::text) AS j`);
    if (found.found !== true && !this.extConfigured(ext)) throw problems.notFound();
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
    await this.door(Prisma.sql`SELECT integration_circuit_record(${'intfw:' + key}::text,
      ${JSON.stringify(circuitCfg)}::jsonb, ${true}::boolean, ${null}::text) AS j`).catch(() => undefined);
    const vault = this.vault();
    return this.door(Prisma.sql`SELECT intfw_oauth_tokens_save(${key}::text,
      ${vault.encrypt(key, tokens.accessToken)}::text,
      ${tokens.refreshToken ? vault.encrypt(key, tokens.refreshToken) : null}::text,
      ${tokens.expiresAt}::timestamptz, ${tokens.scope}::text, ${reason}::text,
      ${tokens.refreshExpiresAt}::timestamptz) AS j`);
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
    const result = await runConnectionTest({
      baseUrl: typeof cfg.base_url === 'string' ? cfg.base_url : '',
      testPath: typeof cfg.test_path === 'string' ? cfg.test_path : '/',
      authType,
      credential,
      authHeader: typeof cfg.auth_header === 'string' ? cfg.auth_header : undefined,
      credentialExpiresAt: authType === 'oauth2' && tokenExpired(expiresAt, new Date(), 0) ? expiresAt : null,
    });
    await this.door(Prisma.sql`SELECT integration_circuit_record(${'intfw:' + key}::text,
      ${JSON.stringify(circuitCfg)}::jsonb, ${result.status === 'ok'}::boolean,
      ${result.status === 'ok' ? null : result.detail}::text) AS j`).catch(() => undefined);
    const saved = await this.door(Prisma.sql`SELECT intfw_test_record(${key}::text, ${result.status}::text,
      ${result.detail}::text, ${b.reason}::text) AS j`);
    return { ...result, connection: saved };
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
    const cfg = this.oauthConfig(c);
    const clientSecret = this.decrypt(key, c.secret_enc);
    const refresh = this.decrypt(key, c.oauth_refresh_enc);
    const circuitCfg = circuitSettings(((c.config as Json | null) ?? {}).circuit_breaker);
    if (!clientSecret || !refresh) {
      await this.doorOwn(Prisma.sql`SELECT intfw_oauth_refresh_failed(${key}::text, 'expired'::text,
        ${'No refresh token is stored; reconnect this connection.'}::text, ${reasonText}::text) AS j`).catch(() => undefined);
      throw problems.validation([{ path: '/oauth', code: 'invalid', message: 'No refresh token is stored; reconnect this connection.' }]);
    }
    let tokens;
    try {
      tokens = await refreshTokens(cfg, clientSecret, refresh);
    } catch (e) {
      if (e instanceof OAuthError) {
        const status = e.failure === 'invalid_grant' ? 'expired' : 'failed';
        await this.doorOwn(Prisma.sql`SELECT intfw_oauth_refresh_failed(${key}::text, ${status}::text,
          ${e.message}::text, ${reasonText}::text) AS j`).catch(() => undefined);
        await this.doorOwn(Prisma.sql`SELECT integration_circuit_record(${'intfw:' + key}::text,
          ${JSON.stringify(circuitCfg)}::jsonb, ${false}::boolean, ${e.message}::text) AS j`).catch(() => undefined);
        throw problems.validation([{ path: '/oauth', code: 'invalid', message: e.message }]);
      }
      throw e;
    }
    await this.doorOwn(Prisma.sql`SELECT integration_circuit_record(${'intfw:' + key}::text,
      ${JSON.stringify(circuitCfg)}::jsonb, ${true}::boolean, ${null}::text) AS j`).catch(() => undefined);
    const vault = this.vault();
    return this.doorJob(Prisma.sql`SELECT intfw_oauth_tokens_save(${key}::text,
      ${vault.encrypt(key, tokens.accessToken)}::text,
      ${tokens.refreshToken ? vault.encrypt(key, tokens.refreshToken) : null}::text,
      ${tokens.expiresAt}::timestamptz, ${tokens.scope}::text, ${reasonText}::text,
      ${tokens.refreshExpiresAt}::timestamptz) AS j`);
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

