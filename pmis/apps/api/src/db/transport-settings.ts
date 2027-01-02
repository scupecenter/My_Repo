import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { decryptSecret, encryptSecret, parseEncKey } from '../common/totp';
import { applyContext, jobContext } from '../common/context';
import type { AppConfig, MailConfig, WebPushConfig } from '../config/config';
import type { DbService } from './db.service';
import { mapDbError } from '../common/db-errors';
import { ProblemException, problems } from '../common/problem';
import { parse } from '../common/zod';

/**
 * The sealed SMTP and VAPID settings (migrations 12225/12412). The admin enters the complete values in
 * Settings, switches the channel on and saves: the channel then works at once from these values, with no
 * server environment file and no restart. The secret is sealed here (AES-256-GCM, the channel is the
 * authenticated data, the same pattern as outbound_channels.secret_enc) and is never returned to a screen
 * (has_secret only); the runtime reads it inside the server through the signed notification_transport job
 * door (loadTransportRuntime). Both rows start OFF; while a row is off, incomplete or cleared the channel
 * stays off (fail-closed) — there is no server-environment fallback. JOBS is untouched.
 */
export type TransportChannel = 'smtp' | 'vapid';

const smtpConfig = z
  .object({
    provider: z.enum(['smtp', 'resend', 'sendgrid', 'mailgun']).optional(),
    from_name: z.string().max(200).optional(),
    domain: z.string().regex(/^[A-Za-z0-9.-]{1,253}$/).optional(),
    api_base: z.string().regex(/^https:\/\/[^\s]+$/).max(500).optional(),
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

/** GET the stored row (masked: has_secret only; effective_enabled is the stored switch, activation_gate is settings). */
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
  // 99985: one permission per secret — saving the SMTP/VAPID secret needs that
  // secret's own edit right (System Admins pass), not settings admin alone.
  // Guarded so a database that has not applied 99985 yet keeps today's door.
  const can = await db.tx.$queryRaw<{ ok: boolean }[]>(
    Prisma.sql`SELECT CASE WHEN to_regprocedure('public.secret_can(text,text)') IS NULL THEN true
                          ELSE public.secret_can(${'transport.' + channel}::text, 'edit') END AS ok`)
    .then((r) => r[0]?.ok === true).catch(() => true);
  if (!can) {
    throw new ProblemException(403, 'action_forbidden', {
      detail: `You do not hold the permission for the ${channel} secret.`,
    });
  }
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

/** The switched-on settings as the runtime uses them; the secret exists only inside this process. */
export interface TransportRuntime {
  enabled: true;
  config: Record<string, unknown>;
  secret: string | null;
}

/**
 * Loads the channel settings when the admin switched them on in Settings (migration 12412), decrypting the
 * sealed secret in-process. Null when the row is off, incomplete or unreadable: the caller then stays off
 * (fail-closed, never a server-environment fallback). The read carries the signed notification_transport job context,
 * so no signed-in session can call the door; the secret never reaches a response or a log.
 */
export async function loadTransportRuntime(db: DbService, config: AppConfig, channel: TransportChannel): Promise<TransportRuntime | null> {
  try {
    const rows = await db.client.$transaction(async (tx) => {
      await applyContext(tx, jobContext('notification_transport'));
      return tx.$queryRaw<{ j: Record<string, unknown> | null }[]>(
        Prisma.sql`SELECT notification_transport_runtime(${channel}::text) AS j`);
    });
    const j = rows[0]?.j;
    if (!j || j.enabled !== true) return null;
    let secret: string | null = null;
    if (typeof j.secret_enc === 'string' && j.secret_enc !== '') {
      const key = parseEncKey(config.totpEncKey);
      if (!key) return null;
      secret = decryptSecret(key, `notification-transport:${channel}`, j.secret_enc).toString('utf8');
    }
    const cfg = (j.config ?? {}) as Record<string, unknown>;
    return { enabled: true, config: cfg, secret };
  } catch {
    return null;
  }
}

const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

/**
 * Stored SMTP row -> the mail sender config, or null when a required field is missing
 * (TEST2 P01 mapper, kept fail-closed here: null means the channel stays off, never an
 * environment fallback). The sealed password never crosses an unencrypted connection
 * without the admin's explicit allow_plain_auth consent in Settings.
 */
export function smtpFromTransport(rt: TransportRuntime | null): MailConfig | null {
  if (!rt) return null;
  const c = rt.config;
  const host = str(c.host);
  const from = str(c.from);
  const port = typeof c.port === 'number' ? c.port : Number(c.port);
  const tls = c.tls === 'tls' || c.tls === 'none' ? c.tls : c.tls === 'starttls' ? 'starttls' : null;
  if (!host || !from || !Number.isInteger(port) || port < 1 || port > 65535 || !tls) return null;
  const username = str(c.username);
  if (username && !rt.secret) return null;
  if (username && tls === 'none' && c.allow_plain_auth !== true) return null;
  return {
    enabled: true,
    host,
    port,
    tls,
    user: username || undefined,
    pass: username ? (rt.secret ?? undefined) : undefined,
    fromAddress: from,
    fromHeader: from,
    rejectUnauthorized: c.verify_certificate !== false,
    allowPlainAuth: c.allow_plain_auth === true,
    timeoutMs: typeof c.timeout_ms === 'number' ? c.timeout_ms : 15_000,
    heloName: str(c.helo_name) || 'workspace.localdomain',
  };
}

/** Stored VAPID row -> the web-push config, or null when a required field is missing (fail-closed). */
export function vapidFromTransport(rt: TransportRuntime | null): WebPushConfig | null {
  if (!rt) return null;
  const publicKey = str(rt.config.public_key);
  const subject = str(rt.config.subject);
  if (!publicKey || !subject || !rt.secret) return null;
  return { enabled: true, publicKey, privateKey: rt.secret, subject };
}

export interface MailApiTransportConfig {
  provider: 'resend' | 'sendgrid' | 'mailgun';
  apiKey: string; fromAddress: string; fromName: string;
  domain: string; apiBase: string; timeoutMs: number;
}

/** Stored mail-API row -> the provider config, or null when SMTP/not complete. */
export function mailApiFromTransport(rt: TransportRuntime | null): MailApiTransportConfig | null {
  if (!rt) return null;
  const c = rt.config;
  const provider = str(c.provider);
  if (provider !== 'resend' && provider !== 'sendgrid' && provider !== 'mailgun') return null;
  const from = str(c.from);
  if (!from || !rt.secret) return null;
  if (provider === 'mailgun' && !str(c.domain)) return null;
  return { provider, apiKey: rt.secret, fromAddress: from, fromName: str(c.from_name),
    domain: str(c.domain), apiBase: str(c.api_base),
    timeoutMs: typeof c.timeout_ms === 'number' ? c.timeout_ms : 15_000 };
}
