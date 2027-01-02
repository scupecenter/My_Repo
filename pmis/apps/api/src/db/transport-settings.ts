import { Prisma } from '../generated/prisma/client';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { decryptSecret, encryptSecret, parseEncKey } from '../common/totp';
import type { MailConfig, WebPushConfig } from '../config/config';
import type { AppConfig } from '../config/config';
import type { DbService } from './db.service';
import { mapDbError } from '../common/db-errors';
import { ProblemException, problems } from '../common/problem';
import { parse } from '../common/zod';

/**
 * The sealed SMTP and VAPID settings store (migration 12225; activation gate lifted by
 * TEST2-20261218-28 / P01, migration 9982). The admin enters the complete values in
 * Settings and switches the channel on; the secret is sealed here (AES-256-GCM, the
 * channel is the authenticated data, the same pattern as outbound_channels.secret_enc)
 * and never returned over HTTP. At send time the runtime reads the enabled stored row
 * through the definer door notification_transport_runtime and unseals the secret inside
 * server only. Packages 17/49: there is NO environment fallback — the stored
 * Settings row is the only source, OFF by default, and enabling it requires a
 * recent successful Test Connection bound to the configuration fingerprint
 * (config._test, stamped by the test door); any config or secret edit voids it.
 */
export type TransportChannel = 'smtp' | 'vapid';

const smtpConfig = z
  .object({
    provider: z.enum(['smtp', 'resend', 'sendgrid', 'mailgun', 'outlook', 'gmail']).optional(),
    tenant_id: z.string().regex(/^[A-Za-z0-9.-]{1,253}$/).optional(),
    client_id: z.string().regex(/^[A-Za-z0-9-]{1,64}$/).optional(),
    cloud: z.enum(['global', 'us_gov', 'china']).optional(),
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
    _test: z.object({
      fingerprint: z.string().regex(/^[a-f0-9]{16,128}$/),
      status: z.enum(['ok', 'error']),
      at: z.string().max(40),
    }).strict().optional(),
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

/** GET the stored row (masked: has_secret only; effective_enabled is the stored truth). */
export function getTransport(db: DbService, channel: TransportChannel): Promise<Record<string, unknown>> {
  return run(db, Prisma.sql`SELECT admin_notification_transport(${channel}::text) AS j`);
}

/**
 * The fingerprint a transport Test Connection is bound to: the whole
 * non-secret config (minus the test stamp itself) plus a one-way hash of
 * the sealed secret, so swapping the secret after a test voids it. The
 * stamp is written by the server test door only: saveTransport strips any
 * client-supplied _test and, on enable, verifies the STORED stamp against
 * the stored secret — a forged stamp in the request can never activate.
 */
export function transportFingerprint(config: Record<string, unknown>, secret?: string | null): string {
  const { _test, ...rest } = config as Record<string, unknown> & { _test?: unknown };
  void _test;
  const canonical = Object.keys(rest).sort().map((k) => `${k}=${JSON.stringify(rest[k])}`).join('|');
  const secretHash = createHash('sha256').update(secret ?? '').digest('hex');
  return createHash('sha256').update(`${canonical}|${secretHash}`).digest('hex').slice(0, 48);
}

/** The save/activate gate: enabled only on a fresh ok test of this config. */
export function transportTestGate(
  config: Record<string, unknown>,
  now: Date = new Date(),
  secret?: string | null,
): { ok: boolean; reason: string } {
  const t = config._test as { fingerprint?: unknown; status?: unknown; at?: unknown } | undefined;
  if (!t || t.status !== 'ok') return { ok: false, reason: 'Save as a draft, run Test Connection, then enable.' };
  if (t.fingerprint !== transportFingerprint(config, secret)) {
    return { ok: false, reason: 'The settings changed after the last Test Connection; test the current settings again.' };
  }
  const at = typeof t.at === 'string' ? Date.parse(t.at) : Number.NaN;
  if (!Number.isFinite(at) || now.getTime() - at > 24 * 3_600_000) {
    return { ok: false, reason: 'The last successful Test Connection is stale; run it again.' };
  }
  return { ok: true, reason: 'Test Connection passed for the current settings.' };
}

/** PUT the stored row: validate, seal the secret write-only, save through the admin door (audited, no secret). */
export async function saveTransport(
  db: DbService,
  config: AppConfig,
  channel: TransportChannel,
  raw: unknown,
  opts: { testStamp?: boolean } = {},
): Promise<Record<string, unknown>> {
  const b = parse(saveSchema(channel), raw);
  if (channel === 'smtp' && opts.testStamp !== true) {
    // The test stamp is server-written only; a client _test is stripped,
    // and enabling verifies the stored stamp + stored secret (below).
    delete (b.config as Record<string, unknown>)._test;
  }
  if (channel === 'smtp' && b.enabled && opts.testStamp !== true) {
    if (b.secret || b.clear_secret) {
      throw problems.validation([{ path: '/enabled', code: 'test_connection_required',
        message: 'Save the new secret as a draft, run Test Connection, then enable.' }]);
    }
    const stored = await runtimeTransport(db, config, 'smtp', { includeDisabled: true });
    const submitted = b.config as Record<string, unknown>;
    const gate = stored
      ? transportTestGate({ ...submitted, _test: stored.config._test }, new Date(), stored.secret)
      : { ok: false, reason: 'Save as a draft, run Test Connection, then enable.' };
    if (!gate.ok) {
      throw problems.validation([{ path: '/enabled', code: 'test_connection_required', message: gate.reason }]);
    }
    // Keep the proven stamp on the enabled row.
    submitted._test = stored!.config._test;
  }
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

export interface TransportRuntime {
  enabled: boolean;
  config: Record<string, unknown>;
  secret: string | null;
}

/**
 * The stored row for the sender, secret unsealed in-server only. Returns null
 * when the row is off (unless includeDisabled, for the Test Connection door),
 * incomplete, unreadable or the seal does not open. There is no environment
 * fallback: off means mail is logged, never silently sent another way.
 */
export async function runtimeTransport(
  db: DbService,
  config: AppConfig,
  channel: TransportChannel,
  opts: { includeDisabled?: boolean } = {},
): Promise<TransportRuntime | null> {
  try {
    const rows = await db.client.$queryRaw<{ j: Record<string, unknown> | null }[]>(
      Prisma.sql`SELECT notification_transport_runtime(${channel}::text) AS j`,
    );
    const j = rows[0]?.j;
    if (!j || (j.enabled !== true && opts.includeDisabled !== true)) return null;
    const cfg = (j.config ?? {}) as Record<string, unknown>;
    let secret: string | null = null;
    if (typeof j.secret_enc === 'string' && j.secret_enc) {
      const key = parseEncKey(config.totpEncKey);
      if (!key) return null;
      secret = decryptSecret(key, `notification-transport:${channel}`, j.secret_enc).toString('utf8');
    }
    return { enabled: j.enabled === true, config: cfg, secret };
  } catch {
    return null;
  }
}

const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

/** Stored SMTP row -> the mail sender config, or null when a required field is missing. */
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
    pass: rt.secret ?? undefined,
    fromAddress: from,
    fromHeader: from,
    rejectUnauthorized: c.verify_certificate !== false,
    timeoutMs: typeof c.timeout_ms === 'number' ? c.timeout_ms : 15_000,
    heloName: str(c.helo_name) || 'workspace.localdomain',
    heloName: str(c.helo_name) || 'mail.localdomain',
  };
}

/** Stored VAPID row -> the web-push config, or null when a required field is missing. */
export function vapidFromTransport(rt: TransportRuntime | null): WebPushConfig | null {
  if (!rt) return null;
  const publicKey = str(rt.config.public_key);
  const subject = str(rt.config.subject);
  if (!publicKey || !subject || !rt.secret) return null;
  return { enabled: true, publicKey, privateKey: rt.secret, subject };
}

export interface MailApiTransportConfig {
  provider: 'resend' | 'sendgrid' | 'mailgun' | 'outlook' | 'gmail';
  tenantId?: string; clientId?: string; cloud?: 'global' | 'us_gov' | 'china';
  gmailRefreshToken?: string; gmailClientSecret?: string;
  apiKey: string; fromAddress: string; fromName: string;
  domain: string; apiBase: string; timeoutMs: number;
}

/** Stored mail-API row -> the provider config, or null when SMTP/not complete. */
export function mailApiFromTransport(rt: TransportRuntime | null): MailApiTransportConfig | null {
  if (!rt) return null;
  const c = rt.config;
  const provider = str(c.provider);
  if (provider !== 'resend' && provider !== 'sendgrid' && provider !== 'mailgun' && provider !== 'outlook' && provider !== 'gmail') return null;
  const from = str(c.from);
  if (!from || !rt.secret) return null;
  if (provider === 'mailgun' && !str(c.domain)) return null;
  if (provider === 'outlook' && (!str(c.tenant_id) || !str(c.client_id))) return null;
  let gmailRefreshToken = '';
  let gmailClientSecret = '';
  if (provider === 'gmail') {
    if (!str(c.client_id)) return null;
    try {
      const env = JSON.parse(rt.secret) as { refresh_token?: unknown; client_secret?: unknown };
      gmailRefreshToken = typeof env.refresh_token === 'string' ? env.refresh_token : '';
      gmailClientSecret = typeof env.client_secret === 'string' ? env.client_secret : '';
    } catch { return null; }
    if (!gmailRefreshToken || !gmailClientSecret) return null;
  }
  const cloud = c.cloud === 'us_gov' || c.cloud === 'china' ? c.cloud : 'global';
  return { provider, apiKey: rt.secret, fromAddress: from, fromName: str(c.from_name),
    domain: str(c.domain), apiBase: str(c.api_base),
    tenantId: str(c.tenant_id), clientId: str(c.client_id), cloud,
    gmailRefreshToken, gmailClientSecret,
    timeoutMs: typeof c.timeout_ms === 'number' ? c.timeout_ms : 15_000 };
}
