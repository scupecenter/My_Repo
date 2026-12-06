import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { Actor, plainAdmin } from './wf-helpers';

/** Negative cases of the health bands and expiry radar impact preview (4101). Stacked on setting-impact-bands-radar.test.ts. */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
});
afterAll(async () => {
  await db.end();
  await app.close();
});

const bands = (body: unknown) => admin.api.call('post', '/settings/impact-preview', { key: 'dashboard.health_bands', body });
const radar = (body: unknown) => admin.api.call('post', '/settings/impact-preview', { key: 'expiry.radar', body });

describe('health bands impact preview, refused bodies (4101)', () => {
  it('refuses numbers out of range, not whole, or missing', async () => {
    for (const body of [{ green: 0, amber: 0 }, { green: 101, amber: 50 }, { green: 80, amber: -1 }, { green: 100, amber: 100 }, { green: 80.5, amber: 50 }, { green: '80', amber: 50 }, { green: 80 }, {}]) {
      expect((await bands(body)).status, JSON.stringify(body)).toBe(422);
    }
  });
  it('refuses an extra key, and equal or reversed bands', async () => {
    expect((await bands({ green: 80, amber: 50, extra: 1 })).status).toBe(422);
    expect((await bands({ green: 50, amber: 80 })).status).toBe(422);
    expect((await bands({ green: 60, amber: 60 })).status).toBe(422);
  });
  it('accepts the edge values 1 and 0, and 100 and 99', async () => {
    expect((await bands({ green: 1, amber: 0 })).status).toBe(200);
    expect((await bands({ green: 100, amber: 99 })).status).toBe(200);
  });
});

describe('expiry radar impact preview, refused bodies (4101)', () => {
  it('refuses registers that are not a list of objects, more than 40 of them, and a non-boolean enabled', async () => {
    expect((await radar({ enabled: true, registers: 'all' })).status).toBe(422);
    expect((await radar({ enabled: true, registers: ['gecol'] })).status).toBe(422);
    expect((await radar({ enabled: true, registers: Array.from({ length: 41 }, () => ({})) })).status).toBe(422);
    expect((await radar({ enabled: 1, registers: [] })).status).toBe(422);
    expect((await radar(null)).status).toBe(422);
  });
});
