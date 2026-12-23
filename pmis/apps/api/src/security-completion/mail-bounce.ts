import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Mail bounce / complaint intake (99985). Providers report delivery failures
 * after the fact; without this door a dead or complaining address keeps
 * receiving mail forever. The webhook is signed with the admin-generated
 * secret (Settings > Alerts > Mail): HMAC-SHA256 over `<timestamp>.<raw
 * body>`, header `x-mail-signature: sha256=<hex>`, `x-mail-timestamp` unix
 * seconds, five-minute window. Payload shapes of the common providers
 * (generic, Resend, SendGrid, Mailgun, SES via SNS) are normalised to one
 * event; anything unrecognised is refused, never guessed.
 */
export type BounceKind = 'hard_bounce' | 'soft_bounce' | 'complaint' | 'dropped';

export interface BounceEvent {
  kind: BounceKind;
  address: string;
  messageId: string | null;
  detail: string;
}

export const BOUNCE_SKEW_SECONDS = 300;

export function signBounce(secret: string, timestamp: string, rawBody: string): string {
  return createHmac('sha256', secret).update(`${timestamp}.${rawBody}`).digest('hex');
}

export function verifyBounceSignature(
  secret: string,
  timestamp: string | undefined,
  rawBody: string,
  header: string | undefined,
  nowMs: number,
): boolean {
  if (!secret || !timestamp || !/^[0-9]{9,12}$/.test(timestamp)) return false;
  if (Math.abs(nowMs / 1000 - Number(timestamp)) > BOUNCE_SKEW_SECONDS) return false;
  if (!header || !header.startsWith('sha256=')) return false;
  const got = Buffer.from(header.slice(7).toLowerCase(), 'utf8');
  const want = Buffer.from(signBounce(secret, timestamp, rawBody), 'utf8');
  return got.length === want.length && timingSafeEqual(got, want);
}

const ADDRESS = /^[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)+$/;
const addr = (v: unknown): string | null => {
  const s = typeof v === 'string' ? v.trim().toLowerCase() : '';
  return ADDRESS.test(s) && s.length <= 320 ? s : null;
};
const str = (v: unknown, max = 300): string => (typeof v === 'string' ? v.slice(0, max) : '');

function kindOf(raw: string): BounceKind | null {
  const k = raw.toLowerCase();
  if (['hard_bounce', 'bounce', 'bounced', 'email.bounced', 'permanent', 'failed_permanent'].includes(k)) return 'hard_bounce';
  if (['soft_bounce', 'deferred', 'temporary', 'failed_temporary', 'email.delivery_delayed'].includes(k)) return 'soft_bounce';
  if (['complaint', 'complained', 'spamreport', 'spam_report', 'email.complained'].includes(k)) return 'complaint';
  if (['dropped', 'drop', 'suppressed'].includes(k)) return 'dropped';
  return null;
}

/** Normalise one provider payload into zero or more events. Pure. */
export function normaliseBounceEvents(provider: string, payload: unknown): BounceEvent[] {
  const out: BounceEvent[] = [];
  const push = (kind: BounceKind | null, address: unknown, messageId: unknown, detail: unknown) => {
    const a = addr(address);
    if (kind && a) out.push({ kind, address: a, messageId: str(messageId, 200) || null, detail: str(detail) });
  };
  if (Array.isArray(payload)) {
    // SendGrid event webhook: an array of events.
    for (const e of payload.slice(0, 100)) {
      if (e && typeof e === 'object') {
        const r = e as Record<string, unknown>;
        push(kindOf(str(r.event, 60)), r.email, r.sg_message_id, r.reason ?? r.type);
      }
    }
    return out;
  }
  if (!payload || typeof payload !== 'object') return out;
  const p = payload as Record<string, unknown>;
  // SES through SNS: Message is a JSON string.
  if (typeof p.Message === 'string') {
    try {
      const m = JSON.parse(p.Message) as Record<string, unknown>;
      const bounce = m.bounce as Record<string, unknown> | undefined;
      const complaint = m.complaint as Record<string, unknown> | undefined;
      const mail = (m.mail ?? {}) as Record<string, unknown>;
      const recipients = (bounce?.bouncedRecipients ?? complaint?.complainedRecipients ?? []) as Array<Record<string, unknown>>;
      const kind: BounceKind | null = complaint ? 'complaint'
        : bounce ? (str(bounce.bounceType, 40).toLowerCase() === 'permanent' ? 'hard_bounce' : 'soft_bounce') : null;
      for (const r of recipients.slice(0, 100)) push(kind, r.emailAddress, mail.messageId, r.diagnosticCode ?? bounce?.bounceSubType);
      return out;
    } catch {
      return out;
    }
  }
  // Mailgun: { 'event-data': { event, recipient, severity, ... } }
  const mg = p['event-data'] as Record<string, unknown> | undefined;
  if (mg && typeof mg === 'object') {
    const ev = str(mg.event, 40).toLowerCase();
    const kind: BounceKind | null = ev === 'complained' ? 'complaint'
      : ev === 'failed' ? (str(mg.severity, 40).toLowerCase() === 'permanent' ? 'hard_bounce' : 'soft_bounce') : null;
    const msg = (mg.message ?? {}) as Record<string, unknown>;
    const headers = (msg.headers ?? {}) as Record<string, unknown>;
    push(kind, mg.recipient, headers['message-id'], mg.reason);
    return out;
  }
  // Resend: { type: 'email.bounced' | 'email.complained', data: { to: [...], email_id, bounce: { message } } }
  const data = (p.data ?? {}) as Record<string, unknown>;
  if (typeof p.type === 'string' && p.data && typeof p.data === 'object') {
    const kind = kindOf(p.type);
    const to = Array.isArray(data.to) ? data.to : [data.to];
    const bounce = (data.bounce ?? {}) as Record<string, unknown>;
    for (const t of to.slice(0, 100)) push(kind, t, data.email_id, bounce.message ?? data.subject);
    return out;
  }
  // Generic signed shape: { type|event, email|address|recipient, message_id, detail|reason }
  const kind = kindOf(str(p.type ?? p.event, 60));
  push(kind, p.email ?? p.address ?? p.recipient, p.message_id ?? p.messageId, p.detail ?? p.reason);
  void provider;
  return out;
}

/** Idempotency key: the same provider event redelivered is recorded once. */
export function bounceDedupKey(provider: string, e: BounceEvent, rawBody: string): string {
  return createHash('sha256')
    .update([provider, e.kind, e.address, e.messageId ?? '', createHash('sha256').update(rawBody).digest('hex')].join('|'))
    .digest('hex');
}
