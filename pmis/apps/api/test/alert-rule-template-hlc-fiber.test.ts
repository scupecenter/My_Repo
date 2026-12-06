import type { NestExpressApplication } from '@nestjs/platform-express';
import { Client as PgClient } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { type Actor, plainAdmin } from './wf-helpers';

/**
 * D52 (HLC fiber): the ready-made rule "hlc-fiber-conflict" of the alert rules screen. It is a template over the existing result_failed kind, so it needs no new
 * table and no role grant: the admin reviews it, names it and saves it through the same create call, and the rule is then configurable in Settings like any other.
 */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
});
beforeEach(async () => {
  await db.query('SELECT pg_advisory_lock(770202)');
});
afterEach(async () => {
  await db.query('SELECT pg_advisory_unlock(770202)');
});
afterAll(async () => {
  await db.end();
  await app.close();
});

const PATH = '/settings/alert-rules';

describe('alert rule template: HLC fiber scope conflict (D52)', () => {
  it('is offered with the two conflicting statuses, and saves as a rule through the normal create call', async () => {
    const list = await admin.api.call('get', PATH);
    expect(list.status).toBe(200);
    const t = (list.body.catalogue.templates as { id: string; kind: string; params: Record<string, unknown>; title_en: string; title_ar: string; body_en: string; body_ar: string; link: string; audience: object }[]).find((x) => x.id === 'hlc-fiber-conflict');
    expect(t).toBeDefined();
    expect(t!.kind).toBe('result_failed');
    expect(t!.params).toEqual({ register_key: 'hlc', field_code: 'fiber_status', fail_values: ['No Fiber', 'Through MW Link'] });
    expect(t!.title_ar.length).toBeGreaterThan(0);
    expect(t!.body_ar.length).toBeGreaterThan(0);

    const created = await admin.api.call('post', PATH, {
      code: 'hlc-fiber-conflict-test', kind: t!.kind, params: t!.params, audience: t!.audience,
      title_en: t!.title_en, title_ar: t!.title_ar, body_en: t!.body_en, body_ar: t!.body_ar, link: t!.link, enabled: false, reason: 'D52 template check',
    });
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({ kind: 'result_failed', version: 1 });
  });
});
