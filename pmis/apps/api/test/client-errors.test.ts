import { describe, expect, it } from 'vitest';
import { ClientErrorsController, clientErrorRateKeys, sanitiseClientError } from '../src/logs/client-errors.controller';
import { ClientErrorsService } from '../src/logs/client-errors.service';

/** Report2 opportunity 5: the receiver keeps only short, plain fields and the route path. */
describe('client error sanitising', () => {
  it('clips fields and drops the route query and fragment', () => {
    const r = sanitiseClientError({ message: 'x'.repeat(900), route: '/sites/1?token=secret#top', stack: 'y'.repeat(9000) });
    expect(r.message).toHaveLength(500);
    expect(r.route).toBe('/sites/1');
    expect(r.stack).toHaveLength(4000);
  });
  it('turns junk into empty fields', () => {
    expect(sanitiseClientError(null)).toEqual({ message: '', route: '', stack: '' });
    expect(sanitiseClientError({ message: 5, route: {}, stack: [] })).toEqual({ message: '', route: '', stack: '' });
  });
});

/** Instinct notes: the receiver limits per user AND per address, and validates before limiting. */
describe('client error rate limit + auth', () => {
  const auth = { user: { id: 'u1' }, state: { guest: null }, apiToken: undefined } as never;
  const req = { ip: '10.0.0.1' } as never;
  const stubDb = () => ({ tx: { $queryRaw: async () => [{ j: { accepted: true } }] } }) as never;

  it('splits the keys per user and per address', () => {
    expect(clientErrorRateKeys('u1', '10.0.0.1')).toEqual({ user: 'client-errors:user:u1', ip: 'client-errors:ip:10.0.0.1' });
    expect(clientErrorRateKeys('u1', null)).toEqual({ user: 'client-errors:user:u1', ip: 'client-errors:ip:unknown' });
    expect(clientErrorRateKeys('u2', '10.0.0.1').user).not.toBe(clientErrorRateKeys('u1', '10.0.0.1').user);
  });

  it('validates before limiting: junk never hits the limiter', async () => {
    const hits: string[] = [];
    const limiter = { hit: async (k: string) => { hits.push(k); return 0; } } as never;
    const c = new ClientErrorsController(new ClientErrorsService(stubDb()), limiter);
    await expect(c.report(auth, {}, req)).rejects.toThrow();
    expect(hits).toEqual([]);
  });

  it('hits both the user key and the address key for a valid report', async () => {
    const hits: string[] = [];
    const limiter = { hit: async (k: string) => { hits.push(k); return 0; } } as never;
    const c = new ClientErrorsController(new ClientErrorsService(stubDb()), limiter);
    await expect(c.report(auth, { message: 'boom', route: '/sites/1', stack: '' }, req)).resolves.toEqual({ accepted: true });
    expect(hits).toEqual(['client-errors:user:u1', 'client-errors:ip:10.0.0.1']);
  });

  it('refuses a personal API token without hitting the limiter', async () => {
    const hits: string[] = [];
    const limiter = { hit: async (k: string) => { hits.push(k); return 0; } } as never;
    const c = new ClientErrorsController(new ClientErrorsService(stubDb()), limiter);
    const tokenAuth = { user: { id: 'u1' }, state: { guest: null }, apiToken: { id: 't1', scopes: [] } } as never;
    await expect(c.report(tokenAuth, { message: 'boom' }, req)).rejects.toThrow();
    expect(hits).toEqual([]);
  });
});
