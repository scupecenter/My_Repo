import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

/**
 * Calendar provider push notifications (999810, package 37): Google Calendar
 * watch channels and Microsoft Graph change-notification subscriptions for
 * the one calendar system (shared admin calendar + per-person connections).
 * Pure builders/parsers only; the services own transport (pinned HTTPS),
 * storage (calendar_webhook_channels, token stored as a SHA-256 hash only,
 * verified with channelTokenMatches; Graph renewal via outlookSubscriptionRenewBody)
 * and the pull that a verified notification triggers through the existing
 * sync engine — no second sync path, no second outbox.
 */

export type CalendarWebhookProvider = 'google' | 'outlook';
export type CalendarWebhookScope = 'shared' | 'user';

export const CALENDAR_WEBHOOK_PATH = '/api/v1/integrations/calendar/webhook';

/** Google watch channels live at most 7 days; Graph calendar subscriptions
 *  at most 4230 minutes. Renewal runs well before either expiry. */
export const GOOGLE_WATCH_TTL_MS = 6 * 24 * 3600_000;
export const OUTLOOK_SUBSCRIPTION_TTL_MS = 4000 * 60_000;

export function newChannelToken(): string {
  return randomBytes(32).toString('base64url');
}

export function channelTokenHash(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function channelTokenMatches(token: string, storedHash: string): boolean {
  if (!token || !/^[0-9a-f]{64}$/.test(storedHash)) return false;
  const a = Buffer.from(channelTokenHash(token), 'hex');
  const b = Buffer.from(storedHash, 'hex');
  return a.length === b.length && timingSafeEqual(a, b);
}

/** The public notification address; null (webhooks stay off, pull only)
 *  until the workspace public address is set in Settings/app config. */
export function calendarWebhookAddress(appBaseUrl: string | undefined): string | null {
  if (!appBaseUrl) return null;
  let u: URL;
  try { u = new URL(appBaseUrl); } catch { return null; }
  if (u.protocol !== 'https:' || u.username || u.password) return null;
  return `${u.origin}${CALENDAR_WEBHOOK_PATH}`;
}

/** POST /calendars/{id}/events/watch body (Google Calendar API v3). */
export function googleWatchBody(channelId: string, address: string, token: string, now = Date.now()): Record<string, unknown> {
  return {
    id: channelId,
    type: 'web_hook',
    address,
    token,
    params: { ttl: String(Math.floor(GOOGLE_WATCH_TTL_MS / 1000)) },
    expiration: now + GOOGLE_WATCH_TTL_MS,
  };
}

/** POST /channels/stop body. */
export function googleStopBody(channelId: string, resourceId: string): Record<string, unknown> {
  return { id: channelId, resourceId };
}

export function googleWatchUrl(calendarId: string): string {
  return `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events/watch`;
}

export const GOOGLE_STOP_URL = 'https://www.googleapis.com/calendar/v3/channels/stop';

/** POST /subscriptions body (Microsoft Graph). `resource` is the calendar
 *  events collection of the shared mailbox or of the signed-in person. */
export function outlookSubscriptionBody(
  resource: string, address: string, clientState: string, now = Date.now(),
): Record<string, unknown> {
  return {
    changeType: 'created,updated,deleted',
    notificationUrl: address,
    resource,
    expirationDateTime: new Date(now + OUTLOOK_SUBSCRIPTION_TTL_MS).toISOString(),
    clientState,
    latestSupportedTlsVersion: 'v1_2',
  };
}

export function outlookSubscriptionRenewBody(now = Date.now()): Record<string, unknown> {
  return { expirationDateTime: new Date(now + OUTLOOK_SUBSCRIPTION_TTL_MS).toISOString() };
}

export const OUTLOOK_SUBSCRIPTIONS_URL = 'https://graph.microsoft.com/v1.0/subscriptions';
export const outlookSubscriptionUrl = (id: string): string =>
  `${OUTLOOK_SUBSCRIPTIONS_URL}/${encodeURIComponent(id)}`;

export interface CalendarNotification {
  provider: CalendarWebhookProvider;
  channel_id: string;
  /** The channel token / clientState the provider echoed back. */
  token: string;
  /** Idempotency key: one provider delivery is applied once. */
  dedup_key: string;
  resource_state: string;
}

/** Google delivers headers only: X-Goog-Channel-Id/-Token/-Resource-State,
 *  X-Goog-Message-Number (monotonic per channel) and X-Goog-Resource-Id. */
export function parseGoogleNotification(headers: Record<string, string | string[] | undefined>): CalendarNotification | null {
  const h = (name: string): string => {
    const v = headers[name];
    return typeof v === 'string' ? v.trim() : '';
  };
  const channelId = h('x-goog-channel-id');
  const token = h('x-goog-channel-token');
  if (!channelId || !token) return null;
  const state = h('x-goog-resource-state') || 'exists';
  const message = h('x-goog-message-number');
  return {
    provider: 'google',
    channel_id: channelId,
    token,
    dedup_key: `google:${channelId}:${message || state}`,
    resource_state: state,
  };
}

/** Graph delivers { value: [{ subscriptionId, clientState, changeType,
 *  resource, resourceData: { id } }] }; each entry is one notification. */
export function parseOutlookNotifications(body: unknown, now = Date.now()): CalendarNotification[] {
  const value = (body as { value?: unknown } | null)?.value;
  if (!Array.isArray(value)) return [];
  const out: CalendarNotification[] = [];
  for (const raw of value) {
    if (!raw || typeof raw !== 'object') continue;
    const n = raw as Record<string, unknown>;
    const channelId = typeof n.subscriptionId === 'string' ? n.subscriptionId.trim() : '';
    const token = typeof n.clientState === 'string' ? n.clientState : '';
    if (!channelId || !token) continue;
    const data = (n.resourceData as Record<string, unknown> | undefined) ?? {};
    const resourceId = typeof data.id === 'string' ? data.id : '';
    const changeType = typeof n.changeType === 'string' ? n.changeType : 'updated';
    const etag = typeof data['@odata.etag'] === 'string' ? data['@odata.etag'] : '';
    const stamp = etag || String(Math.floor(now / 300_000));
    out.push({
      provider: 'outlook',
      channel_id: channelId,
      token,
      // Graph has no delivery id: the same change redelivered carries the
      // same resource id + change type; a later real change to the same
      // event still triggers a pull because the pull itself is idempotent
      // and the dedup window is the stored event row, never the sync.
      dedup_key: `outlook:${channelId}:${resourceId || 'calendar'}:${changeType}:${stamp}`,
      resource_state: changeType,
    });
  }
  return out;
}

/** True when a channel must be renewed now (missing/expired/within a day). */
export function channelDueForRenewal(expiration: string | null, now = Date.now()): boolean {
  if (!expiration) return true;
  const t = new Date(expiration).getTime();
  return !Number.isFinite(t) || t - now < 24 * 3600_000;
}
