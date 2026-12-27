/** Central registry is the consumer; the channels carrier owns the one messenger adapter set. */
import { describe, expect, it } from 'vitest';
import { CHANNEL_DESCRIPTORS, ChannelRegistry, MockAdapter, registerMessengerAdapter, channelRegistry } from '../src/notifications/channel-registry';

describe('channel registry single adapter set', () => {
  it('eleven channels, messenger ones name their adapter and need a key', () => {
    expect(CHANNEL_DESCRIPTORS).toHaveLength(11);
    for (const d of CHANNEL_DESCRIPTORS.filter((x) => x.adapter)) expect(d.needsKey).toBe(true);
  });
  it('an adapter without validate plugs in with a no-op check', async () => {
    registerMessengerAdapter({
      channel: 'telegram', maxText: 1000,
      validateSecret: () => null,
      send: async () => ({ ok: true, retry: false, id: 'x1' }),
    });
    const a = channelRegistry.get('telegram');
    expect(a?.validate({ provider: 'telegram', sender: '', templates: {}, max_attempts: 3, backoff_minutes: [1] })).toBeNull();
    const r = await channelRegistry.send('telegram', { to: '@chan', text: 'hi', key: 'k1' },
      { provider: 'telegram', sender: '', templates: {}, max_attempts: 3, backoff_minutes: [1] }, 'secret');
    expect(r.ok).toBe(true);
  });
  it('mock stays the test double', () => {
    expect(new ChannelRegistry([new MockAdapter()]).keys()).toEqual(['mock']);
  });
});
