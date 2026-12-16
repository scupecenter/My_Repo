import { Inject, Injectable } from '@nestjs/common';
import { APP_CONFIG } from '../config/config';
import type { AppConfig } from '../config/config';
import { createHmac } from 'node:crypto';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { StepUpService } from '../auth/step-up.service';
import type { AuthContext } from '../auth/auth.types';
import { encryptSecret, decryptSecret, parseEncKey } from '../common/totp';
import { parseIfMatch } from '../common/etag';
import { mapDbError } from '../common/db-errors';
import { problems, ProblemException } from '../common/problem';
import { parse, uuidSchema } from '../common/zod';
import { DbService } from '../db/db.service';
import { applyContext, jobContext } from '../common/context';

// Calls (migration 8064, contract 0.15.8064): voice, video and group calls in Connect, over LiveKit, behind
// calls.features (off by default). The database keeps the ledger and the configuration; this service mints the
// room token: a HMAC-SHA256 JWT (the LiveKit access token format), signed in-process with the configured key pair.
// No new dependency: node:crypto is enough.

const startBody = z.object({
  kind: z.enum(['direct', 'channel', 'meeting']),
  ref_id: z.guid(),
}).strict();
const featuresBody = z.object({
  reason: z.string().trim().min(3).max(500),
  value: z.record(z.string(), z.unknown()),
}).strict();
const configBody = z.object({
  reason: z.string().trim().min(3).max(500),
  url: z.url().max(500).optional(),
  api_key: z.string().trim().min(1).max(200).optional(),
  secret: z.string().min(1).max(500).optional(),
  clear_secret: z.boolean().optional(),
}).strict();

/** Seconds a room token stays good. */
const TOKEN_TTL = 900;

const b64url = (b: Buffer | string): string => Buffer.from(b).toString('base64url');

/** The LiveKit access token: a plain HS256 JWT whose `video` claim carries the room grants. */
export function mintCallToken(apiKey: string, secret: string, room: string, identity: string, name: string, ttlSeconds = TOKEN_TTL): string {
  const now = Math.floor(Date.now() / 1000);
  const header = b64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const payload = b64url(JSON.stringify({
    iss: apiKey,
    sub: identity,
    name,
    nbf: now - 10,
    exp: now + ttlSeconds,
    video: { roomJoin: true, room, canPublish: true, canSubscribe: true },
  }));
  const sig = createHmac('sha256', secret).update(`${header}.${payload}`).digest('base64url');
  return `${header}.${payload}.${sig}`;
}

@Injectable()
export class CallsService {
  constructor(
    private readonly db: DbService,
    private readonly stepUp: StepUpService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  private encKey(): Buffer {
    const k = parseEncKey(this.config.totpEncKey);
    if (!k) throw new ProblemException(500, 'internal_error', { detail: 'The secret key is not configured.' });
    return k;
  }

  async features(): Promise<Record<string, unknown>> {
    const rows = await this.db.tx.$queryRaw<{ f: Record<string, unknown> }[]>`SELECT public.calls_features() AS f`;
    return rows[0]?.f ?? { enabled: false };
  }

  async featuresState(): Promise<Record<string, unknown>> {
    try {
      const rows = await this.db.tx.$queryRaw<{ r: Record<string, unknown> }[]>`SELECT calls_features_state() AS r`;
      return rows[0]!.r;
    } catch (e) {
      throw mapDbError(e) ?? e;
    }
  }

  async setFeatures(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<Record<string, unknown>> {
    const b = parse(featuresBody, raw);
    const etag = parseIfMatch(ifMatch);
    await this.stepUp.require(auth);
    try {
      const rows = await this.db.tx.$queryRaw<{ r: Record<string, unknown> }[]>(
        Prisma.sql`SELECT admin_set_calls_features(${JSON.stringify(b.value)}::jsonb, ${b.reason}::text, ${etag}::int) AS r`);
      return rows[0]!.r;
    } catch (e) {
      throw mapDbError(e) ?? e;
    }
  }

  async configState(): Promise<Record<string, unknown>> {
    try {
      const rows = await this.db.tx.$queryRaw<{ r: Record<string, unknown> }[]>`SELECT calls_config_json() AS r`;
      return rows[0]!.r;
    } catch (e) {
      throw mapDbError(e) ?? e;
    }
  }

  async setConfig(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<Record<string, unknown>> {
    const b = parse(configBody, raw);
    const etag = parseIfMatch(ifMatch);
    await this.stepUp.require(auth);
    const enc = b.secret ? encryptSecret(this.encKey(), 'calls:server', Buffer.from(b.secret, 'utf8')) : null;
    try {
      const rows = await this.db.tx.$queryRaw<{ r: Record<string, unknown> }[]>(
        Prisma.sql`SELECT admin_set_calls_config(${b.url ?? null}::text, ${b.api_key ?? null}::text, ${enc}::text, ${b.clear_secret ?? false}::boolean, ${b.reason}::text, ${etag}::int) AS r`);
      return rows[0]!.r;
    } catch (e) {
      throw mapDbError(e) ?? e;
    }
  }

  /** Start or return the live call of a conversation. */
  async start(auth: AuthContext, raw: unknown): Promise<Record<string, unknown>> {
    const b = parse(startBody, raw);
    try {
      const rows = await this.db.tx.$queryRaw<{ r: string }[]>(Prisma.sql`SELECT call_start(${b.kind}::text, ${b.ref_id}::uuid) AS r`);
      return this.state(rows[0]!.r);
    } catch (e) {
      throw mapDbError(e) ?? e;
    }
  }

  async state(id: string): Promise<Record<string, unknown>> {
    if (!uuidSchema.safeParse(id).success) throw problems.notFound();
    try {
      const rows = await this.db.tx.$queryRaw<{ r: Record<string, unknown> }[]>(Prisma.sql`SELECT call_state(${id}::uuid) AS r`);
      return rows[0]!.r;
    } catch (e) {
      throw mapDbError(e) ?? e;
    }
  }

  async liveFor(kind: string | undefined, ref: string | undefined): Promise<{ id: string | null }> {
    if (!kind || !['direct', 'channel', 'meeting'].includes(kind) || !ref || !uuidSchema.safeParse(ref).success) {
      throw problems.validation([{ path: '/ref_id', code: 'required', message: 'kind and ref_id are required.' }]);
    }
    const rows = await this.db.tx.$queryRaw<{ r: string | null }[]>(Prisma.sql`SELECT call_live_for(${kind}::text, ${ref}::uuid) AS r`);
    return { id: rows[0]?.r ?? null };
  }

  async end(id: string): Promise<void> {
    if (!uuidSchema.safeParse(id).success) throw problems.notFound();
    try {
      await this.db.tx.$executeRaw(Prisma.sql`SELECT call_end(${id}::uuid)`);
    } catch (e) {
      throw mapDbError(e) ?? e;
    }
  }

  /**
   * Mint the room token for one call. The membership proof is the call_join door in the caller's own transaction;
   * the configuration (with the encrypted secret) is read in a transaction of its own with the signed job context
   * calls_token, the only proof calls_config_for_token accepts without a signed-in admin.
   */
  async token(auth: AuthContext, id: string): Promise<{ token: string; url: string; room: string; ttl_seconds: number }> {
    if (!uuidSchema.safeParse(id).success) throw problems.notFound();
    let room: string;
    try {
      const rows = await this.db.tx.$queryRaw<{ r: string }[]>(Prisma.sql`SELECT call_join(${id}::uuid) AS r`);
      room = rows[0]!.r;
    } catch (e) {
      throw mapDbError(e) ?? e;
    }
    const cfgRows = await this.db.client.$transaction(async (tx) => {
      await applyContext(tx, jobContext('calls_token'));
      return tx.$queryRaw<{ r: { url: string; api_key: string; secret_enc: string | null } }[]>(Prisma.sql`SELECT calls_config_for_token() AS r`);
    });
    const cfg = cfgRows[0]?.r;
    if (!cfg || !cfg.url || !cfg.api_key || !cfg.secret_enc) {
      throw new ProblemException(409, 'invalid_transition', { detail: 'The call server is not configured yet (Settings > Connect > Calls).' });
    }
    let secret: string;
    try {
      secret = decryptSecret(this.encKey(), 'calls:server', cfg.secret_enc).toString('utf8');
    } catch {
      throw new ProblemException(500, 'internal_error', { detail: 'The stored call secret cannot be read.' });
    }
    const name = auth.user.displayName ?? auth.user.id;
    return { token: mintCallToken(cfg.api_key, secret, room, auth.user.id, name), url: cfg.url, room, ttl_seconds: TOKEN_TTL };
  }
}
