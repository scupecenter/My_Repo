import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { Actor, plainAdmin } from './wf-helpers';

/** Refused bodies of the handover auto-generation setting (3620, G-14): each bad rule shape is 422, and nothing is stored. Stacked on handover-autogen.test.ts. */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
});
afterAll(async () => {
  await app?.close();
  await db?.end();
});

const put = async (body: Record<string, unknown>) => {
  const cur = await admin.api.call('get', '/settings/handover-autogen');
  return admin.api.call('put', '/settings/handover-autogen', body, { 'If-Match': `"${(cur.body as { version: number }).version}"` });
};
const rule = (over: Record<string, unknown> = {}) => ({ template_code: 'PAC', on: 'task_close', streams: ['TE'], ...over });
const body = (rules: unknown[], over: Record<string, unknown> = {}) => ({ reason: 'Negative case of the rules', enabled: false, rules, ...over });

describe('handover auto-generation, refused bodies (3620)', () => {
  it('refuses a bad rule: short code, unknown trigger, no stream, four streams, unknown stream, empty or unknown kinds, extra key', async () => {
    const bad = [
      rule({ template_code: 'P' }), rule({ template_code: 'X'.repeat(42) }), rule({ on: 'daily' }), rule({ streams: [] }),
      rule({ streams: ['CW', 'TE', 'TI', 'CW'] }), rule({ streams: ['ZZ'] }), rule({ kinds: [] }), rule({ kinds: ['sale'] }), rule({ extra: true }),
    ];
    for (const r of bad) expect((await put(body([r]))).status, JSON.stringify(r)).toBe(422);
  });
  it('refuses 21 rules, a reason of two characters, a non-boolean enabled and an extra key', async () => {
    expect((await put(body(Array.from({ length: 21 }, () => rule())))).status).toBe(422);
    expect((await put(body([], { reason: 'ab' }))).status).toBe(422);
    expect((await put(body([], { enabled: 'on' }))).status).toBe(422);
    expect((await put(body([], { extra: 1 }))).status).toBe(422);
  });
  it('a refused body changes nothing', async () => {
    const before = (await admin.api.call('get', '/settings/handover-autogen')).body as { version: number };
    expect((await put(body([rule({ on: 'daily' })]))).status).toBe(422);
    const after = (await admin.api.call('get', '/settings/handover-autogen')).body as { version: number };
    expect(after.version).toBe(before.version);
  });
});
