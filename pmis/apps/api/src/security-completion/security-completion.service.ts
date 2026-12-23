import { Inject, Injectable, Logger } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import type { AuthContext } from '../auth/auth.types';
import { StepUpService } from '../auth/step-up.service';
import { mapDbError } from '../common/db-errors';
import { ProblemException, problems } from '../common/problem';
import { decryptSecret, encryptSecret, parseEncKey } from '../common/totp';
import { parse } from '../common/zod';
import { APP_CONFIG, type AppConfig } from '../config/config';
import { openPushKey, sealPushKey } from '../connect-mobile/push-crypto';
import { DbService } from '../db/db.service';
import { makeVault } from '../integrations/framework/secret-vault';
import { bounceDedupKey, normaliseBounceEvents, verifyBounceSignature } from './mail-bounce';
import { SECRET_DEFS, secretDef } from './secret-registry';

const reason = z.string().trim().min(3).max(1000);
const rotateBody = z.object({ reason }).strict();
const bounceCfgBody = z.object({
  reason,
  enabled: z.boolean(),
  provider: z.enum(['generic', 'resend', 'sendgrid', 'mailgun', 'ses']),
  suppress_hard_bounce: z.boolean(),
  suppress_complaint: z.boolean(),
  suppress_dropped: z.boolean(),
  soft_bounce_threshold: z.number().int().min(1).max(100),
  soft_window_days: z.number().int().min(1).max(90),
  notify_admins: z.boolean(),
  exempt_mandatory: z.boolean(),
  suppression_days: z.number().int().min(0).max(3650),
  rate_limit_per_minute: z.number().int().min(1).max(10000),
}).strict();
const buildGuardBody = z.object({
  reason,
  dispatch_per_hour: z.number().int().min(1).max(100),
  exchange_per_15min: z.number().int().min(1).max(500),
  release_per_hour: z.number().int().min(1).max(500),
  token_ttl_minutes: z.number().int().min(5).max(30),
}).strict();
const suppressionBody = z.object({
  reason,
  address: z.string().trim().toLowerCase().max(320).regex(/^[^\s@]+@[^\s@.]+\.[^\s@]+$/),
  active: z.boolean(),
}).strict();

/**
 * Security completion (99985): per-secret permissions with rotation wired for
 * every sealed store, the signed mail bounce/complaint webhook with its
 * suppression list, and build-trigger attempt audit. Secret values are
 * unsealed only inside this process during rotation; no answer ever carries
 * one — except a newly generated bounce signing secret, shown once to the
 * admin who rotated it so it can be entered at the provider.
 */
@Injectable()
export class SecurityCompletionService {
  private readonly log = new Logger('SecurityCompletion');
  private webhookHits: number[] = [];

  constructor(
    private readonly db: DbService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly stepUp: StepUpService,
  ) {}

  private async one<T>(sql: Prisma.Sql): Promise<T> {
    try {
      const rows = await this.db.tx.$queryRaw<{ r: T }[]>(sql);
      return rows[0]!.r;
    } catch (e) {
      const p = mapDbError(e);
      if (p) throw p;
      throw e;
    }
  }

  private encKey(): Buffer {
    const k = parseEncKey(this.config.totpEncKey);
    if (!k) throw problems.badRequest('The encryption key is not configured.');
    return k;
  }

  // ---------------------------------------------------------- secret registry
  async secrets(): Promise<Record<string, unknown>> {
    const inv = await this.one<{ items: Array<Record<string, unknown>> }>(
      Prisma.sql`SELECT secret_inventory() AS r`);
    const items = (inv.items ?? []).map((i) => {
      const def = secretDef(String(i.key));
      return {
        ...i,
        label_en: def?.labelEn ?? String(i.key),
        label_ar: def?.labelAr ?? String(i.key),
        rotation: def?.rotation ?? 'rewrap',
        replace_screen: def?.replaceScreen ?? null,
      };
    });
    return { items, catalogue: SECRET_DEFS.map((d) => d.key) };
  }

  /**
   * Rotate one secret: rewrap its envelope under the active key (fresh IV;
   * integration vault envelopes move to the active master key), or generate a
   * fresh bounce signing secret. Step-up plus the secret's own edit
   * permission (checked again in the database doors).
   */
  async rotateSecret(auth: AuthContext, key: string, raw: unknown): Promise<Record<string, unknown>> {
    const b = parse(rotateBody, raw);
    const def = secretDef(key);
    if (!def) throw problems.notFound('The secret does not exist.');
    await this.stepUp.require(auth);
    if (def.rotation === 'replace') {
      throw new ProblemException(409, 'invalid_transition', {
        detail: `This secret rotates by replacement on its own screen: ${def.replaceScreen}`,
      });
    }
    if (def.rotation === 'generate') {
      const fresh = randomBytes(32).toString('base64url');
      const sealed = encryptSecret(this.encKey(), 'mail-bounce-webhook', Buffer.from(fresh, 'utf8'));
      await this.one(Prisma.sql`SELECT secret_envelope_put(${key}::text, ${sealed}::text, ${null}::text, ${b.reason}::text) AS r`);
      // Shown once, to the rotating admin only, to enter at the provider.
      return { key, rotated: true, signing_secret_once: fresh };
    }
    const envelope = await this.one<string | null>(
      Prisma.sql`SELECT secret_envelope_get(${key}::text) AS r`);
    if (!envelope) {
      throw new ProblemException(409, 'invalid_transition', {
        detail: 'No secret is stored yet. Enter it on its settings screen first, then rotate.',
      });
    }
    const { sealed, keyId } = this.rewrap(key, envelope);
    const r = await this.one<Record<string, unknown>>(
      Prisma.sql`SELECT secret_envelope_put(${key}::text, ${sealed}::text, ${keyId}::text, ${b.reason}::text) AS r`);
    return { ...r, rotation: 'rewrap' };
  }

  private rewrap(key: string, envelope: string): { sealed: string; keyId: string | null } {
    const enc = this.encKey();
    if (key.startsWith('transport.')) {
      const channel = key.slice('transport.'.length);
      const plain = decryptSecret(enc, `notification-transport:${channel}`, envelope);
      return { sealed: encryptSecret(enc, `notification-transport:${channel}`, plain), keyId: null };
    }
    if (key.startsWith('ai.write.')) {
      const plain = decryptSecret(enc, 'ai_write_keys', envelope);
      return { sealed: encryptSecret(enc, 'ai_write_keys', plain), keyId: null };
    }
    if (key.startsWith('mobile.push.') || key === 'mobile.build.github_token') {
      const provider = key === 'mobile.build.github_token' ? 'github_token' : key.slice('mobile.push.'.length);
      const plain = openPushKey(this.config.totpEncKey, provider as 'apns', envelope);
      return { sealed: sealPushKey(this.config.totpEncKey, provider as 'apns', plain), keyId: null };
    }
    if (key.startsWith('integrations.')) {
      const connKey = key.slice('integrations.'.length);
      const vault = makeVault(this.config.fileEnc, enc);
      try {
        return { sealed: vault.rotate(connKey, envelope), keyId: vault.activeKeyId };
      } catch {
        // Legacy envelopes carry the provider kind as authenticated data.
        throw new ProblemException(409, 'invalid_transition', {
          detail: 'This connection secret uses a legacy envelope. Re-enter it on the integration screen to move it into the vault, then rotate.',
        });
      }
    }
    throw problems.notFound('The secret does not exist.');
  }

  // ---------------------------------------------------------- mail bounce
  async bounceState(): Promise<Record<string, unknown>> {
    return this.one(Prisma.sql`SELECT mail_suppressions_list(${200}::int) AS r`);
  }

  async saveBounceCfg(auth: AuthContext, raw: unknown): Promise<Record<string, unknown>> {
    const { reason: why, ...cfg } = parse(bounceCfgBody, raw);
    await this.stepUp.require(auth);
    return this.one(Prisma.sql`SELECT mail_bounce_cfg_save(${JSON.stringify(cfg)}::jsonb, ${why}::text) AS r`);
  }

  async setSuppression(auth: AuthContext, raw: unknown): Promise<Record<string, unknown>> {
    const b = parse(suppressionBody, raw);
    await this.stepUp.require(auth);
    return this.one(Prisma.sql`SELECT mail_suppression_set(${b.address}::text, ${b.active}::boolean, ${b.reason}::text) AS r`);
  }

  /**
   * The provider webhook (public door): signature first, then normalise,
   * then record through the database door. Every refusal answers the same
   * 401 and records nothing; a redelivered event is a duplicate, not a
   * second suppression hit.
   */
  async bounceWebhook(
    headers: Record<string, string | string[] | undefined>,
    rawBody: Buffer | undefined,
  ): Promise<{ http: number; body: Record<string, unknown> }> {
    const refused = { http: 401, body: { code: 'unauthenticated', detail: 'Not accepted.' } };
    const cfgRows = await this.db.client.$queryRaw<{ r: Record<string, unknown> }[]>(
      Prisma.sql`SELECT mail_bounce_cfg() AS r`).catch(() => []);
    const cfg = cfgRows[0]?.r ?? {};
    if (cfg.enabled !== true) return refused;
    const now = Date.now();
    this.webhookHits = this.webhookHits.filter((t) => now - t < 60_000);
    const limit = typeof cfg.rate_limit_per_minute === 'number' ? cfg.rate_limit_per_minute : 120;
    if (this.webhookHits.length >= limit) {
      return { http: 429, body: { code: 'rate_limited', detail: 'Not accepted.' } };
    }
    this.webhookHits.push(now);
    const h = (n: string): string | undefined => {
      const v = headers[n];
      return Array.isArray(v) ? v[0] : v;
    };
    const raw = rawBody?.toString('utf8') ?? '';
    if (!raw || raw.length > 256_000) return refused;
    const sealedRows = await this.db.client.$queryRaw<{ r: string | null }[]>(
      Prisma.sql`SELECT mail_bounce_secret_for_server() AS r`).catch(() => []);
    const sealed = sealedRows[0]?.r;
    if (!sealed) return refused;
    let secret: string;
    try {
      secret = decryptSecret(this.encKey(), 'mail-bounce-webhook', sealed).toString('utf8');
    } catch {
      return refused;
    }
    if (!verifyBounceSignature(secret, h('x-mail-timestamp'), raw, h('x-mail-signature'), now)) {
      this.log.warn('mail bounce webhook refused: bad signature or stale timestamp');
      return refused;
    }
    let payload: unknown;
    try {
      payload = JSON.parse(raw) as unknown;
    } catch {
      return refused;
    }
    const provider = typeof cfg.provider === 'string' ? cfg.provider : 'generic';
    const events = normaliseBounceEvents(provider, payload);
    if (events.length === 0) return refused;
    const results: Record<string, unknown>[] = [];
    for (const e of events) {
      const rows = await this.db.client.$queryRaw<{ r: Record<string, unknown> }[]>(
        Prisma.sql`SELECT mail_bounce_record(${provider}::text, ${e.kind}::text, ${e.address}::text,
          ${e.messageId}::text, ${e.detail}::text, ${bounceDedupKey(provider, e, raw)}::text) AS r`);
      results.push(rows[0]!.r);
    }
    return { http: 200, body: { accepted: results.length, results } };
  }

  // ---------------------------------------------------------- build guard
  async buildAttempts(): Promise<Record<string, unknown>> {
    return this.one(Prisma.sql`SELECT mobile_build_attempts_list(${200}::int) AS r`);
  }

  async saveBuildGuardCfg(auth: AuthContext, raw: unknown): Promise<Record<string, unknown>> {
    const { reason: why, ...cfg } = parse(buildGuardBody, raw);
    await this.stepUp.require(auth);
    return this.one(Prisma.sql`SELECT build_guard_cfg_save(${JSON.stringify(cfg)}::jsonb, ${why}::text) AS r`);
  }

  /** Audit one build attempt in its own transaction; never throws. */
  async recordBuildAttempt(args: {
    door: string; platform: string | null; outcome: string;
    reasonCode: string; actorId: string | null; sourceHash: string | null;
  }): Promise<void> {
    try {
      await this.db.client.$queryRaw(Prisma.sql`
        SELECT mobile_build_attempt_record(${args.door}::text, ${args.platform}::text,
          ${args.outcome}::text, ${args.reasonCode}::text, ${args.actorId}::uuid, ${args.sourceHash}::text)`);
    } catch (e) {
      this.log.warn(`build attempt audit failed: ${e instanceof Error ? e.message.split('\n')[0] : 'unknown'}`);
    }
  }

  async buildGuardCfg(): Promise<Record<string, unknown>> {
    const rows = await this.db.client.$queryRaw<{ r: Record<string, unknown> }[]>(
      Prisma.sql`SELECT build_guard_cfg() AS r`).catch(() => []);
    return rows[0]?.r ?? {};
  }
}
