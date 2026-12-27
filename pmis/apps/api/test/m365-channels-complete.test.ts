import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { m365CollectPages, m365Config, m365ConfigFingerprint, m365RetryDelayMs, m365RetryableStatus, m365SyncLinkTarget } from '../src/integrations/m365-files-graph';
import { CONNECTOR_TEMPLATES } from '../src/integrations/framework/connector-templates';
import { channelDeliveryState } from '../src/integrations/channels';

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
  it('a nextLink loop stops at the page cap and reports incomplete', async () => {
    const out = await m365CollectPages(async () => ({ value: [{ id: 'x' }], '@odata.nextLink': 'loop' }), 'loop', 3);
    expect(out.complete).toBe(false);
    expect(out.value).toHaveLength(3);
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
  });
});
