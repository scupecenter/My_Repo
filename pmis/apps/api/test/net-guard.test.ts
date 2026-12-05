import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, expect, it } from 'vitest';
import { guardedLookup, postGuarded, staticHostRefused } from '../src/integrations/net-guard';

/** Outbound connections check every resolved address at connection time and never follow a redirect (webhooks, web push). */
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
    expect(hits).toBe(before);
    await new Promise((r) => srv.close(r)); await new Promise((r) => target.close(r));
  });
});
