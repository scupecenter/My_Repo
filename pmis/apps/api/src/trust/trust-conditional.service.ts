import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import type { AuthContext } from '../auth/auth.types';
import { problems } from '../common/problem';
import { parse } from '../common/zod';
import { DbDoorService } from '../platform/db-door';
import { keyAlerts, normalizeRotationSettings, type KeyRecord } from './key-rotation';
import { httpExternalSigner, normalizeKeyProviderSettings, signWithProvider } from './key-provider';
import { normalizeVcSettings } from './verifiable-credential';
import { authorizeVerifiedClient, hashSecret, newClientSecret, normalizeOAuthSettings } from './oauth-service';

/**
 * Conditional trust slices (items 4,6,7,20,21): one settings/status door. Every slice is off or
 * inert until its condition is imposed in settings; the registry holds purposes and key ids only,
 * never private material.
 */
@Injectable()
export class TrustConditionalService {
  constructor(private readonly db: DbDoorService) {}

  /** Every trust write is a System Admin act (activation audit): a signed-in user alone never registers, revokes or reconfigures trust. */
  private requireAdmin(auth: AuthContext) {
    if (!auth.state.isAdmin) throw problems.forbidden('action_forbidden', 'Trust settings are System Admin only.');
  }

  private async setting(key: string): Promise<unknown> {
    const rows = await this.db.queryRows<{ v: unknown }[]>(Prisma.sql`SELECT value AS v FROM settings WHERE key = ${key}`).catch(() => []);
    return rows[0]?.v;
  }

  async status() {
    const keys = await this.db.queryRows<KeyRecord[]>(Prisma.sql`
      SELECT purpose, kid, status, created_at, expires_at, verify_until FROM trust_keys ORDER BY purpose, created_at`).catch(() => [] as KeyRecord[]);
    const rotation = normalizeRotationSettings(await this.setting('trust.key_rotation'));
    return {
      keys,
      key_rotation: rotation,
      rotation_alerts: keyAlerts(keys, rotation),
      key_provider: normalizeKeyProviderSettings(await this.setting('trust.key_provider')),
      verifiable_credential: normalizeVcSettings(await this.setting('trust.verifiable_credential')),
      oauth_service: normalizeOAuthSettings(await this.setting('trust.oauth_service')),
    };
  }

  async registerKey(auth: AuthContext, raw: unknown) {
    this.requireAdmin(auth);
    const b = parse(z.object({
      purpose: z.enum(['report_seal', 'qr_label', 'excel_template', 'vendor_update', 'vendor_license', 'mobile_signing', 'file_encryption', 'context']),
      kid: z.string().trim().min(1).max(128),
      provider: z.enum(['local', 'hsm', 'kms', 'pkcs11']).default('local'),
      expires_at: z.string().datetime().nullable().optional(),
    }).strict(), raw);
    const rows = await this.db.queryRows<Record<string, unknown>[]>(Prisma.sql`
      INSERT INTO trust_keys (purpose, kid, provider, expires_at)
      VALUES (${b.purpose}, ${b.kid}, ${b.provider}, ${b.expires_at ?? null})
      ON CONFLICT (purpose, kid) DO UPDATE SET provider = EXCLUDED.provider, expires_at = EXCLUDED.expires_at
      RETURNING purpose, kid, status, provider, created_at, expires_at, verify_until`);
    return rows[0];
  }

  async revokeKey(auth: AuthContext, raw: unknown) {
    this.requireAdmin(auth);
    const b = parse(z.object({
      purpose: z.string().trim().min(1).max(80), kid: z.string().trim().min(1).max(128),
      reason: z.string().trim().min(3).max(500), compromised: z.boolean().default(false),
      verify_days: z.number().int().min(0).max(3650).default(0),
    }).strict(), raw);
    const rows = await this.db.queryRows<Record<string, unknown>[]>(Prisma.sql`
      UPDATE trust_keys SET status = ${b.compromised ? 'compromised' : 'revoked'}, revoked_at = now(),
        revoke_reason = ${b.reason},
        verify_until = ${b.compromised || b.verify_days === 0 ? null : new Date(Date.now() + b.verify_days * 86400000)}
      WHERE purpose = ${b.purpose} AND kid = ${b.kid} AND status IN ('active', 'verify_only')
      RETURNING purpose, kid, status, verify_until`);
    if (!rows[0]) throw problems.notFound('No active key with that purpose and id.');
    await this.db.queryRows(Prisma.sql`SELECT notify('passkey_revoked', 'user', ${auth.user.id}::uuid,
      ARRAY[${auth.user.id}::uuid], 'Trust key revoked', ${`${b.purpose}/${b.kid}: ${b.reason}`}, NULL) AS n`).catch(() => []);
    return rows[0];
  }

  async createOAuthClient(auth: AuthContext, raw: unknown) {
    this.requireAdmin(auth);
    const cfg = normalizeOAuthSettings(await this.setting('trust.oauth_service'));
    if (!cfg.enabled) throw problems.forbidden('action_forbidden', 'The OAuth service API is turned off.');
    const b = parse(z.object({
      name: z.string().trim().min(1).max(120),
      scopes: z.array(z.string().trim().min(1).max(80)).min(1).max(50),
      quota_per_minute: z.number().int().min(1).max(100000).optional(),
    }).strict(), raw);
    const { secret, hash } = newClientSecret();
    const rows = await this.db.queryRows<{ id: string }[]>(Prisma.sql`
      INSERT INTO oauth_service_clients (name, secret_hash, scopes, quota_per_minute, created_by)
      VALUES (${b.name}, ${hash}, ${b.scopes}::text[], ${b.quota_per_minute ?? cfg.default_quota_per_minute}, ${auth.user.id}::uuid)
      RETURNING id::text AS id`);
    return { client_id: rows[0]!.id, client_secret: secret, scopes: b.scopes, note: 'Shown once; only its hash is stored.' };
  }

  /** OAuth client-credentials grant: scoped, short-lived, refused while the slice is off. */
  async oauthToken(raw: unknown) {
    const cfg = normalizeOAuthSettings(await this.setting('trust.oauth_service'));
    const b = parse(z.object({
      grant_type: z.literal('client_credentials'), client_id: z.string().uuid(),
      client_secret: z.string().min(1).max(500), scope: z.string().trim().min(1).max(80),
    }).strict(), raw);
    // secret_hash is never read by the app role: the definer function compares
    // the hash of the presented secret where the stored hash lives and answers
    // the client facts with secret_ok only.
    const rows = await this.db.queryRows<{ id: string; scopes: string[]; quota_per_minute: number; revoked_at: Date | null; secret_ok: boolean }[]>(Prisma.sql`
      SELECT id::text AS id, scopes, quota_per_minute, revoked_at, secret_ok
      FROM trust_oauth_client_verify(${b.client_id}::uuid, ${hashSecret(b.client_secret)})`).catch(() => []);
    const c = rows[0];
    const verdict = authorizeVerifiedClient(cfg,
      c ? { id: c.id, scopes: c.scopes, quota_per_minute: c.quota_per_minute, revoked_at: c.revoked_at?.toISOString() ?? null, secret_ok: c.secret_ok } : null,
      b.scope);
    if (!verdict.ok) throw problems.forbidden('action_forbidden', `OAuth grant refused: ${verdict.reason}.`);
    return { token_type: 'Bearer', scope: b.scope, expires_in: verdict.expires_in, client_id: b.client_id };
  }

  async revokeDevice(auth: AuthContext, raw: unknown) {
    this.requireAdmin(auth);
    const b = parse(z.object({
      device_id: z.string().trim().min(1).max(128), user_id: z.string().uuid().optional(),
      reason: z.string().trim().min(3).max(500),
    }).strict(), raw);
    await this.db.execute(Prisma.sql`
      INSERT INTO mobile_device_revocations (device_id, user_id, reason)
      VALUES (${b.device_id}, ${b.user_id ?? auth.user.id}::uuid, ${b.reason})
      ON CONFLICT (device_id) DO UPDATE SET reason = ${b.reason}, revoked_at = now()`);
    return { device_id: b.device_id, revoked: true, wipe: 'required_on_next_contact' };
  }

  /**
   * The one settings write door behind Settings > Security > Trust: the admin enters data and
   * activates; each slice is normalized by its own rule and stored in the settings table with the
   * reason. Enabling a slice without its required data is refused here, never half-activated.
   */
  async saveSettings(auth: AuthContext, raw: unknown) {
    this.requireAdmin(auth);
    const b = parse(z.object({
      reason: z.string().trim().min(3).max(500),
      key_rotation: z.unknown().optional(),
      key_provider: z.unknown().optional(),
      verifiable_credential: z.unknown().optional(),
      oauth_service: z.unknown().optional(),
    }).strict(), raw);
    const writes: [string, unknown][] = [];
    if (b.key_rotation !== undefined) writes.push(['trust.key_rotation', normalizeRotationSettings(b.key_rotation)]);
    if (b.key_provider !== undefined) {
      const cfg = normalizeKeyProviderSettings(b.key_provider);
      if (cfg.imposed) {
        for (const [purpose, c] of Object.entries(cfg.by_purpose)) {
          if (c.provider !== 'local' && (!c.key_id || !c.endpoint)) {
            throw problems.badRequest(`Key provider for ${purpose} needs key_id and endpoint before it can be imposed.`);
          }
        }
      }
      writes.push(['trust.key_provider', cfg]);
    }
    if (b.verifiable_credential !== undefined) {
      const cfg = normalizeVcSettings(b.verifiable_credential);
      if (cfg.external_consumer_enabled && !cfg.issuer_did) {
        throw problems.badRequest('Verifiable credentials need an issuer DID before activation.');
      }
      writes.push(['trust.verifiable_credential', cfg]);
    }
    if (b.oauth_service !== undefined) writes.push(['trust.oauth_service', normalizeOAuthSettings(b.oauth_service)]);
    if (!writes.length) throw problems.badRequest('No trust setting was given.');
    for (const [key, value] of writes) {
      await this.db.execute(Prisma.sql`
        INSERT INTO settings (key, value, description, updated_at)
        VALUES (${key}, ${JSON.stringify(value)}::jsonb, ${`Trust setting saved from Settings > Security > Trust: ${b.reason}`}, now())
        ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`);
    }
    return this.status();
  }

  /** Live test of the configured external signer for one purpose, from the admin screen. */
  async testKeyProvider(auth: AuthContext, raw: unknown) {
    this.requireAdmin(auth);
    const b = parse(z.object({ purpose: z.string().trim().min(1).max(80) }).strict(), raw);
    const cfg = normalizeKeyProviderSettings(await this.setting('trust.key_provider'));
    const probe = Buffer.from(`trust-key-provider-test:${b.purpose}:${new Date().toISOString()}`, 'utf8');
    const r = await signWithProvider(cfg, b.purpose, probe, {
      localSign: () => { throw new Error('local signing is not a provider test'); },
      external: httpExternalSigner(),
    });
    return { purpose: b.purpose, provider: r.provider, signature_bytes: r.signature.length, tested_at: new Date().toISOString() };
  }

  async deviceWipeReport(raw: unknown) {
    const b = parse(z.object({
      device_id: z.string().trim().min(1).max(128),
      wiped_entries: z.number().int().min(0), wiped_actions: z.number().int().min(0),
    }).strict(), raw);
    const rows = await this.db.queryRows<{ device_id: string }[]>(Prisma.sql`
      UPDATE mobile_device_revocations SET wipe_reported_at = now(),
        wiped_entries = ${b.wiped_entries}, wiped_actions = ${b.wiped_actions}
      WHERE device_id = ${b.device_id} RETURNING device_id`);
    if (!rows[0]) throw problems.notFound('That device is not revoked.');
    return { device_id: b.device_id, wipe_recorded: true };
  }
}
