import { describe, expect, it } from 'vitest';
import { guardedHttpsAgent, staticHostRefused } from '../src/integrations/net-guard';
import { checkWebhookUrl, isBlockedAddress } from '../src/integrations/pinned-https';

/** Outbound connections check every resolved address at connection time and never follow a redirect (webhooks incl. chat, web push). A literal host never reaches DNS, so it is checked before connecting. */
const publicOnly = (a: string) => !/^(127\.|10\.|192\.168\.|::1$)/.test(a);
describe('net-guard', () => {
  it('refuses literal and well-known internal hosts at save time without DNS', () => {
    expect(staticHostRefused('https://127.0.0.1/x', publicOnly)).toBe('address not allowed');
    expect(staticHostRefused('https://localhost/x', publicOnly)).toBe('address not allowed');
    expect(staticHostRefused('https://db.internal/x', publicOnly)).toBe('address not allowed');
    expect(staticHostRefused('https://localhost./x', publicOnly)).toBe('address not allowed');
    expect(staticHostRefused('https://db.internal./x', publicOnly)).toBe('address not allowed');
    expect(staticHostRefused('https://push.example.test/x', publicOnly)).toBeNull();
    expect(staticHostRefused('nope', publicOnly)).toBe('not a URL');
  });
  it('the https agent refuses a literal forbidden host before opening a socket (a stored push endpoint)', async () => {
    const agent = guardedHttpsAgent(publicOnly);
    const err = await new Promise<Error | null>((resolve) => {
      (agent.createConnection as (o: unknown, cb: (e: Error | null) => void) => unknown)({ host: '127.0.0.1', port: 443 }, resolve);
    });
    expect(err?.message).toBe('address not allowed');
    // a name that resolves to a forbidden address is refused by the guarded lookup
    const dnsErr = await new Promise<Error | null>((resolve) => {
      (agent.createConnection as (o: unknown, cb: (e: Error | null) => void) => unknown)({ host: 'localhost', port: 443 }, resolve);
    });
    expect(dnsErr?.message).toBe('address not allowed');
    agent.destroy();
  });
  it('the address rule judges an IPv6 form that embeds an IPv4 address by the embedded address', async () => {
    for (const bad of ['127.0.0.1', '10.0.0.5', '169.254.169.254', '::1', '::', 'fd00::1', 'fe80::1', '::ffff:127.0.0.1', '::ffff:7f00:1', '::ffff:0:7f00:1', '64:ff9b::7f00:1', '2002:7f00:1::', 'not-an-address']) expect(isBlockedAddress(bad), bad).toBe(true);
    for (const ok of ['8.8.8.8', '::ffff:808:808', '2606:4700:4700::1111']) expect(isBlockedAddress(ok), ok).toBe(false);
    // a URL parser writes the mapped form in hex; the save-time and send-time check must still refuse it
    expect(await checkWebhookUrl('https://[::ffff:127.0.0.1]/x')).toBe('address not allowed');
    expect(await checkWebhookUrl('https://localhost./x')).toBe('address not allowed');
    expect(await checkWebhookUrl('https://8.8.8.8/x')).toBeNull();
  });
});
