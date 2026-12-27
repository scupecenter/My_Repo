import { describe, expect, it } from 'vitest';
import { m365CollectPages, m365RetryDelayMs, m365RetryableStatus } from '../src/integrations/m365-files-graph';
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
});
