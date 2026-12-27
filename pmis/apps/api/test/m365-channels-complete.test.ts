import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { m365CollectPages, m365Config, m365ConfigFingerprint, m365RetryDelayMs, m365RetryableStatus, m365SyncLinkTarget } from '../src/integrations/m365-files-graph';
import { CONNECTOR_TEMPLATES } from '../src/integrations/framework/connector-templates';
import { channelDeliveryState, createAdapters } from '../src/integrations/channels';

describe('SharePoint/OneDrive + channels completeness (packages 15, 16)', () => {
  it('follows @odata.nextLink until exhausted, no 200-item ceiling', async () => {
    const pages: Record<string, unknown> = {
      first: { value: [{ id: '1' }, { id: '2' }], '@odata.nextLink': 'https://graph.microsoft.com/v1.0/next2' },
      'https://graph.microsoft.com/v1.0/next2': { value: [{ id: '3' }], '@odata.nextLink': 'https://graph.microsoft.com/v1.0/next3' },
      'https://graph.microsoft.com/v1.0/next3': { value: [{ id: '4' }] },
    };
    const seen: string[] = [];
    const out = await m365CollectPages(async (path) => { seen.push(path); return pages[path] as Record<string, unknown>; }, 'first');
    expect(out.value.map((v) => (v as { id: string }).id)).toEqual(['1', '2', '3', '4']);
    expect(out.complete).toBe(true);
    expect(seen).toHaveLength(3);
  });
  it('a repeated nextLink is a provider loop: stops, reports incomplete, no page cap', async () => {
    const out = await m365CollectPages(async () => ({ value: [{ id: 'x' }], '@odata.nextLink': 'loop' }), 'loop');
    expect(out.complete).toBe(false);
    expect(out.value).toHaveLength(1);
    // 60 legitimate pages (past the old 50-page cap) are collected complete.
    const many = await m365CollectPages(async (path) => {
      const n = Number(path);
      return n < 60 ? { value: [{ id: String(n) }], '@odata.nextLink': String(n + 1) } : { value: [{ id: '60' }] };
    }, '0');
    expect(many.complete).toBe(true);
    expect(many.value).toHaveLength(61);
  });
  it('legacy sync_max_items is ignored: no sync ceiling in config or scan', () => {
    const cfg = m365Config({ sync_max_items: 5 } as Record<string, unknown>);
    expect(cfg).not.toHaveProperty('sync_max_items');
    const root = join(__dirname, '..', '..', '..');
    const svc = readFileSync(join(root, 'apps/api/src/integrations/m365-files.service.ts'), 'utf8');
    expect(svc).not.toContain('sync_max_items');
    expect(svc).toContain('m365CollectPages(');
  });
  it('dedupe: the delivery id rides to WhatsApp and Vonage, never the secret', async () => {
    const bodies: string[] = [];
    const fetchFn = async (_url: string, init: { body: string }) => {
      bodies.push(init.body);
      return { status: 200, json: async () => ({ messages: [{ id: 'w1', status: '0', 'message-id': 'v1' }] }),
        headers: { get: () => null } };
    };
    const adapters = createAdapters(fetchFn as never);
    const wa = await adapters.whatsapp.send({ to: '+218910000000', text: 'hi', key: 'delivery-1' },
      { provider: 'default', sender: '123456789', templates: {}, max_attempts: 3, backoff_minutes: [1] }, 'token-token-token');
    expect(wa.ok).toBe(true);
    expect(JSON.parse(bodies[0]!).biz_opaque_callback_data).toBe('delivery-1');
    const sms = await adapters.sms.send({ to: '+218910000000', text: 'hi', key: 'delivery-2' },
      { provider: 'vonage', sender: '12345', templates: {}, max_attempts: 3, backoff_minutes: [1] }, 'key123:secret123');
    expect(sms.ok).toBe(true);
    expect(JSON.parse(bodies[1]!)['client-ref']).toBe('delivery-2');
    expect(bodies.join(' ')).not.toContain('secret123');
  });
  it('retry only transient Graph statuses, backoff honours Retry-After with a cap', () => {
    expect([429, 500, 502, 503, 504].map(m365RetryableStatus)).toEqual([true, true, true, true, true]);
    expect([200, 400, 401, 403, 404, 409].map(m365RetryableStatus)).toEqual([false, false, false, false, false, false]);
    expect(m365RetryDelayMs(0, 2)).toBe(2000);
    expect(m365RetryDelayMs(0, 9999)).toBe(30000);
    expect(m365RetryDelayMs(2, undefined)).toBe(4000);
  });
  it('provider delivery states map to the one delivery vocabulary', () => {
    expect(channelDeliveryState('whatsapp', 'sent')).toBe('sent');
    expect(channelDeliveryState('whatsapp', 'delivered')).toBe('delivered');
    expect(channelDeliveryState('whatsapp', 'read')).toBe('read');
    expect(channelDeliveryState('whatsapp', 'failed')).toBe('failed');
    expect(channelDeliveryState('telegram', 'ok')).toBe('sent');
    expect(channelDeliveryState('sms', 'queued')).toBe('queued');
    expect(channelDeliveryState('sms', 'undelivered')).toBe('failed');
    expect(channelDeliveryState('sms', 'whatever')).toBe('queued');
  });
  it('test fingerprint binds the sealed secret and the OneDrive owner', () => {
    const cfg = m365Config({ tenant_id: 't', client_id: 'c', user_principal_name: 'a@contoso.com' });
    const a = m365ConfigFingerprint('onedrive', cfg, { client_secret: 'one' });
    expect(a).toBe(m365ConfigFingerprint('onedrive', cfg, { client_secret: 'one' }));
    expect(a).not.toBe(m365ConfigFingerprint('onedrive', cfg, { client_secret: 'two' }));
    expect(a).not.toBe(m365ConfigFingerprint('onedrive', cfg, { client_secret: 'one', refresh_token: 'r' }));
    const other = m365Config({ tenant_id: 't', client_id: 'c', user_principal_name: 'b@contoso.com' });
    expect(a).not.toBe(m365ConfigFingerprint('onedrive', other, { client_secret: 'one' }));
    expect(a).not.toContain('one');
  });
  it('custom inbound field mapping applies locally, invalid entity falls back', () => {
    const cfg = m365Config({ sync_field_map: {
      entity_type: 'project', relation: 'library_file',
      local_id_template: 'sp:{path}', name_template: '{name} ({item_id})',
    } });
    expect(m365SyncLinkTarget(cfg, { id: 'i1', name: 'a.pdf', path: 'Docs/a.pdf', drive_id: 'd1' }))
      .toEqual({ entity_type: 'project', local_id: 'sp:Docs/a.pdf', relation: 'library_file', name: 'a.pdf (i1)' });
    const bad = m365Config({ sync_field_map: { entity_type: 'nope' } });
    expect(m365SyncLinkTarget(bad, { id: 'i1', name: 'a.pdf', path: 'Docs/a.pdf', drive_id: null }))
      .toEqual({ entity_type: 'document', local_id: 'Docs/a.pdf', relation: 'synchronized', name: 'a.pdf' });
  });
  it('central catalogue carries both packages, OFF by construction (defaults only)', () => {
    const keys = CONNECTOR_TEMPLATES.map((t) => t.key);
    for (const k of ['sharepoint', 'onedrive', 'whatsapp', 'telegram', 'sms']) expect(keys).toContain(k);
    for (const t of CONNECTOR_TEMPLATES) {
      expect(JSON.stringify(t.config_defaults)).not.toMatch(/secret|token|password/i);
    }
  });
  it('full M365 delete door and screen test-while-off / SMS provider wiring', () => {
    const root = join(__dirname, '..', '..', '..');
    const read = (f: string) => readFileSync(join(root, f), 'utf8');
    const migration = read('apps/api/prisma/migrations/12744_m365_connection_delete/migration.sql');
    expect(read('db/sql/12744_m365_connection_delete.sql')).toBe(migration);
    for (const table of ['m365_file_links', 'm365_sync_state', 'm365_oauth_states', 'm365_connection_tests', 'm365_decision_queue']) {
      expect(migration).toContain(`DELETE FROM public.${table}`);
    }
    const ui = read('apps/web/src/pages/settings/ExternalIntegrations.tsx');
    expect(ui).toContain("sharepoint: ['client_secret', 'refresh_token']");
    expect(ui).toContain('disabled={test.isPending}');
    expect(ui).not.toContain('disabled={!enabled || test.isPending}');
    const card = read('apps/web/src/pages/settings/OutboundChannelsCard.tsx');
    expect(card).toContain('outbound-sms-provider');
    expect(card).toContain('ch.channel === "sms" ? provider');
    // 12742 mirror + reservation, delete/SMS-provider i18n in both locales.
    const del = read('apps/api/prisma/migrations/12742_channel_delete/migration.sql');
    expect(read('db/sql/12742_channel_delete.sql')).toBe(del);
    expect(read('docs/reference/migration-reservations.md')).toContain('| 12742 | channel_delete |');
    for (const loc of ['ar', 'en']) {
      const json = read(`apps/web/src/i18n/${loc}.json`);
      for (const k of ['channel_delete', 'channel_delete_title', 'channel_delete_note', 'sms_provider']) {
        expect(json).toContain(`"${k}":`);
      }
    }
  });
  it('database test gate for SharePoint/OneDrive + uncapped link/sync doors (999990)', () => {
    const root = join(__dirname, '..', '..', '..');
    const read = (f: string) => readFileSync(join(root, f), 'utf8');
    const gate = read('apps/api/prisma/migrations/999990_channel_test_connection_gate/migration.sql');
    expect(read('db/sql/999990_channel_test_connection_gate.sql')).toBe(gate);
    expect(gate).toContain('m365_settings_fingerprint');
    expect(gate).toContain('db_fingerprint');
    expect(gate).toContain('CREATE TRIGGER m365_settings_test_gate');
    expect(gate).toContain("NEW.kind IN ('sharepoint', 'onedrive')");
    const linksDoor = gate.slice(gate.indexOf('m365_file_links_json'));
    expect(linksDoor).not.toContain('LIMIT 200');
    expect(linksDoor).not.toContain('LIMIT 1000');
  });
});
