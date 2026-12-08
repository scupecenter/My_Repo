import { createServer } from 'node:net';
import { describe, expect, it } from 'vitest';
import { postPinned, resolveWebhookTarget } from '../src/integrations/outbound.service';

/** P-L (PR #1280): the webhook request connects to the address that was checked, never to a second DNS answer; the TLS server name stays the original host. */
describe('webhook DNS pinning', () => {
  it('returns the checked address for an IP literal and refuses a blocked one', async () => {
    const ok = await resolveWebhookTarget('https://93.184.216.34/hook');
    expect('target' in ok && ok.target.address).toBe('93.184.216.34');
    expect(await resolveWebhookTarget('https://127.0.0.1/hook')).toEqual({ error: 'address not allowed' });
    expect(await resolveWebhookTarget('https://[::1]/hook')).toEqual({ error: 'address not allowed' });
    expect(await resolveWebhookTarget('http://93.184.216.34/')).toEqual({ error: 'https only' });
    expect(await resolveWebhookTarget('https://user:pw@93.184.216.34/')).toEqual({ error: 'no credentials in the URL' });
  });

  it('connects to the pinned address and sends the original host as the TLS server name', async () => {
    const seen: Buffer[] = [];
    const srv = createServer((sock) => {
      sock.on('data', (b) => {
        seen.push(b);
        sock.destroy();
      });
      sock.on('error', () => undefined);
    });
    await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
    const port = (srv.address() as { port: number }).port;
    // The host name does not resolve anywhere: only the pinned address can have been used.
    const target = { url: new URL(`https://pinned.invalid:${port}/h?x=1`), address: '127.0.0.1', family: 4 as const };
    await expect(postPinned(target, { 'content-type': 'application/json' }, '{}', 3000)).rejects.toBeTruthy();
    srv.close();
    const hello = Buffer.concat(seen);
    expect(hello.length).toBeGreaterThan(0);
    expect(hello.includes(Buffer.from('pinned.invalid'))).toBe(true);
  });
});
