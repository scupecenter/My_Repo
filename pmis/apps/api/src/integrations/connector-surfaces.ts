/**
 * Point 9 surfaces for packages 15 (SharePoint/OneDrive) and 16
 * (WhatsApp/Telegram/SMS): a read-only Mobile summary and a Report Center
 * aggregate over the real recorded state (connection status, file events and
 * links; channel state and the delivery log). Pure whitelist projections:
 * secrets, senders, templates, destinations, provider ids, file URLs and
 * error/detail text never leave through these surfaces.
 */
/**
 * Central catalogue (package 1) entries owned by this carrier: SharePoint
 * and OneDrive on Settings tab 6 (storage_files, package 15); WhatsApp,
 * Telegram and SMS on tab 2 (messaging_notifications, package 16).
 * Arabic/English, OFF by default, sealed secret only, pinned hosts.
 */
export const CHANNEL_CATALOG = [
  { catalogId: 'sharepoint-onedrive', key: 'sharepoint', provider: 'sharepoint-onedrive',
    packageNo: 15, tab: 6, tabKey: 'storage_files',
    tabLabelEn: 'Storage & files', tabLabelAr: 'التخزين والملفات',
    labelEn: 'SharePoint / OneDrive', labelAr: 'شيربوينت وون درايف', defaultEnabled: false,
    secretFields: ['client_secret'], hosts: ['graph.microsoft.com', 'login.microsoftonline.com'],
    direction: 'inbound_outbound', conflictPolicy: 'manual',
    fieldMap: [{ source: 'id', target: 'item_id', required: true },
      { source: 'parentReference.driveId', target: 'drive_id', fk_entity: 'm365_file_links' }] },
  { catalogId: 'onedrive', key: 'onedrive', provider: 'onedrive',
    packageNo: 15, tab: 6, tabKey: 'storage_files',
    tabLabelEn: 'Storage & files', tabLabelAr: 'التخزين والملفات',
    labelEn: 'OneDrive', labelAr: 'ون درايف', defaultEnabled: false,
    secretFields: ['client_secret'], hosts: ['graph.microsoft.com', 'login.microsoftonline.com'],
    direction: 'inbound_outbound', conflictPolicy: 'manual',
    fieldMap: [{ source: 'id', target: 'item_id', required: true },
      { source: 'parentReference.driveId', target: 'drive_id', fk_entity: 'm365_file_links' }] },
  { catalogId: 'whatsapp', key: 'whatsapp', provider: 'whatsapp',
    packageNo: 16, tab: 2, tabKey: 'messaging_notifications',
    tabLabelEn: 'Messaging & notifications', tabLabelAr: 'المراسلة والإشعارات',
    labelEn: 'WhatsApp', labelAr: 'واتساب', defaultEnabled: false,
    secretFields: ['access_token'], hosts: ['graph.facebook.com'],
    direction: 'inbound_outbound', conflictPolicy: 'manual',
    fieldMap: [{ source: 'statuses[].id', target: 'external_id', required: true },
      { source: 'statuses[].biz_opaque_callback_data', target: 'delivery_id', fk_entity: 'outbound_deliveries' }] },
  { catalogId: 'telegram', key: 'telegram', provider: 'telegram',
    packageNo: 16, tab: 2, tabKey: 'messaging_notifications',
    tabLabelEn: 'Messaging & notifications', tabLabelAr: 'المراسلة والإشعارات',
    labelEn: 'Telegram', labelAr: 'تيليجرام', defaultEnabled: false,
    secretFields: ['bot_token'], hosts: ['api.telegram.org'],
    direction: 'inbound_outbound', conflictPolicy: 'manual',
    fieldMap: [{ source: 'message.message_id', target: 'external_id', required: true },
      { source: 'message.chat.id', target: 'destination_ref', fk_entity: 'outbound_destinations' }] },
  { catalogId: 'sms', key: 'sms', provider: 'sms',
    packageNo: 16, tab: 2, tabKey: 'messaging_notifications',
    tabLabelEn: 'Messaging & notifications', tabLabelAr: 'المراسلة والإشعارات',
    labelEn: 'SMS', labelAr: 'الرسائل النصية', defaultEnabled: false,
    secretFields: ['api_key'], hosts: ['api.twilio.com', 'rest.nexmo.com'],
    direction: 'inbound_outbound', conflictPolicy: 'manual',
    fieldMap: [{ source: 'MessageSid', target: 'external_id', required: true },
      { source: 'MessageStatus', target: 'state', fk_entity: 'outbound_deliveries' }] },
] as const;
export const channelCatalogEntry = (key: string) =>
  CHANNEL_CATALOG.find((e) => e.key === key) ?? null;

/** Admin custom field mapping for channel inbound: local field -> target. */
export type ChannelFieldMapping = Partial<Record<
  'external_id' | 'state' | 'destination_ref' | 'delivery_id' | 'occurred_at', string>>;
export type ChannelConflictPolicy = 'provider_wins' | 'local_wins' | 'manual';

export function validateChannelFieldMapping(raw: unknown): {
  ok: boolean; mapping: ChannelFieldMapping; errors: string[];
} {
  const errors: string[] = []; const mapping: ChannelFieldMapping = {};
  if (raw === undefined || raw === null) return { ok: true, mapping, errors };
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, mapping, errors: ['field_mapping_not_object'] };
  }
  const local = ['external_id', 'state', 'destination_ref', 'delivery_id', 'occurred_at'];
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (!local.includes(k)) { errors.push(`unknown_field:${k}`); continue; }
    if (typeof v !== 'string' || !/^[a-z][a-z0-9_]{0,60}$/.test(v)
        || /secret|token|password|api_key/.test(v)) { errors.push(`bad_target:${k}`); continue; }
    mapping[k as keyof ChannelFieldMapping] = v;
  }
  return { ok: errors.length === 0, mapping, errors };
}

export interface ChannelInbound {
  channel: string;
  external_id: string | null;
  state: 'queued' | 'sent' | 'delivered' | 'read' | 'failed' | 'received';
  destination_ref: string | null;
  delivery_id: string | null;
  occurred_at: string | null;
  mapped: Record<string, unknown>;
  dedupe_key: string;
}

const inboundState = (v: unknown): ChannelInbound['state'] => {
  const s = typeof v === 'string' ? v.trim().toLowerCase() : '';
  if (['failed', 'undelivered', 'error', 'rejected', 'expired'].includes(s)) return 'failed';
  if (s === 'read' || s === 'seen') return 'read';
  if (s === 'delivered') return 'delivered';
  if (['sent', 'ok', 'accepted', 'success'].includes(s)) return 'sent';
  if (s === 'received' || s === 'message') return 'received';
  return 'queued';
};

/**
 * Normalise one native inbound/status payload (WhatsApp statuses[],
 * Telegram update, Twilio/Vonage status callback) onto the local
 * delivery vocabulary, applying the admin custom mapping. No body text,
 * phone number or secret is carried into the result.
 */
export function parseChannelInbound(
  channel: 'whatsapp' | 'telegram' | 'sms', payload: unknown,
  mapping?: ChannelFieldMapping,
): ChannelInbound {
  const root = (payload && typeof payload === 'object' && !Array.isArray(payload))
    ? payload as Record<string, unknown> : {};
  let externalId: string | null = null; let stateRaw: unknown = null;
  let destinationRef: string | null = null; let deliveryId: string | null = null;
  let occurredAt: string | null = null;
  const dig = (o: unknown, path: string): unknown => path.split('.').reduce<unknown>(
    (acc, k) => (acc && typeof acc === 'object' ? (acc as Record<string, unknown>)[k] : undefined), o);
  const text = (v: unknown): string | null =>
    (typeof v === 'string' && v ? v : typeof v === 'number' ? String(v) : null);
  if (channel === 'whatsapp') {
    const entry = (Array.isArray(root.entry) ? root.entry[0] : root) as Record<string, unknown> | undefined;
    const change = (Array.isArray(entry?.changes) ? entry.changes[0] : entry) as Record<string, unknown> | undefined;
    const value = (change?.value ?? change ?? {}) as Record<string, unknown>;
    const status = (Array.isArray(value.statuses) ? value.statuses[0] : undefined) as Record<string, unknown> | undefined;
    const message = (Array.isArray(value.messages) ? value.messages[0] : undefined) as Record<string, unknown> | undefined;
    externalId = text(status?.id ?? message?.id);
    stateRaw = status?.status ?? (message ? 'received' : null);
    deliveryId = text(status?.biz_opaque_callback_data);
    occurredAt = text(status?.timestamp ?? message?.timestamp);
  } else if (channel === 'telegram') {
    const message = (root.message ?? root.edited_message ?? {}) as Record<string, unknown>;
    externalId = text(message.message_id ?? root.update_id);
    stateRaw = message.message_id !== undefined ? 'received' : null;
    destinationRef = text(dig(message, 'chat.id'));
    occurredAt = text(message.date);
  } else {
    externalId = text(root.MessageSid ?? root.messageId ?? root['message-id']);
    stateRaw = root.MessageStatus ?? root.status;
    deliveryId = text(root['client-ref'] ?? root.clientRef);
    occurredAt = text(root.Timestamp ?? root.timestamp);
  }
  const base: Record<string, unknown> = {
    external_id: externalId, state: inboundState(stateRaw),
    destination_ref: destinationRef, delivery_id: deliveryId, occurred_at: occurredAt,
  };
  const mapped: Record<string, unknown> = { ...base };
  for (const [local, target] of Object.entries(mapping ?? {})) {
    if (target && local in base) mapped[target] = base[local];
  }
  return {
    channel, external_id: externalId, state: inboundState(stateRaw),
    destination_ref: destinationRef, delivery_id: deliveryId,
    occurred_at: occurredAt, mapped,
    dedupe_key: `channel-inbound:${channel}:${externalId ?? 'unknown'}:${inboundState(stateRaw)}`,
  };
}

/**
 * Conflict decision when an inbound status meets the local delivery row:
 * a terminal local state (delivered/read/failed) is never regressed by a
 * late queued/sent status under manual/local_wins; provider_wins applies
 * the provider state as-is.
 */
export function channelConflictDecision(input: {
  policy: ChannelConflictPolicy;
  localState: ChannelInbound['state'] | null;
  inboundState: ChannelInbound['state'];
}): { action: 'apply' | 'keep' | 'conflict'; reason: string } {
  const terminal = ['delivered', 'read', 'failed'];
  if (input.policy === 'provider_wins') return { action: 'apply', reason: 'provider_wins' };
  if (input.localState && terminal.includes(input.localState)
      && !terminal.includes(input.inboundState)) {
    return input.policy === 'manual'
      ? { action: 'conflict', reason: 'terminal_local_state' }
      : { action: 'keep', reason: 'local_wins_terminal' };
  }
  return { action: 'apply', reason: input.policy };
}

type Json = Record<string, unknown>;
const obj = (v: unknown): Json => (v && typeof v === 'object' && !Array.isArray(v) ? v as Json : {});
const items = (v: unknown): Json[] => {
  const a = obj(v).items;
  return Array.isArray(a) ? a.filter((x): x is Json => !!x && typeof x === 'object') : [];
};
const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const bool = (v: unknown): boolean => v === true;
function byKey(rows: Json[], field: string): { key: string; count: number }[] {
  const m = new Map<string, number>();
  for (const r of rows) { const k = str(r[field]) ?? 'unknown'; m.set(k, (m.get(k) ?? 0) + 1); }
  return [...m.entries()].map(([key, count]) => ({ key, count })).sort((a, b) => b.count - a.count || a.key.localeCompare(b.key));
}

export function m365MobileSummary(kind: string, statusRaw: unknown, eventsRaw: unknown, linksRaw: unknown) {
  const status = obj(statusRaw); const ev = items(eventsRaw); const li = items(linksRaw);
  const lastTest = obj(status.last_test);
  return {
    surface: 'mobile' as const, connector: kind, read_only: true, tab: 6, tab_key: 'storage_files',
    enabled: bool(status.enabled),
    last_test_ok: status.last_test ? bool(lastTest.ok) : null,
    last_test_at: str(lastTest.tested_at),
    events_total: ev.length,
    events_ok: ev.filter((e) => e.status === 'ok').length,
    events_failed: ev.filter((e) => e.status === 'failed').length,
    links_total: li.length,
    last_event_at: str(ev[0]?.created_at),
  };
}

export function m365ReportCenter(kind: string, statusRaw: unknown, eventsRaw: unknown, linksRaw: unknown) {
  const ev = items(eventsRaw); const li = items(linksRaw);
  const mobile = m365MobileSummary(kind, statusRaw, eventsRaw, linksRaw);
  return {
    surface: 'report_center' as const, connector: kind, read_only: true, tab: 6, tab_key: 'storage_files',
    enabled: mobile.enabled, last_test_ok: mobile.last_test_ok, last_test_at: mobile.last_test_at,
    totals: { events: ev.length, ok: mobile.events_ok, failed: mobile.events_failed, links: li.length },
    by_operation: byKey(ev, 'operation'),
    by_status: byKey(ev, 'status'),
    by_entity_type: byKey(li, 'entity_type'),
    by_relation: byKey(li, 'relation'),
    recent: ev.slice(0, 20).map((e) => ({ id: str(e.id), operation: str(e.operation), status: str(e.status), created_at: str(e.created_at) })),
    recent_links: li.slice(0, 20).map((l) => ({ id: str(l.id), entity_type: str(l.entity_type), relation: str(l.relation), created_at: str(l.created_at) })),
  };
}

function channelRows(channelsRaw: unknown): Json[] {
  const a = obj(channelsRaw).channels;
  return Array.isArray(a) ? a.filter((x): x is Json => !!x && typeof x === 'object') : [];
}
const channelView = (c: Json) => ({
  channel: str(c.channel), enabled: bool(c.enabled), provider: str(c.provider), has_key: bool(c.has_key),
  queued: num(c.queued), held: num(c.held), sent_24h: num(c.sent_24h), dead_24h: num(c.dead_24h),
  last_test_status: str(c.last_test_status), last_test_at: str(c.last_test_at),
});

export function outboundMobileSummary(channelsRaw: unknown, deliveriesRaw: unknown) {
  const root = obj(channelsRaw); const ch = channelRows(channelsRaw); const de = items(deliveriesRaw);
  const views = ch.map(channelView);
  return {
    surface: 'mobile' as const, connector: 'outbound_channels', read_only: true, tab: 2, tab_key: 'messaging_notifications',
    master_enabled: bool(root.master_enabled), locked: bool(root.locked),
    channels_total: views.length,
    channels_enabled: views.filter((c) => c.enabled).length,
    queued: views.reduce((s, c) => s + c.queued, 0),
    held: views.reduce((s, c) => s + c.held, 0),
    sent_24h: views.reduce((s, c) => s + c.sent_24h, 0),
    dead_24h: views.reduce((s, c) => s + c.dead_24h, 0),
    deliveries_total: de.length,
    channels: views,
  };
}

export function outboundReportCenter(channelsRaw: unknown, deliveriesRaw: unknown) {
  const de = items(deliveriesRaw);
  const mobile = outboundMobileSummary(channelsRaw, deliveriesRaw);
  const count = (s: string) => de.filter((d) => d.status === s).length;
  return {
    surface: 'report_center' as const, connector: 'outbound_channels', read_only: true, tab: 2, tab_key: 'messaging_notifications',
    master_enabled: mobile.master_enabled,
    totals: {
      deliveries: de.length, sent: count('sent'), dead: count('dead'), queued: count('queued'), blocked: count('blocked'),
      channels: mobile.channels_total, channels_enabled: mobile.channels_enabled,
      queued_now: mobile.queued, held: mobile.held, sent_24h: mobile.sent_24h, dead_24h: mobile.dead_24h,
    },
    by_channel: byKey(de, 'channel'),
    by_status: byKey(de, 'status'),
    by_event: byKey(de, 'event'),
    channels: mobile.channels,
    recent: de.slice(0, 20).map((d) => ({
      id: str(d.id), channel: str(d.channel), kind: str(d.kind), event: str(d.event),
      status: str(d.status), attempts: num(d.attempts), created_at: str(d.created_at), sent_at: str(d.sent_at),
    })),
  };
}
