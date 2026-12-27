import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { decryptSecret, encryptSecret, parseEncKey } from '../common/totp';
import type { AppConfig, WebPushConfig } from '../config/config';
import type { DbService } from './db.service';
import { mapDbError } from '../common/db-errors';
import { problems } from '../common/problem';
import { parse } from '../common/zod';

/**
 * The sealed dormant store for the SMTP and VAPID settings (migration 12225). The admin enters the complete
 * values in Settings; the secret is sealed here (AES-256-GCM, the channel is the authenticated data, the
 * same pattern as outbound_channels.secret_enc) and never returned. Nothing is activated: both rows start
 * OFF, the runtime still reads SMTP/VAPID only from the server environment, and the stored choice takes
 * effect only when that activation gate is lifted. JOBS is untouched.
 */
export type TransportChannel = 'smtp' | 'vapid';

const smtpConfig = z
  .object({
    host: z.string().regex(/^[A-Za-z0-9.-]{1,253}$/).optional(),
    port: z.number().int().min(1).max(65535).optional(),
    tls: z.enum(['starttls', 'tls', 'none']).optional(),
    from: z.string().regex(/^[^@\s]+@[^@\s.]+(?:\.[^@\s.]+)+$/).max(320).optional(),
    username: z.string().max(320).optional(),
    verify_certificate: z.boolean().optional(),
    timeout_ms: z.number().int().min(1000).max(120000).optional(),
    helo_name: z.string().regex(/^[A-Za-z0-9.-]{1,253}$/).optional(),
    allow_plain_auth: z.boolean().optional(),
  })
  .strict();
const vapidConfig = z
  .object({
    public_key: z.string().regex(/^[A-Za-z0-9_-]{80,100}$/).optional(),
    subject: z.string().regex(/^(mailto:[^@\s]+@[^@\s]+|https:\/\/[^\s]+)$/).max(320).optional(),
  })
  .strict();
const saveSchema = (channel: TransportChannel) =>
  z
    .object({
      enabled: z.boolean(),
      config: channel === 'smtp' ? smtpConfig : vapidConfig,
      secret: z.string().min(1).max(500).optional(),
      clear_secret: z.boolean().optional(),
      reason: z.string().trim().min(3).max(500),
      version: z.number().int().min(0).optional(),
    })
    .strict();

async function run(db: DbService, sql: Prisma.Sql): Promise<Record<string, unknown>> {
  try {
    const rows = await db.tx.$queryRaw<{ j: Record<string, unknown> }[]>(sql);
    return rows[0]!.j;
  } catch (e) {
    const p = mapDbError(e);
    if (p) throw p;
    throw e;
  }
}

/** GET the stored row (masked: has_secret only, effective_enabled always false while the gate stands). */
export function getTransport(db: DbService, channel: TransportChannel): Promise<Record<string, unknown>> {
  return run(db, Prisma.sql`SELECT admin_notification_transport(${channel}::text) AS j`);
}

/** PUT the stored row: validate, seal the secret write-only, save through the admin door (audited, no secret). */
export async function saveTransport(
  db: DbService,
  config: AppConfig,
  channel: TransportChannel,
  raw: unknown,
): Promise<Record<string, unknown>> {
  const b = parse(saveSchema(channel), raw);
  if (channel === 'vapid' && b.secret && !/^[A-Za-z0-9_-]{40,50}$/.test(b.secret)) {
    throw problems.validation([{ path: '/secret', code: 'invalid', message: 'The VAPID private key.' }]);
  }
  let enc: string | null = null;
  if (b.secret) {
    const key = parseEncKey(config.totpEncKey);
    if (!key) throw problems.badRequest('The encryption key is not configured.');
    enc = encryptSecret(key, `notification-transport:${channel}`, Buffer.from(b.secret, 'utf8'));
  }
  return run(
    db,
    Prisma.sql`SELECT admin_save_notification_transport(${channel}::text, ${b.enabled}::boolean,
      ${JSON.stringify(b.config)}::jsonb, ${enc}::text, ${b.clear_secret ?? false}::boolean,
      ${b.reason}::text, ${b.version ?? null}::integer) AS j`,
  );
}

export interface TransportRuntime {
  enabled: boolean;
  config: Record<string, unknown>;
  secret: string | null;
}

/**
 * The enabled sealed Settings row for the sender, secret unsealed in-server only.
 * Null when OFF/incomplete/unreadable. There is NO environment fallback (package 8):
 * callers stay OFF until the admin saves and switches the row on in Settings.
 */
export async function runtimeTransport(
  db: DbService, config: AppConfig, channel: TransportChannel,
): Promise<TransportRuntime | null> {
  try {
    const rows = await db.client.$queryRaw<{ j: Record<string, unknown> | null }[]>(
      Prisma.sql`SELECT notification_transport_runtime(${channel}::text) AS j`);
    const j = rows[0]?.j;
    if (!j || j.enabled !== true) return null;
    let secret: string | null = null;
    if (typeof j.secret_enc === 'string' && j.secret_enc) {
      const key = parseEncKey(config.totpEncKey);
      if (!key) return null;
      secret = decryptSecret(key, `notification-transport:${channel}`, j.secret_enc).toString('utf8');
    }
    return { enabled: true, config: (j.config ?? {}) as Record<string, unknown>, secret };
  } catch { return null; }
}

const tstr = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

/** Stored VAPID row -> web-push config, or null when a required field is missing. */
export function vapidFromTransport(rt: TransportRuntime | null): WebPushConfig | null {
  if (!rt) return null;
  const publicKey = tstr(rt.config.public_key);
  const subject = tstr(rt.config.subject);
  if (!publicKey || !subject || !rt.secret) return null;
  if (!/^(mailto:[^@\s]+@[^@\s]+|https:\/\/[^\s]+)$/.test(subject)) return null;
  return { enabled: true, publicKey, privateKey: rt.secret, subject };
}
