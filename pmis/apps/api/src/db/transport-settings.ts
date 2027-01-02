import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { decryptSecret, encryptSecret, parseEncKey } from '../common/totp';
import type { MailConfig, WebPushConfig } from '../config/config';
import type { AppConfig } from '../config/config';
import type { DbService } from './db.service';
import { mapDbError } from '../common/db-errors';
import { ProblemException, problems } from '../common/problem';
import { parse } from '../common/zod';
import { generateVapidKeys, vapidKeysUsable } from '../common/vapid-keys';
import type { MailApiConfig } from '../mail/mail-api';

/**
 * The sealed SMTP and VAPID settings store (migration 12225; activation gate lifted by
 * TEST2-20261218-28 / P01, migration 9982). The admin enters the complete values in
 * Settings and switches the channel on; the secret is sealed here (AES-256-GCM, the
 * channel is the authenticated data, the same pattern as outbound_channels.secret_enc)
 * and never returned over HTTP. At send time the runtime reads the enabled stored row
 * through the definer door notification_transport_runtime and unseals the secret inside
 * the server only; there is no environment fallback (package 7 repair): entering values in
 * Settings, testing and activating is the whole job — no env file edit and no restart.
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
    // Legacy aliases from the pre-union carrier; canonical names are domain/api_base.
    api_domain: z.string().regex(/^[A-Za-z0-9.-]{1,253}$/).optional(),
    api_host: z.enum(['api.mailgun.net', 'api.eu.mailgun.net']).optional(),
  })
  .strict();
const vapidConfig = z
  .object({
    public_key: z.string().regex(/^[A-Za-z0-9_-]{80,100}$/).optional(),
    subject: z.string().regex(/^(mailto:[^@\s]+@[^@\s]+|https:\/\/[^\s]+)$/).max(320).optional(),
    // Point 23: generate the VAPID pair on the server at first activation.
    generate_vapid: z.boolean().optional(),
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

/** GET the stored row (masked: has_secret only; effective_enabled is the stored truth). */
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
  // Point 23: one click generates the VAPID pair; the private half is sealed
  // below exactly like a typed secret and never returned over HTTP.
  if (channel === 'vapid' && (b.config as { generate_vapid?: boolean }).generate_vapid === true) {
    const keys = generateVapidKeys();
    if (!vapidKeysUsable(keys)) {
      throw new ProblemException(500, 'internal_error', { detail: 'The generated VAPID key pair is not usable.' });
    }
    (b.config as Record<string, unknown>).public_key = keys.publicKey;
    delete (b.config as Record<string, unknown>).generate_vapid;
    b.secret = keys.privateKey;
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

export interface TransportRuntime {
  enabled: boolean;
  config: Record<string, unknown>;
  secret: string | null;
}

/**
 * The enabled stored row for the sender, secret unsealed in-server only. Returns
 * null when the row is off, incomplete, unreadable or the seal does not open —
 * the channel stays off and its status says so,
 * never silently pretending the stored settings are live.
 */
export async function runtimeTransport(
  db: DbService,
  config: AppConfig,
  channel: TransportChannel,
): Promise<TransportRuntime | null> {
  try {
    const rows = await db.client.$queryRaw<{ j: Record<string, unknown> | null }[]>(
      Prisma.sql`SELECT notification_transport_runtime(${channel}::text) AS j`,
    );
    const j = rows[0]?.j;
    if (!j || j.enabled !== true) return null;
    const cfg = (j.config ?? {}) as Record<string, unknown>;
    let secret: string | null = null;
    if (typeof j.secret_enc === 'string' && j.secret_enc) {
      const key = parseEncKey(config.totpEncKey);
      if (!key) return null;
      secret = decryptSecret(key, `notification-transport:${channel}`, j.secret_enc).toString('utf8');
    }
    return { enabled: true, config: cfg, secret };
  } catch {
    return null;
  }
}

const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

/** Stored SMTP row -> the mail sender config, or null when a required field is missing. */
export function smtpFromTransport(rt: TransportRuntime | null): MailConfig | null {
  if (!rt) return null;
  const c = rt.config;
  if (typeof c.provider === 'string' && c.provider !== 'smtp') return null;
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
    pass: rt.secret ?? undefined,
    fromAddress: from,
    fromHeader: from,
    rejectUnauthorized: c.verify_certificate !== false,
    timeoutMs: typeof c.timeout_ms === 'number' ? c.timeout_ms : 15_000,
    heloName: str(c.helo_name) || 'workspace.localdomain',
  };
}

/** Stored VAPID row -> the web-push config, or null when a required field is missing. */
export function vapidFromTransport(rt: TransportRuntime | null): WebPushConfig | null {
  if (!rt) return null;
  const publicKey = str(rt.config.public_key);
  const subject = str(rt.config.subject);
  if (!publicKey || !subject || !rt.secret) return null;
  if (!vapidKeysUsable({ publicKey, privateKey: rt.secret })) return null;
  return { enabled: true, publicKey, privateKey: rt.secret, subject };
}

/** Stored mail-API row -> the provider config, or null when SMTP/not complete. */
export function mailApiFromTransport(rt: TransportRuntime | null): MailApiConfig | null {
  if (!rt) return null;
  const c = rt.config;
  const provider = str(c.provider);
  if (provider !== 'resend' && provider !== 'sendgrid' && provider !== 'mailgun') return null;
  const from = str(c.from);
  if (!from || !rt.secret) return null;
  const domain = str(c.domain) || str(c.api_domain);
  if (provider === 'mailgun' && !domain) return null;
  const apiBase = str(c.api_base) || (c.api_host === 'api.eu.mailgun.net' ? 'https://api.eu.mailgun.net' : '');
  return { provider, apiKey: rt.secret, fromAddress: from, fromName: str(c.from_name),
    domain, apiBase,
    timeoutMs: typeof c.timeout_ms === 'number' ? c.timeout_ms : 15_000 };
}
