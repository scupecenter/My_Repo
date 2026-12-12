import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, expect, it } from 'vitest';
import { guardedHttpsAgent, guardedLookup, postGuarded, staticHostRefused } from '../src/integrations/net-guard';
import { checkWebhookUrl, isBlockedAddress } from '../src/integrations/outbound.service';

/** Outbound connections check every resolved address at connection time and never follow a redirect (webhooks incl. chat, web push). A literal host never reaches DNS, so it is checked before connecting. */
const publicOnly = (a: string) => !/^(127\.|10\.|192\.168\.|::1$)/.test(a);
const privateOnly = (a: string) => !publicOnly(a);
const look = (rule: (a: string) => boolean, host: string) => new Promise<unknown>((resolve) => guardedLookup(rule)(host, { all: true }, (err, addr) => resolve(err ? err.message : addr)));

describe('net-guard', () => {
  it('the lookup refuses a name that resolves to an address the rule forbids, and answers one that passes', async () => {
    expect(await look(publicOnly, 'localhost')).toBe('address not allowed');
    expect(await look(privateOnly, 'localhost')).toEqual(expect.arrayContaining([expect.objectContaining({ address: expect.stringMatching(/^(127\.0\.0\.1|::1)$/) })]));
  });
  it('refuses literal and well-known internal hosts at save time without DNS', () => {
    expect(staticHostRefused('https://127.0.0.1/x', publicOnly)).toBe('address not allowed');
    expect(staticHostRefused('https://localhost/x', publicOnly)).toBe('address not allowed');
    expect(staticHostRefused('https://db.internal/x', publicOnly)).toBe('address not allowed');
    expect(staticHostRefused('https://localhost./x', publicOnly)).toBe('address not allowed');
    expect(staticHostRefused('https://db.internal./x', publicOnly)).toBe('address not allowed');
    expect(staticHostRefused('https://push.example.test/x', publicOnly)).toBeNull();
    expect(staticHostRefused('nope', publicOnly)).toBe('not a URL');
  });
  it('posts, returns the status, does not follow a redirect and refuses a forbidden address before sending anything', async () => {
    let hits = 0; let redirected = 0;
    const target = createServer((_q, r) => { redirected++; r.end('x'); });
    await new Promise<void>((r) => target.listen(0, '127.0.0.1', r));
    const srv = createServer((req, res) => {
      hits++; req.resume();
      req.on('end', () => {
        if (req.url === '/redir') { res.statusCode = 302; res.setHeader('location', `http://127.0.0.1:${(target.address() as AddressInfo).port}/`); res.end(); } else res.end('ok');
      });
    });
    await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
    const base = `http://localhost:${(srv.address() as AddressInfo).port}`;
    expect(await postGuarded(`${base}/ok`, { 'content-type': 'application/json' }, '{}', 5000, privateOnly)).toEqual({ status: 200 });
    expect(await postGuarded(`${base}/redir`, {}, '{}', 5000, privateOnly)).toEqual({ status: 302 });
    expect(redirected).toBe(0);
    const before = hits;
    await expect(postGuarded(`${base}/ok`, {}, '{}', 5000, publicOnly)).rejects.toThrow(/address not allowed/);
    // a literal host skips DNS entirely: it must be refused before connecting, not by the lookup
    await expect(postGuarded(`http://127.0.0.1:${(srv.address() as AddressInfo).port}/ok`, {}, '{}', 5000, publicOnly)).rejects.toThrow(/address not allowed/);
    expect(hits).toBe(before);
    await new Promise((r) => srv.close(r)); await new Promise((r) => target.close(r));
  });
  it('the https agent refuses a literal forbidden host before opening a socket (a stored push endpoint)', async () => {
    const agent = guardedHttpsAgent(publicOnly);
    const err = await new Promise<Error | null>((resolve) => {
      (agent.createConnection as (o: unknown, cb: (e: Error | null) => void) => unknown)({ host: '127.0.0.1', port: 443 }, resolve);
    });
    expect(err?.message).toBe('address not allowed');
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
