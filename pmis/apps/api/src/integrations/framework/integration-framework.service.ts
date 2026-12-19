import { Inject, Injectable } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import { z } from 'zod';
import { parseEncKey } from '../../common/totp';
import { ProblemException, problems } from '../../common/problem';
import { parse } from '../../common/zod';
import { APP_CONFIG, AppConfig } from '../../config/config';
import { DbDoorService } from '../../platform/db-door';
import { applyContext, jobContext } from '../../common/context';
import { checkWebhookUrl } from '../outbound.service';
import { makeVault, Vault } from './secret-vault';
import { authorizeUrl, exchangeCode, hashState, newPkce, newState, OAuthError, refreshTokens, tokenExpired, OAuthProviderConfig } from './oauth';
import { runConnectionTest } from './connection-test';

type Json = Record<string, unknown>;
const reason = z.string().trim().min(3).max(1000);
const httpsUrl = z.string().trim().max(500).refine((v) => /^https:\/\/[^/\s]+/.test(v), 'An https URL.');
const keySchema = z.string().trim().regex(/^[a-z][a-z0-9_-]{1,60}$/);
const configSchema = z.object({
  base_url: httpsUrl.optional(),
  test_path: z.string().trim().regex(/^\/[A-Za-z0-9/_?=&.-]{0,300}$/).optional(),
  auth_header: z.string().trim().regex(/^[A-Za-z0-9-]{1,60}$/).optional(),
  client_id: z.string().trim().min(1).max(300).optional(),
  authorize_url: httpsUrl.optional(),
  token_url: httpsUrl.optional(),
  redirect_uri: httpsUrl.optional(),
  scopes: z.array(z.string().trim().min(1).max(120)).max(40).optional(),
  tenant: z.string().trim().min(1).max(200).optional(),
  channel: z.string().trim().min(1).max(200).optional(),
  team_name: z.string().trim().min(1).max(200).optional(),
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
const callbackBody = z.object({
  code: z.string().trim().min(1).max(4000),
  state: z.string().trim().min(1).max(500),
}).strict();

/**
 * Generic Connect framework (migration 9981): one secret vault with key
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

  /** Mirror an ext kind into intfw_connections (same stored envelope) so test/rotation/events share one record. */
  private async mirrorExt(key: string, ext: Json, reasonText: string): Promise<void> {
    const cfg = (ext.config as Json) ?? {};
    const enc = typeof ext.secret_enc === 'string' && ext.secret_enc ? ext.secret_enc : null;
    const keyId = enc?.startsWith('v2:') ? enc.split(':')[1] : 'legacy';
    await this.door(Prisma.sql`SELECT intfw_connection_save(
      ${JSON.stringify({ key, provider: key, display_name: key, enabled: ext.enabled === true, auth_type: 'api_key',
        config: { ...(typeof cfg.base_url === 'string' ? { base_url: cfg.base_url } : {}), test_path: '/' } })}::jsonb,
      ${enc}::text, ${enc ? keyId : null}::text, ${false}::boolean, ${reasonText}::text) AS j`);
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
      await this.mirrorExt(key, { ...ext, secret_enc: rotated }, b.reason);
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

  /** Stop button: disables the connection (and an adopted connector) at once; the secret stays stored. */
  async disable(rawKey: string, raw: unknown): Promise<Json> {
    const key = parse(keySchema, rawKey);
    const b = parse(reasonBody, raw);
    return this.stopOrClear(key, b.reason, false);
  }

  private async stopOrClear(key: string, reasonText: string, clear: boolean): Promise<Json> {
    const ext = await this.extSetting(key);
    const found = await this.door(Prisma.sql`SELECT intfw_connection_for(${key}::text) AS j`);
    if (!ext && found.found !== true) throw problems.notFound();
    if (ext) {
      await this.door(Prisma.sql`SELECT ext_setting_save(${key}::text, ${false}::boolean,
        ${JSON.stringify(ext.config ?? {})}::jsonb, ${null}::text, ${clear}::boolean, ${reasonText}::text) AS j`);
    }
    if (found.found !== true) {
      // Adopted connector with no framework row yet: create the stopped mirror row.
      const cfg = (ext?.config as Json) ?? {};
      const enc = !clear && typeof ext?.secret_enc === 'string' && ext.secret_enc ? ext.secret_enc : null;
      const keyId = enc?.startsWith('v2:') ? enc.split(':')[1] : 'legacy';
      return this.door(Prisma.sql`SELECT intfw_connection_save(
        ${JSON.stringify({ key, provider: key, display_name: key, enabled: false, auth_type: 'api_key',
          config: { ...(typeof cfg.base_url === 'string' ? { base_url: cfg.base_url } : {}), test_path: '/' } })}::jsonb,
        ${enc}::text, ${enc ? keyId : null}::text, ${clear}::boolean, ${reasonText}::text) AS j`);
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

  /** Start OAuth: returns the provider authorize URL; state is single-use and expires in 10 minutes. */
  async oauthStart(rawKey: string, raw: unknown): Promise<Json> {
    const key = parse(keySchema, rawKey);
    const b = parse(reasonBody, raw);
    const c = await this.connectionFor(key);
    if (c.enabled !== true || c.auth_type !== 'oauth2') {
      throw problems.validation([{ path: '/auth_type', code: 'invalid', message: 'Enable this OAuth connection in Settings first.' }]);
    }
    const cfg = this.oauthConfig(c);
    const { verifier, challenge } = newPkce();
    const { state, stateHash } = newState();
    await this.door(Prisma.sql`SELECT intfw_oauth_state_save(${key}::text, ${stateHash}::text,
      ${this.vault().encrypt(key, verifier)}::text, ${cfg.redirectUri}::text, ${b.reason}::text) AS j`);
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
      ${tokens.expiresAt}::timestamptz, ${tokens.scope}::text, ${'oauth connect'}::text) AS j`);
  }

  /** Refresh an expired/expiring OAuth access token before use; wrong/expired refresh token is a clean failure. */
  async oauthRefresh(rawKey: string, raw: unknown): Promise<Json> {
    const key = parse(keySchema, rawKey);
    const b = parse(reasonBody, raw);
    const c = await this.connectionFor(key);
    if (c.enabled !== true || c.auth_type !== 'oauth2') {
      throw problems.validation([{ path: '/auth_type', code: 'invalid', message: 'Enable this OAuth connection in Settings first.' }]);
    }
    const cfg = this.oauthConfig(c);
    const clientSecret = this.decrypt(key, c.secret_enc);
    const refresh = this.decrypt(key, c.oauth_refresh_enc);
    if (!clientSecret || !refresh) {
      throw problems.validation([{ path: '/oauth', code: 'invalid', message: 'No refresh token is stored; reconnect this connection.' }]);
    }
    let tokens;
    try {
      tokens = await refreshTokens(cfg, clientSecret, refresh);
    } catch (e) {
      if (e instanceof OAuthError) throw problems.validation([{ path: '/oauth', code: 'invalid', message: e.message }]);
      throw e;
    }
    const vault = this.vault();
    return this.door(Prisma.sql`SELECT intfw_oauth_tokens_save(${key}::text,
      ${vault.encrypt(key, tokens.accessToken)}::text,
      ${tokens.refreshToken ? vault.encrypt(key, tokens.refreshToken) : null}::text,
      ${tokens.expiresAt}::timestamptz, ${tokens.scope}::text, ${b.reason}::text) AS j`);
  }

  /** Generic connection test: probes the configured endpoint with the stored credential and records the outcome. */
  async test(rawKey: string, raw: unknown): Promise<Json> {
    const key = parse(keySchema, rawKey);
    const b = parse(reasonBody, raw);
    let c: Json;
    const ext = await this.extSetting(key);
    if (ext) {
      await this.mirrorExt(key, ext, b.reason);
      c = await this.connectionFor(key);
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
    const result = await runConnectionTest({
      baseUrl: typeof cfg.base_url === 'string' ? cfg.base_url : '',
      testPath: typeof cfg.test_path === 'string' ? cfg.test_path : '/',
      authType,
      credential,
      authHeader: typeof cfg.auth_header === 'string' ? cfg.auth_header : undefined,
      credentialExpiresAt: authType === 'oauth2' && tokenExpired(expiresAt, new Date(), 0) ? expiresAt : null,
    }, { urlCheck: checkWebhookUrl });
    const saved = await this.door(Prisma.sql`SELECT intfw_test_record(${key}::text, ${result.status}::text,
      ${result.detail}::text, ${b.reason}::text) AS j`);
    return { ...result, connection: saved };
  }
}
