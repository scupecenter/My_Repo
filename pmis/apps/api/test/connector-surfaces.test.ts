import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { m365MobileSummary, m365ReportCenter, outboundMobileSummary, outboundReportCenter } from '../src/integrations/connector-surfaces';

const SECRET = 'super-secret-value-123';
const status = { kind: 'sharepoint', enabled: true, secret: SECRET, last_test: { ok: true, tested_at: '2026-12-27T00:00:00Z', detail: { fingerprint: SECRET } } };
const events = { items: [
  { id: 'e1', operation: 'upload', status: 'ok', created_at: '2026-12-27T01:00:00Z', detail: { secret: SECRET }, error: SECRET, drive_id: SECRET },
  { id: 'e2', operation: 'upload', status: 'failed', created_at: '2026-12-27T02:00:00Z', detail: {}, error: SECRET },
  { id: 'e3', operation: 'link', status: 'ok', created_at: '2026-12-27T03:00:00Z', detail: {}, error: null },
] };
const links = { items: [
  { id: 'l1', entity_type: 'project', relation: 'document', created_at: '2026-12-27T01:00:00Z', web_url: `https://x/${SECRET}`, local_id: SECRET },
  { id: 'l2', entity_type: 'project', relation: 'document', created_at: '2026-12-27T02:00:00Z', web_url: SECRET },
  { id: 'l3', entity_type: 'decision', relation: 'decision_document', created_at: '2026-12-27T03:00:00Z' },
] };
const channels = { master_enabled: true, locked: false, channels: [
  { channel: 'whatsapp', enabled: true, provider: 'default', sender: SECRET, has_key: true, templates: { t: SECRET }, queued: 2, held: 1, sent_24h: 5, dead_24h: 1, last_error: SECRET, last_test_status: 'ok', last_test_at: '2026-12-27T00:00:00Z', last_test_detail: SECRET },
  { channel: 'telegram', enabled: false, provider: 'default', sender: '', has_key: false, templates: {}, queued: 0, held: 0, sent_24h: 0, dead_24h: 0, last_error: null, last_test_status: null, last_test_at: null },
  { channel: 'sms', enabled: true, provider: 'twilio', sender: SECRET, has_key: true, templates: {}, queued: 3, held: 0, sent_24h: 7, dead_24h: 2, last_error: SECRET, last_test_status: 'ok', last_test_at: '2026-12-27T00:00:00Z' },
] };
const deliveries = { items: [
  { id: 'd1', channel: 'whatsapp', kind: 'whatsapp', event: 'approval_due', status: 'sent', attempts: 1, created_at: '2026-12-27T01:00:00Z', sent_at: '2026-12-27T01:01:00Z', destination: SECRET, last_error: SECRET, provider_message_id: SECRET },
  { id: 'd2', channel: 'sms', kind: 'sms', event: 'sla_escalation', status: 'dead', attempts: 3, created_at: '2026-12-27T02:00:00Z', sent_at: null, destination: SECRET },
  { id: 'd3', channel: 'whatsapp', kind: 'whatsapp', event: 'approval_due', status: 'queued', attempts: 0, created_at: '2026-12-27T03:00:00Z', sent_at: null },
] };

describe('connector Mobile/Report Center surfaces (packages 15, 16, point 9)', () => {
  it('SharePoint/OneDrive mobile summary: real totals, no secrets', () => {
    const m = m365MobileSummary('sharepoint', status, events, links);
    expect(m).toMatchObject({ surface: 'mobile', connector: 'sharepoint', enabled: true, last_test_ok: true, events_total: 3, events_ok: 2, events_failed: 1, links_total: 3 });
    expect(JSON.stringify(m)).not.toContain(SECRET);
  });
  it('SharePoint/OneDrive report center: aggregates by operation/status/entity + sanitized log', () => {
    const r = m365ReportCenter('onedrive', status, events, links);
    expect(r.surface).toBe('report_center');
    expect(r.totals).toMatchObject({ events: 3, ok: 2, failed: 1, links: 3 });
    expect(r.by_operation).toEqual(expect.arrayContaining([{ key: 'upload', count: 2 }, { key: 'link', count: 1 }]));
    expect(r.by_entity_type).toEqual(expect.arrayContaining([{ key: 'project', count: 2 }, { key: 'decision', count: 1 }]));
    expect(r.recent).toHaveLength(3);
    expect(JSON.stringify(r)).not.toContain(SECRET);
  });
  it('WhatsApp/Telegram/SMS mobile summary: per-channel state, no secrets/sender', () => {
    const m = outboundMobileSummary(channels, deliveries);
    expect(m).toMatchObject({ surface: 'mobile', master_enabled: true, channels_total: 3, channels_enabled: 2, queued: 5, sent_24h: 12, dead_24h: 3 });
    expect(m.channels.map((c: { channel: string }) => c.channel)).toEqual(['whatsapp', 'telegram', 'sms']);
    expect(JSON.stringify(m)).not.toContain(SECRET);
  });
  it('WhatsApp/Telegram/SMS report center: aggregates by channel/status/event + sanitized log', () => {
    const r = outboundReportCenter(channels, deliveries);
    expect(r.surface).toBe('report_center');
    expect(r.totals).toMatchObject({ deliveries: 3, sent: 1, dead: 1, queued: 1 });
    expect(r.by_channel).toEqual(expect.arrayContaining([{ key: 'whatsapp', count: 2 }, { key: 'sms', count: 1 }]));
    expect(r.by_status).toEqual(expect.arrayContaining([{ key: 'sent', count: 1 }, { key: 'dead', count: 1 }]));
    expect(r.recent).toHaveLength(3);
    expect(JSON.stringify(r)).not.toContain(SECRET);
  });
  it('wiring: controllers, OpenAPI, web schema/hooks, mock and relations-map carry both surfaces', () => {
    const root = join(__dirname, '..', '..', '..');
    const read = (f: string) => readFileSync(join(root, f), 'utf8');
    expect(read('apps/api/src/settings/m365-files-settings.controller.ts')).toContain("mobile-summary");
    expect(read('apps/api/src/settings/m365-files-settings.controller.ts')).toContain("report-center");
    expect(read('apps/api/src/settings/outbound.controller.ts')).toContain("mobile-summary");
    expect(read('apps/api/src/settings/outbound.controller.ts')).toContain("report-center");
    const oa = read('contracts/openapi.yaml');
    for (const p of ['/settings/integrations/external/{kind}/files/mobile-summary', '/settings/integrations/external/{kind}/files/report-center', '/settings/integrations/outbound/mobile-summary', '/settings/integrations/outbound/report-center']) expect(oa).toContain(p);
    const schema = read('apps/web/src/api/schema.d.ts');
    for (const op of ['getM365FilesMobileSummary', 'getM365FilesReportCenter', 'getOutboundMobileSummary', 'getOutboundReportCenter']) expect(schema).toContain(op);
    expect(read('apps/web/src/api/outbound.ts')).toContain('useOutboundMobileSummary');
    expect(read('apps/web/src/api/outbound.ts')).toContain('useOutboundReportCenter');
    expect(read('apps/web/src/api/m365Files.ts')).toContain('useM365MobileSummary');
    expect(read('apps/web/src/pages/ReportCenter.tsx')).toContain('ConnectorReportPanel');
    expect(read('apps/web/src/components/mobile/MobileRoleInterfaces.tsx')).toContain('ConnectorMobilePanel');
    const mock = read('apps/web/src/mocks/handlers.settings.ts');
    expect(mock).toContain('outbound/mobile-summary');
    expect(mock).toContain('files/mobile-summary');
    const rel = read('docs/reference/relations-map.md');
    for (const k of ['SharePoint', 'OneDrive', 'WhatsApp', 'Telegram', 'mobile-summary', 'report-center']) expect(rel).toContain(k);
  });
});

import {
  CHANNEL_CATALOG, channelCatalogEntry, channelConflictDecision,
  parseChannelInbound, validateChannelFieldMapping,
} from '../src/integrations/connector-surfaces';

describe('channel audit completion (packages 15/16)', () => {
  it('catalogue: tab 6 storage, tab 2 messaging, OFF, bilingual', () => {
    expect(CHANNEL_CATALOG.map((e) => [e.key, e.tab, e.packageNo])).toEqual([
      ['sharepoint', 6, 15], ['onedrive', 6, 15],
      ['whatsapp', 2, 16], ['telegram', 2, 16], ['sms', 2, 16],
    ]);
    for (const e of CHANNEL_CATALOG) {
      expect(e.defaultEnabled).toBe(false);
      expect(e.labelAr.length).toBeGreaterThan(0);
      expect(e.secretFields.length).toBeGreaterThan(0);
    }
    expect(channelCatalogEntry('sms')?.hosts).toContain('api.twilio.com');
  });
  it('inbound WhatsApp/Telegram/SMS normalise with custom mapping', () => {
    const wa = parseChannelInbound('whatsapp', { entry: [{ changes: [{ value: {
      statuses: [{ id: 'wamid.1', status: 'delivered', biz_opaque_callback_data: 'd1' }] } }] }] },
      { external_id: 'provider_id' });
    expect(wa).toMatchObject({ external_id: 'wamid.1', state: 'delivered', delivery_id: 'd1' });
    expect(wa.mapped.provider_id).toBe('wamid.1');
    const tg = parseChannelInbound('telegram', { update_id: 9, message: { message_id: 5, chat: { id: 42 }, date: 1 } });
    expect(tg).toMatchObject({ external_id: '5', state: 'received', destination_ref: '42' });
    const sms = parseChannelInbound('sms', { MessageSid: 'SM1', MessageStatus: 'undelivered' });
    expect(sms).toMatchObject({ external_id: 'SM1', state: 'failed' });
    expect(validateChannelFieldMapping({ state: 'api_key' }).ok).toBe(false);
  });
  it('conflict: terminal local state never regresses under manual', () => {
    expect(channelConflictDecision({ policy: 'manual', localState: 'delivered', inboundState: 'sent' }).action)
      .toBe('conflict');
    expect(channelConflictDecision({ policy: 'provider_wins', localState: 'delivered', inboundState: 'sent' }).action)
      .toBe('apply');
  });
});
