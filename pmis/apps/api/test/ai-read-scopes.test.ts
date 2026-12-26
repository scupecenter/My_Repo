import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MODULE_KEYS } from '../src/permissions/catalogue';
import { beginAs, startApp, superDbFor } from './helpers';
import { G } from './reg-helpers';
import { Actor, actor } from './wf-helpers';

/** AI read scopes (migration 9592): the AI reads a kind of data only with the mode on, the ai view right and the ai_read.<scope> right. Off for every role by default. */
let app: NestExpressApplication;
let db: PgClient;
let none: Actor;
let aiOnly: Actor;
let scoped: Actor;
let wholeModule: Actor;
let prevCfg: unknown;

const setMode = async (mode: string): Promise<void> => {
  await db.query(`UPDATE settings SET value = jsonb_set(value, '{access}', to_jsonb($1::text)) WHERE key = 'ai.config'`, [mode]);
};

const asActor = async <T>(a: Actor, fn: () => Promise<T>): Promise<T> => {
  await db.query('BEGIN');
  try {
    await beginAs(db, a.user.id);
    return await fn();
  } finally {
    await db.query('ROLLBACK');
  }
};

beforeAll(async () => {
  app = await startApp({ databaseUrl: process.env.TEST_DATABASE_URL_AI as string });
  db = await superDbFor('AI');
  await db.query(`SELECT pg_advisory_lock(9734001)`);
  none = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [5], modules: null });
  aiOnly = await actor(app, db, { level: 'view', grants: G('ai', 'view'), regions: [5], modules: null });
  scoped = await actor(app, db, { level: 'view', grants: [...G('ai', 'view'), ...G('ai_read.sites', 'view'), ...G('ai_read.documents', 'view')], regions: [5], modules: null });
  wholeModule = await actor(app, db, { level: 'view', grants: [...G('ai', 'view'), ...G('ai_read', 'view')], regions: [5], modules: null });
  prevCfg = (await db.query(`SELECT value FROM settings WHERE key = 'ai.config'`)).rows[0]?.value;
});
afterAll(async () => {
  if (prevCfg) await db.query(`UPDATE settings SET value = $1::jsonb WHERE key = 'ai.config'`, [JSON.stringify(prevCfg)]).catch(() => undefined);
  await db.query(`SELECT pg_advisory_unlock(9734001)`).catch(() => undefined);
  await db.end();
  await app.close();
});

describe('AI read scopes', () => {
  it('the catalogue lists the ai_read scopes', () => {
    for (const k of ['ai_read', 'ai_read.sites', 'ai_read.tasks', 'ai_read.registers', 'ai_read.documents', 'ai_read.companies', 'ai_read.warehouse', 'ai_read.reports', 'ai_read.dashboards', 'ai_read.om']) expect(MODULE_KEYS.has(k)).toBe(true);
  });

  it('mode off: nobody reads anything', async () => {
    await setMode('off');
    for (const a of [none, aiOnly, scoped, wholeModule]) {
      await asActor(a, async () => {
        expect((await db.query(`SELECT ai_read_scopes() AS s`)).rows[0]!.s).toEqual([]);
        expect((await db.query(`SELECT ai_can_read('sites') AS ok`)).rows[0]!.ok).toBe(false);
      });
    }
  });

  it('mode on: only the granted scopes, and only with the ai view right', async () => {
    await setMode('read');
    await asActor(none, async () => { expect((await db.query(`SELECT ai_read_scopes() AS s`)).rows[0]!.s).toEqual([]); });
    await asActor(aiOnly, async () => { expect((await db.query(`SELECT ai_read_scopes() AS s`)).rows[0]!.s).toEqual([]); });
    await asActor(scoped, async () => {
    expect((await db.query(`SELECT ai_read_scopes() AS s`)).rows[0]!.s).toEqual(['documents', 'sites']);
    expect((await db.query(`SELECT ai_can_read('documents') AS ok`)).rows[0]!.ok).toBe(true);
    expect((await db.query(`SELECT ai_can_read('companies') AS ok`)).rows[0]!.ok).toBe(false);
    expect((await db.query(`SELECT ai_can_read('nonsense') AS ok`)).rows[0]!.ok).toBe(false);
    });
    await asActor(wholeModule, async () => { expect(((await db.query(`SELECT ai_read_scopes() AS s`)).rows[0]!.s as string[]).length).toBe(9); });
  });
});
