import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';

/**
 * Unified bounce / suppression (item 03) and connector self-healing
 * (AUTO-01), migration 12702. One identity, one feedback shape and one
 * policy for every outbound channel of the central notifications unit
 * (in_app, email, sms, whatsapp, telegram, web_push, webhook, chat and the
 * admin-defined custom_* channels) instead of one list per provider. The
 * email-only intake of the security-completion carrier (#4375,
 * mail_bounce.ts / mail_suppressions) is not rebuilt here: when that table
 * exists the migration bridges its rows into this one list, and this module
 * is the single enforcement point the send paths ask before sending.
 *
 * Pure rules only; the database doors in 12702 implement the same policy
 * for the enqueue triggers, so both sides agree and the rules are
 * unit-tested without a database.
 */
export const SUPPRESSION_CHANNELS = [
  'in_app', 'email', 'sms', 'whatsapp', 'telegram', 'web_push', 'webhook', 'chat',
] as const;
export type SuppressionChannel = (typeof SUPPRESSION_CHANNELS)[number] | `custom_${string}`;

export const CUSTOM_CHANNEL_RE = /^custom_[a-z][a-z0-9_]{1,39}$/;
export const isSuppressionChannel = (v: string): v is SuppressionChannel =>
  (SUPPRESSION_CHANNELS as readonly string[]).includes(v) || CUSTOM_CHANNEL_RE.test(v);

export type FeedbackKind =
  | 'hard_bounce' | 'soft_bounce' | 'complaint' | 'dropped'
  | 'invalid_recipient' | 'blocked' | 'unsubscribed' | 'gone' | 'manual';

const EMAIL_RE = /^[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)+$/;
const PHONE_RE = /^\+[1-9][0-9]{6,14}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The one recipient identity of a channel, normalised the same way at
 * feedback time, at manual entry and at send time. Returns null for a
 * shape the channel cannot address (never guessed). Webhook/chat/custom
 * endpoints are identified by their https origin+path (query and fragment
 * dropped: a signed query string must not split one endpoint into many
 * identities, and must never be stored); web_push by the endpoint URL the
 * same way; in_app by the user id.
 */
export function normaliseIdentity(channel: string, raw: unknown): string | null {
  if (!isSuppressionChannel(channel) || typeof raw !== 'string') return null;
  const v = raw.trim();
  if (!v || v.length > 2048) return null;
  switch (channel) {
    case 'email': {
      const a = v.toLowerCase();
      return EMAIL_RE.test(a) && a.length <= 320 ? a : null;
    }
    case 'sms':
    case 'whatsapp': {
      const p = v.replace(/[\s()-]/g, '');
      const e164 = p.startsWith('+') ? p : /^[1-9][0-9]{6,14}$/.test(p) ? `+${p}` : p;
      return PHONE_RE.test(e164) ? e164 : null;
    }
    case 'telegram':
      return /^(-?[0-9]{5,20}|@[A-Za-z0-9_]{5,32})$/.test(v) ? v.toLowerCase() : null;
    case 'in_app':
      return UUID_RE.test(v) ? v.toLowerCase() : null;
    default: {
      // web_push, webhook, chat, custom_*: an https endpoint identity.
      try {
        const u = new URL(v);
        if (u.protocol !== 'https:' || u.username || u.password) return null;
        return `${u.origin}${u.pathname}`.slice(0, 500);
      } catch {
        // A destination id is also a stable identity for webhook/chat/custom.
        return UUID_RE.test(v) ? v.toLowerCase() : null;
      }
    }
  }
}

/** Stored lookup key: the raw identity is never needed to enforce. */
export function identityHash(channel: string, identity: string): string {
  return createHash('sha256').update(`${channel}|${identity}`).digest('hex');
}

/** What an admin list may show: enough to recognise, never the full secret-bearing target. */
export function maskIdentity(channel: string, identity: string): string {
  if (channel === 'email') {
    const [user, domain] = identity.split('@');
    return `${(user ?? '').slice(0, 2)}…@${domain ?? ''}`;
  }
  if (channel === 'sms' || channel === 'whatsapp') return `${identity.slice(0, 4)}…${identity.slice(-2)}`;
  if (identity.startsWith('https://')) {
    try { return `https://${new URL(identity).hostname.toLowerCase()}/…`; } catch { return 'https://…'; }
  }
  return identity.length > 12 ? `${identity.slice(0, 8)}…` : identity;
}

export interface FeedbackEvent {
  channel: SuppressionChannel;
  kind: FeedbackKind;
  identity: string;
  provider: string;
  providerMessageId: string | null;
  detail: string;
}

const str = (v: unknown, max = 300): string => (typeof v === 'string' ? v.slice(0, max) : '');

function kindOf(raw: string): FeedbackKind | null {
  const k = raw.toLowerCase().replace(/[\s-]/g, '_');
  if (['hard_bounce', 'bounce', 'bounced', 'email.bounced', 'permanent', 'failed_permanent', 'undelivered'].includes(k)) return 'hard_bounce';
  if (['soft_bounce', 'deferred', 'temporary', 'failed_temporary', 'email.delivery_delayed', 'delivery_delayed'].includes(k)) return 'soft_bounce';
  if (['complaint', 'complained', 'spamreport', 'spam_report', 'email.complained', 'spam'].includes(k)) return 'complaint';
  if (['dropped', 'drop', 'suppressed', 'rejected'].includes(k)) return 'dropped';
  if (['invalid_recipient', 'invalid_number', 'invalid_address', 'not_a_user', 'user_not_found', 'chat_not_found', 'blocked_by_user', 'recipient_blocked'].includes(k)) return 'invalid_recipient';
  if (['blocked', 'block', 'forbidden'].includes(k)) return 'blocked';
  if (['unsubscribed', 'unsubscribe', 'opt_out', 'opted_out', 'stop'].includes(k)) return 'unsubscribed';
  if (['gone', 'expired_subscription', 'subscription_expired', 'endpoint_gone'].includes(k)) return 'gone';
  if (k === 'manual') return 'manual';
  return null;
}

/**
 * Normalise one provider feedback payload for one channel into zero or
 * more events. Recognised shapes: the generic signed shape
 * {type|event|status, to|recipient|email|address|endpoint|chat_id|user_id,
 * message_id|id, detail|reason|error}, Twilio status callbacks
 * (MessageStatus/To/MessageSid/ErrorCode), Vonage delivery receipts
 * (status/msisdn/messageId/err-code), WhatsApp Cloud status webhooks
 * (entry[].changes[].value.statuses[]), Telegram blocked-bot updates
 * (my_chat_member), web-push gone reports and the email provider shapes
 * (Resend/SendGrid/Mailgun/SES-SNS) so email feeds the same list.
 * Anything unrecognised yields no event, never a guess. Pure.
 */
export function normaliseFeedback(channel: string, provider: string, payload: unknown): FeedbackEvent[] {
  if (!isSuppressionChannel(channel)) return [];
  const out: FeedbackEvent[] = [];
  const push = (kind: FeedbackKind | null, identity: unknown, id: unknown, detail: unknown) => {
    const ident = normaliseIdentity(channel, identity);
    if (kind && ident) {
      out.push({
        channel, kind, identity: ident, provider: provider.slice(0, 60) || 'generic',
        providerMessageId: str(id, 200) || null, detail: str(detail),
      });
    }
  };
  const rec = (v: unknown): Record<string, unknown> =>
    (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

  if (Array.isArray(payload)) {
    // SendGrid-style batch (email) or a generic batch of events.
    for (const e of payload.slice(0, 100)) {
      const r = rec(e);
      push(kindOf(str(r.event ?? r.type ?? r.status, 60)),
        r.email ?? r.to ?? r.recipient ?? r.address ?? r.endpoint ?? r.chat_id ?? r.user_id,
        r.sg_message_id ?? r.message_id ?? r.id, r.reason ?? r.detail ?? r.error);
    }
    return out;
  }
  if (!payload || typeof payload !== 'object') return out;
  const p = payload as Record<string, unknown>;

  // WhatsApp Cloud API status webhook.
  const entries = Array.isArray(p.entry) ? p.entry : [];
  if (entries.length) {
    for (const entry of entries.slice(0, 20)) {
      const changes = Array.isArray(rec(entry).changes) ? (rec(entry).changes as unknown[]) : [];
      for (const change of changes.slice(0, 20)) {
        const statuses = rec(rec(change).value).statuses;
        if (!Array.isArray(statuses)) continue;
        for (const s of statuses.slice(0, 100)) {
          const st = rec(s);
          const errors = Array.isArray(st.errors) ? st.errors : [];
          const code = Number(rec(errors[0]).code ?? 0);
          // 131026/131047/131051: undeliverable / re-engagement / unsupported type;
          // 130472/131049: experiment / marketing limit (temporary, not suppression).
          const kind: FeedbackKind | null = st.status === 'failed'
            ? (code === 131026 || code === 131051 ? 'invalid_recipient' : code === 131047 ? 'soft_bounce' : 'hard_bounce')
            : null;
          push(kind, st.recipient_id, st.id, rec(errors[0]).title ?? rec(errors[0]).message);
        }
      }
    }
    return out;
  }

  // Telegram: the user blocked the bot (my_chat_member -> kicked/left).
  const mcm = rec(p.my_chat_member);
  if (mcm.chat) {
    const status = str(rec(mcm.new_chat_member).status, 40);
    if (status === 'kicked' || status === 'left') {
      push('blocked', String(rec(mcm.chat).id ?? ''), p.update_id, `telegram ${status}`);
    }
    return out;
  }

  // Twilio status callback (form fields as JSON) / Vonage receipt.
  if (typeof p.MessageStatus === 'string' || typeof p.SmsStatus === 'string') {
    const status = str(p.MessageStatus ?? p.SmsStatus, 40).toLowerCase();
    const code = str(p.ErrorCode, 20);
    const kind: FeedbackKind | null = status === 'undelivered' || status === 'failed'
      ? (['21211', '21614', '21610', '30003', '30005', '30006'].includes(code)
        ? (code === '21610' ? 'unsubscribed' : 'invalid_recipient')
        : 'hard_bounce')
      : null;
    push(kind, p.To, p.MessageSid ?? p.SmsSid, code ? `twilio ${code}` : status);
    return out;
  }
  if (typeof p.msisdn === 'string' && typeof p.status === 'string') {
    const status = str(p.status, 40).toLowerCase();
    const kind: FeedbackKind | null = ['failed', 'rejected', 'expired', 'undeliverable'].includes(status)
      ? (status === 'expired' ? 'soft_bounce' : 'invalid_recipient') : null;
    push(kind, p.msisdn, p.messageId ?? p['message-id'], str(p['err-code'], 40) || status);
    return out;
  }

  // SES through SNS.
  if (typeof p.Message === 'string') {
    try {
      const m = JSON.parse(p.Message) as Record<string, unknown>;
      const bounce = rec(m.bounce); const complaint = rec(m.complaint); const mail = rec(m.mail);
      const recipients = (Array.isArray(bounce.bouncedRecipients) ? bounce.bouncedRecipients
        : Array.isArray(complaint.complainedRecipients) ? complaint.complainedRecipients : []) as unknown[];
      const kind: FeedbackKind | null = Object.keys(complaint).length ? 'complaint'
        : Object.keys(bounce).length
          ? (str(bounce.bounceType, 40).toLowerCase() === 'permanent' ? 'hard_bounce' : 'soft_bounce') : null;
      for (const r of recipients.slice(0, 100)) {
        push(kind, rec(r).emailAddress, mail.messageId, rec(r).diagnosticCode ?? bounce.bounceSubType);
      }
      return out;
    } catch { return out; }
  }

  // Mailgun event-data.
  const mg = rec(p['event-data']);
  if (Object.keys(mg).length) {
    const ev = str(mg.event, 40).toLowerCase();
    const kind: FeedbackKind | null = ev === 'complained' ? 'complaint'
      : ev === 'failed' ? (str(mg.severity, 40).toLowerCase() === 'permanent' ? 'hard_bounce' : 'soft_bounce')
        : ev === 'unsubscribed' ? 'unsubscribed' : null;
    push(kind, mg.recipient, rec(rec(mg.message).headers)['message-id'], mg.reason);
    return out;
  }

  // Resend-style {type, data:{to,email_id,bounce}} and the generic shape.
  const data = rec(p.data);
  if (typeof p.type === 'string' && Object.keys(data).length) {
    const kind = kindOf(p.type);
    const to = Array.isArray(data.to) ? data.to : [data.to ?? data.recipient ?? data.endpoint];
    for (const t of to.slice(0, 100)) push(kind, t, data.email_id ?? data.id, rec(data.bounce).message ?? data.subject);
    return out;
  }
  const kind = kindOf(str(p.type ?? p.event ?? p.status, 60));
  push(kind,
    p.to ?? p.recipient ?? p.email ?? p.address ?? p.endpoint ?? p.chat_id ?? p.user_id ?? p.target,
    p.message_id ?? p.messageId ?? p.id, p.detail ?? p.reason ?? p.error);
  return out;
}

/** Idempotency: the same provider event redelivered is recorded once. */
export function feedbackDedupKey(e: FeedbackEvent, rawBody: string): string {
  return createHash('sha256')
    .update([e.channel, e.provider, e.kind, e.identity, e.providerMessageId ?? '',
      createHash('sha256').update(rawBody).digest('hex')].join('|'))
    .digest('hex');
}

/** Signed feedback intake: HMAC-SHA256 over `<timestamp>.<raw body>`. */
export const FEEDBACK_SKEW_SECONDS = 300;
export function signFeedback(secret: string, timestamp: string, rawBody: string): string {
  return createHmac('sha256', secret).update(`${timestamp}.${rawBody}`).digest('hex');
}
export function verifyFeedbackSignature(
  secret: string, timestamp: string | undefined, rawBody: string,
  header: string | undefined, nowMs: number,
): boolean {
  if (!secret || !timestamp || !/^[0-9]{9,12}$/.test(timestamp)) return false;
  if (Math.abs(nowMs / 1000 - Number(timestamp)) > FEEDBACK_SKEW_SECONDS) return false;
  if (!header || !header.startsWith('sha256=')) return false;
  const got = Buffer.from(header.slice(7).toLowerCase(), 'utf8');
  const want = Buffer.from(signFeedback(secret, timestamp, rawBody), 'utf8');
  return got.length === want.length && timingSafeEqual(got, want);
}

/**
 * A permanent send answer that proves the recipient/endpoint itself is
 * dead (not our credential, not a rate limit): the send path feeds it
 * back as suppression evidence. 401/403 are our key, 429/408/5xx are
 * temporary; 400 alone is ambiguous and only counts for the messenger
 * channels whose provider validates the recipient in the same call.
 */
export function permanentFailureKind(channel: string, http: number | null): FeedbackKind | null {
  if (http === null) return null;
  if (http === 410) return 'gone';
  if (http === 404 && (channel === 'webhook' || channel === 'chat' || channel === 'web_push' || CUSTOM_CHANNEL_RE.test(channel))) return 'gone';
  if ((http === 400 || http === 422) && ['sms', 'whatsapp', 'telegram', 'email'].includes(channel)) return 'invalid_recipient';
  return null;
}

// ---------------------------------------------------------------- settings
const channelSwitches = z.record(z.string(), z.boolean()).default({});
export const suppressionSettingsSchema = z.object({
  enabled: z.boolean().default(true),
  channels: channelSwitches,
  kinds: z.object({
    hard_bounce: z.boolean().default(true),
    complaint: z.boolean().default(true),
    dropped: z.boolean().default(true),
    invalid_recipient: z.boolean().default(true),
    blocked: z.boolean().default(true),
    unsubscribed: z.boolean().default(true),
    gone: z.boolean().default(true),
    soft_bounce: z.boolean().default(true),
    manual: z.boolean().default(true),
  }).default({ hard_bounce: true, complaint: true, dropped: true, invalid_recipient: true, blocked: true, unsubscribed: true, gone: true, soft_bounce: true, manual: true }),
  soft_threshold: z.number().int().min(1).max(100).default(3),
  soft_window_days: z.number().int().min(1).max(365).default(30),
  expiry_days: z.number().int().min(0).max(3650).default(0),
  notify_admins: z.boolean().default(true),
  exempt_mandatory: z.boolean().default(true),
  feedback_enabled: z.boolean().default(false),
  feedback_rate_per_minute: z.number().int().min(1).max(10000).default(120),
}).strict();
export type SuppressionSettings = z.infer<typeof suppressionSettingsSchema>;

export const selfHealingSettingsSchema = z.object({
  enabled: z.boolean().default(true),
  oauth_auto_refresh: z.boolean().default(true),
  oauth_lead_minutes: z.number().int().min(1).max(1440).default(30),
  oauth_max_per_tick: z.number().int().min(1).max(100).default(20),
  adaptive_backoff: z.boolean().default(true),
  backoff_base_seconds: z.number().int().min(1).max(3600).default(30),
  backoff_max_seconds: z.number().int().min(30).max(86400).default(3600),
  backoff_max_attempts: z.number().int().min(1).max(20).default(8),
  circuit_probe: z.boolean().default(true),
  dlq_auto_replay: z.boolean().default(true),
  dlq_max_per_tick: z.number().int().min(1).max(500).default(50),
  health_alert: z.boolean().default(true),
  health_degraded_threshold: z.number().int().min(1).max(1000).default(10),
  tick_minutes: z.number().int().min(1).max(1440).default(5),
}).strict();
export type SelfHealingSettings = z.infer<typeof selfHealingSettingsSchema>;

function ranged<T extends z.ZodTypeAny>(schema: T, raw: unknown): z.infer<T> {
  const r = schema.safeParse(raw && typeof raw === 'object' ? raw : {});
  return r.success ? r.data : schema.parse({});
}
export const suppressionSettings = (raw: unknown): SuppressionSettings =>
  ranged(suppressionSettingsSchema, raw);
export const selfHealingSettings = (raw: unknown): SelfHealingSettings =>
  ranged(selfHealingSettingsSchema, raw);

/** Does this feedback suppress at once, after the soft threshold, or never (policy off)? */
export function suppressionDecision(
  cfg: SuppressionSettings, channel: string, kind: FeedbackKind, softCountInWindow: number,
): 'suppress' | 'record_only' {
  if (!cfg.enabled) return 'record_only';
  if (cfg.channels[channel] === false) return 'record_only';
  if (!cfg.kinds[kind]) return 'record_only';
  if (kind === 'soft_bounce') {
    return softCountInWindow + 1 >= cfg.soft_threshold ? 'suppress' : 'record_only';
  }
  return 'suppress';
}

// ---------------------------------------------------------- adaptive backoff
/** Retry-After: delta-seconds or an HTTP-date. Null when absent/unparseable. */
export function parseRetryAfter(header: string | null | undefined, nowMs: number): number | null {
  if (!header) return null;
  const v = header.trim();
  if (/^[0-9]{1,7}$/.test(v)) return Math.min(Number(v), 86400);
  const at = Date.parse(v);
  if (Number.isFinite(at)) return Math.min(Math.max(Math.ceil((at - nowMs) / 1000), 0), 86400);
  return null;
}

/**
 * Adaptive delay for a 429/503: the provider's Retry-After wins (bounded
 * by the configured ceiling, never below the base), else exponential
 * backoff with deterministic jitter derived from the delivery/connection
 * key so replicated workers agree and retries do not thunder in step.
 */
export function adaptiveBackoffSeconds(
  cfg: Pick<SelfHealingSettings, 'backoff_base_seconds' | 'backoff_max_seconds'>,
  attempt: number, retryAfterSeconds: number | null, jitterKey: string,
): number {
  const base = Math.max(1, cfg.backoff_base_seconds);
  const cap = Math.max(base, cfg.backoff_max_seconds);
  if (retryAfterSeconds !== null && retryAfterSeconds > 0) {
    return Math.min(Math.max(retryAfterSeconds, base), cap);
  }
  const exp = Math.min(base * 2 ** Math.min(Math.max(attempt, 0), 10), cap);
  const h = createHash('sha256').update(`${jitterKey}|${attempt}`).digest();
  const jitter = (h[0]! / 255) * 0.25 * exp;
  return Math.min(Math.ceil(exp + jitter), cap);
}

/** OAuth access token due for automatic refresh (expiring inside the lead window or already expired). */
export function oauthRefreshDue(
  expiresAt: Date | null, nowMs: number, leadMinutes: number, hasRefreshToken: boolean,
): boolean {
  if (!hasRefreshToken) return false;
  if (!expiresAt) return false;
  return expiresAt.getTime() - nowMs <= leadMinutes * 60_000;
}

export type HealthState = 'ok' | 'degraded' | 'down' | 'disabled' | 'unknown';
export function healthState(input: {
  enabled: boolean; circuitState?: string | null; deadLetters: number;
  oauthRefreshStatus?: string | null; lastTestStatus?: string | null;
  degradedThreshold: number;
}): HealthState {
  if (!input.enabled) return 'disabled';
  if (input.oauthRefreshStatus === 'expired' || input.oauthRefreshStatus === 'failed') return 'down';
  if (input.circuitState === 'open') return 'down';
  if (input.circuitState === 'half_open') return 'degraded';
  if (input.deadLetters >= Math.max(1, input.degradedThreshold)) return 'degraded';
  if (input.lastTestStatus && input.lastTestStatus !== 'ok') return 'degraded';
  if (input.lastTestStatus === 'ok' || input.circuitState === 'closed') return 'ok';
  return 'unknown';
}
