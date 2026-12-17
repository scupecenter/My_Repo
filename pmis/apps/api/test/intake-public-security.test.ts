import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { API, startApp } from './helpers';

/** Gap 4 (security tests for the public intake forms): the shared link answers the same way for every link that does not work, is rate limited per IP, never sets a cookie and is never cached. */
let app: NestExpressApplication;
beforeAll(async () => { app = await startApp(); });
afterAll(async () => { await app.close(); });

const ip = (n: number) => `203.0.113.${n}`;
const get = (token: string, from: string) => request(app.getHttpServer()).get(`${API}/public/intake/${token}`).set('X-Forwarded-For', from);
const post = (token: string, from: string, body: object) => request(app.getHttpServer()).post(`${API}/public/intake/${token}`).set('X-Forwarded-For', from).send(body);

describe('public intake link: no information for a stranger', () => {
  it('answers every unknown token with the same 404, no cookie, not cached', async () => {
    const a = await get('a'.repeat(43), ip(10));
    const b = await get('b'.repeat(43), ip(10));
    expect(a.status).toBe(404);
    expect(b.status).toBe(404);
    // instance echoes each caller's own token path; everything else must be identical.
    expect({ ...a.body, request_id: undefined, instance: undefined }).toEqual({ ...b.body, request_id: undefined, instance: undefined });
    expect(a.headers['set-cookie']).toBeUndefined();
    expect(a.headers['cache-control']).toContain('no-store');
  });

  it('refuses a submit to an unknown token the same way, even with the honeypot field filled', async () => {
    const plain = await post('c'.repeat(43), ip(11), { values: {} });
    const bot = await post('c'.repeat(43), ip(11), { values: {}, website: 'http://spam.example' });
    expect(plain.status).toBe(404);
    expect(bot.status).toBe(404);
    expect(plain.headers['set-cookie']).toBeUndefined();
  });

  it('a managers-only route needs a session', async () => {
    const r = await request(app.getHttpServer()).get(`${API}/intake-forms`);
    expect([401, 403]).toContain(r.status);
  });
});

describe('public intake link: rate limits', () => {
  it('limits the page reads of one address (60 a minute) and leaves another address alone', async () => {
    let last = 0;
    for (let i = 0; i < 62; i += 1) last = (await get('d'.repeat(43), ip(20))).status;
    expect(last).toBe(429);
    expect((await get('d'.repeat(43), ip(21))).status).toBe(404);
  });

  it('limits the submits of one address (10 an hour)', async () => {
    let last = 0;
    for (let i = 0; i < 12; i += 1) last = (await post('e'.repeat(43), ip(30), { values: {} })).status;
    expect(last).toBe(429);
  });
});
