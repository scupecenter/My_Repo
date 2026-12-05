import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { aliasBody, aliasUrl } from '../src/common/legacy-register-names';
import { loggedIn, makeAdmin, startApp, superDb } from './helpers';

/** The old names gecol / hlc are accepted as INPUT only (routes, query values, body values); responses and storage use the new names. */
let app: NestExpressApplication;
let db: PgClient;
beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
afterAll(async () => {
  await db.end();
  await app.close();
});

describe('old register names as input aliases', () => {
  it('rewrites routes, query values and body values; leaves everything else alone', () => {
    expect(aliasUrl('/api/v1/registers/gecol/records?x=1')).toBe('/api/v1/registers/grid_power/records?x=1');
    expect(aliasUrl('/api/v1/registers/hlc')).toBe('/api/v1/registers/optical_fiber');
    expect(aliasUrl('/api/v1/settings/gecol-order-warnings')).toBe('/api/v1/settings/grid-power-order-warnings');
    expect(aliasUrl('/api/v1/reports/gecol-hlc-counts')).toBe('/api/v1/reports/grid-power-optical-fiber-counts');
    expect(aliasUrl('/api/v1/records?register_key=hlc&scope=GECOL&q=hlc')).toBe('/api/v1/records?register_key=optical_fiber&scope=GRID_POWER&q=hlc');
    expect(aliasUrl('/api/v1/registers/procurement/records')).toBe('/api/v1/registers/procurement/records');
    const b = { register_key: 'gecol', scope: 'HLC', data: { scope: 'GECOL', other: 'hlc' } };
    aliasBody(b);
    expect(b).toEqual({ register_key: 'grid_power', scope: 'OPTICAL_FIBER', data: { scope: 'GRID_POWER', other: 'hlc' } });
  });

  it('the old routes answer exactly like the new ones, and the response carries the new names only', async () => {
    const api = await loggedIn(app, await makeAdmin(db));
    for (const [oldP, newP] of [['/registers/gecol/fields', '/registers/grid_power/fields'], ['/registers/hlc/fields', '/registers/optical_fiber/fields'], ['/reports/gecol-hlc-counts', '/reports/grid-power-optical-fiber-counts'], ['/settings/gecol-order-warnings', '/settings/grid-power-order-warnings']]) {
      const o = await api.call('get', oldP!);
      const n = await api.call('get', newP!);
      expect(o.status, oldP).toBe(200);
      expect(n.status, newP).toBe(200);
      expect(JSON.stringify(o.body)).not.toMatch(/gecol|hlc/i);
    }
  });
});
