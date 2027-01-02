import { createHash, createHmac, createVerify, timingSafeEqual } from 'node:crypto';

/**
 * Package 7 (Resend / SendGrid / Mailgun): signed delivery-event door.
 * Sending already lives in mail-api.ts beside SMTP in the one sealed
 * transport store; this module is the provider-feedback half the nine-point
 * contract requires: every bounce / delivered / complaint webhook is
 * signature-verified with the sealed webhook secret (never env), normalised
 * to one local shape, deduped by a stable key, and classified for the
 * suppression list and the delivery log. Pure functions, no I/O, no secret
 * material in any return value.
 */
export type MailDeliveryProvider = 'resend' | 'sendgrid' | 'mailgun';
export type MailDeliveryKind =
  | 'sent' | 'delivered' | 'hard_bounce' | 'soft_bounce' | 'complaint' | 'dropped'
  | 'deferred' | 'opened' | 'clicked' | 'unsubscribed' | 'unknown';

export interface MailDeliveryEvent {
  provider: MailDeliveryProvider;
  kind: MailDeliveryKind;
  /** Provider message id, when the event carries one. */
  messageId: string | null;
  recipient: string | null;
  /** Provider timestamp, epoch seconds. */
  at: number | null;
  /** Stable dedupe key for the delivery log / outbox consumer. */
  dedupeKey: string;
  /** Hard bounce, complaint and unsubscribe suppress future sends. */
  suppress: boolean;
  /** Local outcome after field mapping (custom mapping may rename it). */
  localOutcome: string;
  /** True when a custom mapping tried to unsuppress a hard signal. */
  conflict: boolean;
  /** Retryable provider feedback (deferred / soft bounce). */
  retryable: boolean;
  /** Provider custom fields (SendGrid custom_args, Mailgun user variables,
   * Resend tags) carrying our idempotency key; never secret material. */
  customFields: Record<string, string>;
}

const KIND: Record<string, MailDeliveryKind> = {
  'email.sent': 'sent', accepted: 'sent', processed: 'sent',
  'email.delivered': 'delivered', delivered: 'delivered',
  'email.bounced': 'hard_bounce', bounce: 'hard_bounce', bounced: 'hard_bounce',
  'email.complained': 'complaint', spamreport: 'complaint', complained: 'complaint',
  dropped: 'dropped', deferred: 'deferred', 'email.delivery_delayed': 'deferred',
  opened: 'opened', open: 'opened', 'email.opened': 'opened',
  clicked: 'clicked', click: 'clicked', 'email.clicked': 'clicked',
  unsubscribe: 'unsubscribed', unsubscribed: 'unsubscribed',
  blocked: 'soft_bounce', 'email.failed': 'soft_bounce', failed: 'soft_bounce',
};

function str(v: unknown): string | null {
  return typeof v === 'string' && v.trim() ? v.trim() : null;
}
function num(v: unknown): number | null {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
}
function finish(provider: MailDeliveryProvider, kind: MailDeliveryKind,
  messageId: string | null, recipient: string | null, at: number | null,
  eventId: string | null = null, customFields: Record<string, string> = {},
  providerEvent = ''): MailDeliveryEvent {
  const dedupeKey = createHash('sha256')
    .update([provider, kind, eventId ?? messageId ?? '', recipient ?? '', at ?? ''].join('|')).digest('hex');
  const mapped = mailFieldMapping(providerEvent || kind);
  return {
    provider, kind, messageId, recipient, at, dedupeKey,
    suppress: mapped.suppress,
    retryable: kind === 'deferred' || kind === 'soft_bounce',
    localOutcome: mapped.local_outcome, conflict: false, customFields,
  };
}

/**
 * Custom Field Mapping (package 7 repair): an admin mapping renames the local
 * outcome per provider kind, but a hard signal (hard bounce / complaint /
 * unsubscribe) can never be mapped away from suppression: that attempt is a
 * conflict, suppression stands, and the event is flagged for the admin list.
 */
export function applyMailFieldMapping(
  events: MailDeliveryEvent[], custom: Record<string, string> | null | undefined,
): MailDeliveryEvent[] {
  if (!custom) return events;
  return events.map((e) => {
    const want = custom[e.kind];
    if (!want || !/^[a-z][a-z0-9_]{1,40}$/.test(want)) return e;
    if (e.suppress && want !== e.localOutcome) return { ...e, conflict: true };
    return { ...e, localOutcome: want };
  });
}

/** One provider payload (already signature-verified) to normalised events. */
export function parseMailDeliveryEvents(
  provider: MailDeliveryProvider, payload: unknown): MailDeliveryEvent[] {
  if (provider === 'sendgrid') {
    if (!Array.isArray(payload)) return [];
    return payload.map((e) => {
      const o = (e ?? {}) as Record<string, unknown>;
      const custom: Record<string, string> = {};
      if (str(o.idempotency_key)) custom.idempotency_key = str(o.idempotency_key)!;
      return finish(provider, KIND[String(o.event ?? '')] ?? 'unknown',
        str(o.sg_message_id), str(o.email), num(o.timestamp), str(o.sg_event_id), custom,
        String(o.event ?? ''));
    });
  }
  const o = (payload ?? {}) as Record<string, unknown>;
  if (provider === 'resend') {
    const data = (o.data ?? {}) as Record<string, unknown>;
    const to = Array.isArray(data.to) ? str(data.to[0]) : str(data.to);
    const custom: Record<string, string> = {};
    const tags = (data.tags ?? {}) as Record<string, unknown>;
    if (str(tags.kind)) custom.kind = str(tags.kind)!;
    return [finish(provider, KIND[String(o.type ?? '')] ?? 'unknown',
      str(data.email_id), to, num(Date.parse(String(o.created_at ?? '')) / 1000), str(o.id) ?? str(data.id), custom,
      String(o.type ?? ''))];
  }
  const ev = (o['event-data'] ?? o) as Record<string, unknown>;
  const msg = (ev.message ?? {}) as Record<string, unknown>;
  const headers = (msg.headers ?? {}) as Record<string, unknown>;
  const delivery = (ev['delivery-status'] ?? {}) as Record<string, unknown>;
  let kind = KIND[String(ev.event ?? '')] ?? 'unknown';
  if (kind === 'hard_bounce' && String(delivery.severity ?? '') === 'temporary') kind = 'soft_bounce';
  const vars = (ev['user-variables'] ?? {}) as Record<string, unknown>;
  const custom: Record<string, string> = {};
  if (str(vars.idempotency_key)) custom.idempotency_key = str(vars.idempotency_key)!;
  return [finish(provider, kind, str(headers['message-id']),
    str(ev.recipient), num(ev.timestamp), str(ev.id), custom,
    kind === 'hard_bounce' ? 'bounced' : String(ev.event ?? ''))];
}

function safeEqualHex(a: string, b: string): boolean {
  const ba = Buffer.from(a); const bb = Buffer.from(b);
  return ba.length === bb.length && timingSafeEqual(ba, bb);
}

/**
 * Verify a provider webhook signature over the raw body.
 * Resend: Svix scheme (id.timestamp.body, secret is whsec_-prefixed base64).
 * SendGrid: ECDSA P-256 over timestamp+body with the admin-entered public key.
 * Mailgun: HMAC-SHA256 hex over timestamp+token with the webhook signing key.
 * A stale timestamp (over 5 minutes) is refused for Resend and Mailgun.
 */
export function verifyMailDeliverySignature(
  provider: MailDeliveryProvider,
  secret: string,
  rawBody: string,
  headers: Record<string, string | undefined>,
  nowSeconds: number = Math.floor(Date.now() / 1000),
): boolean {
  if (!secret) return false;
  try {
    if (provider === 'mailgun') {
      const o = JSON.parse(rawBody) as { signature?: Record<string, unknown> };
      const sig = o.signature ?? {};
      const timestamp = str(sig.timestamp); const token = str(sig.token);
      const signature = str(sig.signature);
      if (!timestamp || !token || !signature) return false;
      if (Math.abs(nowSeconds - Number(timestamp)) > 300) return false;
      const expected = createHmac('sha256', secret).update(timestamp + token).digest('hex');
      return safeEqualHex(expected, signature.toLowerCase());
    }
    if (provider === 'resend') {
      const id = headers['svix-id']; const timestamp = headers['svix-timestamp'];
      const signature = headers['svix-signature'];
      if (!id || !timestamp || !signature) return false;
      if (Math.abs(nowSeconds - Number(timestamp)) > 300) return false;
      const key = Buffer.from(secret.replace(/^whsec_/, ''), 'base64');
      const expected = createHmac('sha256', key)
        .update(`${id}.${timestamp}.${rawBody}`).digest('base64');
      return signature.split(' ').some((part) => {
        const value = part.includes(',') ? part.split(',')[1]! : part;
        return safeEqualHex(expected, value);
      });
    }
    const timestamp = headers['x-twilio-email-event-webhook-timestamp'];
    const signature = headers['x-twilio-email-event-webhook-signature'];
    if (!timestamp || !signature) return false;
    const verify = createVerify('sha256');
    verify.update(timestamp + rawBody);
    return verify.verify(
      { key: secret, format: 'pem' }, Buffer.from(signature, 'base64'));
  } catch {
    return false;
  }
}

/**
 * Test-before-activate gate (point 4): activation is allowed only when a
 * successful connection test exists for the exact current configuration
 * fingerprint; any edit changes the fingerprint and re-locks activation.
 * The fingerprint never contains the secret itself.
 */
export function mailProviderFingerprint(cfg: {
  provider: MailDeliveryProvider; fromAddress: string; fromName?: string; domain?: string;
  apiBase?: string; secretSealed: boolean; secretHash?: string;
  webhookSecretHash?: string; fieldMapping?: Record<string, string>;
}): string {
  // Canonical form shared with mail_provider_fingerprint (999989). The secret
  // enters only as its sha256, so rotating the API key changes the
  // fingerprint and re-locks activation until a fresh Test Connection.
  return createHash('sha256').update([cfg.provider, cfg.fromAddress.toLowerCase(),
    cfg.fromName ?? '', cfg.domain ?? '', cfg.apiBase ?? '',
    cfg.secretSealed ? '1' : '0', cfg.secretHash ?? '', cfg.webhookSecretHash ?? '',
    JSON.stringify(Object.entries(cfg.fieldMapping ?? {}).sort())].join('|')).digest('hex');
}
export function mailSecretHash(secret: string | null | undefined): string {
  return secret ? createHash('sha256').update(secret).digest('hex') : '';
}

export function mailActivationVerdict(input: {
  enabled: boolean; fingerprint: string;
  testedFingerprint: string | null; testOk: boolean;
}): { allowed: boolean; reason: string } {
  if (!input.enabled) return { allowed: true, reason: 'off' };
  if (!input.testOk || input.testedFingerprint !== input.fingerprint) {
    return { allowed: false, reason: 'test_connection_required' };
  }
  return { allowed: true, reason: 'tested' };
}

/** Complete delete (point 5): config, sealed secret, webhook and links go. */
export function mailProviderDeletePlan(provider: MailDeliveryProvider): string[] {
  return [
    `delete transport config and sealed api key for ${provider} and switch the channel off`,
    `delete sealed api key and webhook secret for ${provider}`,
    `unregister ${provider} delivery webhook`,
    'keep historical delivery log read-only',
  ];
}

/** Field Mapping (package 7 repair): provider delivery event -> local outcome.
 * Hard bounce, complaint and unsubscribe suppress the recipient before any
 * later provider send; delivered/open/click are recorded only. */
export const MAIL_FIELD_MAPPING = [
  { provider_event: 'sent', local_outcome: 'sent', suppress: false },
  { provider_event: 'accepted', local_outcome: 'sent', suppress: false },
  { provider_event: 'processed', local_outcome: 'sent', suppress: false },
  { provider_event: 'email.sent', local_outcome: 'sent', suppress: false },
  { provider_event: 'delivered', local_outcome: 'delivered', suppress: false },
  { provider_event: 'email.delivered', local_outcome: 'delivered', suppress: false },
  { provider_event: 'bounce', local_outcome: 'bounced', suppress: true },
  { provider_event: 'bounced', local_outcome: 'bounced', suppress: true },
  { provider_event: 'hard_bounce', local_outcome: 'bounced', suppress: true },
  { provider_event: 'email.bounced', local_outcome: 'bounced', suppress: true },
  { provider_event: 'dropped', local_outcome: 'bounced', suppress: true },
  { provider_event: 'complaint', local_outcome: 'complained', suppress: true },
  { provider_event: 'complained', local_outcome: 'complained', suppress: true },
  { provider_event: 'email.complained', local_outcome: 'complained', suppress: true },
  { provider_event: 'spamreport', local_outcome: 'complained', suppress: true },
  { provider_event: 'unsubscribe', local_outcome: 'unsubscribed', suppress: true },
  { provider_event: 'unsubscribed', local_outcome: 'unsubscribed', suppress: true },
  { provider_event: 'deferred', local_outcome: 'deferred', suppress: false },
  { provider_event: 'email.delivery_delayed', local_outcome: 'deferred', suppress: false },
  { provider_event: 'soft_bounce', local_outcome: 'deferred', suppress: false },
  { provider_event: 'blocked', local_outcome: 'deferred', suppress: false },
  { provider_event: 'failed', local_outcome: 'deferred', suppress: false },
  { provider_event: 'email.failed', local_outcome: 'deferred', suppress: false },
  { provider_event: 'open', local_outcome: 'opened', suppress: false },
  { provider_event: 'opened', local_outcome: 'opened', suppress: false },
  { provider_event: 'email.opened', local_outcome: 'opened', suppress: false },
  { provider_event: 'click', local_outcome: 'clicked', suppress: false },
  { provider_event: 'clicked', local_outcome: 'clicked', suppress: false },
  { provider_event: 'email.clicked', local_outcome: 'clicked', suppress: false },
] as const;
export function mailFieldMapping(providerEvent: string): { local_outcome: string; suppress: boolean } {
  const row = MAIL_FIELD_MAPPING.find((r) => r.provider_event === providerEvent.toLowerCase());
  return row ? { local_outcome: row.local_outcome, suppress: row.suppress }
    : { local_outcome: 'recorded', suppress: false };
}
