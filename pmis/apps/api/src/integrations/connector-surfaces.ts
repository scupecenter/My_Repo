/**
 * Point 9 surfaces for packages 15 (SharePoint/OneDrive) and 16
 * (WhatsApp/Telegram/SMS): a read-only Mobile summary and a Report Center
 * aggregate over the real recorded state (connection status, file events and
 * links; channel state and the delivery log). Pure whitelist projections:
 * secrets, senders, templates, destinations, provider ids, file URLs and
 * error/detail text never leave through these surfaces.
 */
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
