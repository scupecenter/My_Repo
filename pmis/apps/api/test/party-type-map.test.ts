import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loggedIn, makeAdmin, startApp, superDb } from './helpers';
import { actor } from './wf-helpers';

/** LS-5 / 0.15.1092 (migration 1092): the Company Type to party type conversion is a Settings-managed list. */
let app: NestExpressApplication;
let db: PgClient;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
afterAll(async () => {
  await db.end();
});

describe('party type map (LS-5)', () => {
  it('a caller without admin.settings view is refused', async () => {
    const a = await actor(app, db, { grants: [['sites', 'view']] });
    expect((await a.api.call('get', '/settings/party-type-map')).status).toBe(403);
    expect((await a.api.call('put', '/settings/party-type-map', { reason: 'check the refusal', map: [] })).status).toBe(403);
  });

  it('reads the seeded map with the engine types and the Company Type list values, then saves with audit and If-Match', async () => {
    const api = await loggedIn(app, await makeAdmin(db));
    const r = await api.call('get', '/settings/party-type-map');
    expect(r.status).toBe(200);
    expect(r.headers['etag']).toBeTruthy();
    expect((r.body.party_types as string[]).sort()).toEqual(['cw_contractor', 'grid_power', 'optical_fiber', 'landlord', 'other', 'supplier', 'te_vendor']);
    const map = r.body.map as { source: string; party_type: string }[];
    expect(map.find((m) => m.source === 'grid_power')?.party_type).toBe('grid_power');
    // every active Company Type of the Settings list has a row
    const cts = r.body.company_types as string[];
    for (const ct of cts) {
      const norm = ct.toLowerCase().replace(/[^a-z0-9]+/g, '');
      expect(map.some((m) => m.source === norm)).toBe(true);
    }
    const tag = `zzls5${Date.now()}`;
    const put = await api.call('put', '/settings/party-type-map', { reason: 'LS-5 test: map a new company type', map: [...map, { source: tag, party_type: 'supplier' }] }, { 'if-match': r.headers['etag'] as string });
    expect(put.status).toBe(200);
    expect((put.body.map as { source: string; party_type: string }[]).find((m) => m.source === tag)?.party_type).toBe('supplier');
    const audit = await db.query(`SELECT action FROM audit_log WHERE action = 'party_type_map_update' ORDER BY id DESC LIMIT 1`);
    expect(audit.rows[0]?.action).toBe('party_type_map_update');
    // stale If-Match is refused
    const stale = await api.call('put', '/settings/party-type-map', { reason: 'LS-5 test: stale version', map: [{ source: tag, party_type: 'landlord' }] }, { 'if-match': r.headers['etag'] as string });
    expect(stale.status).toBe(412);
    await db.query(`DELETE FROM external_party_type_map WHERE source = $1`, [tag]);
  });

  it('refuses an unknown party type and a duplicate source', async () => {
    const api = await loggedIn(app, await makeAdmin(db));
    const r = await api.call('get', '/settings/party-type-map');
    const bad = await api.call('put', '/settings/party-type-map', { reason: 'LS-5 test: unknown type', map: [{ source: 'zzbad', party_type: 'not_a_type' }] }, { 'if-match': r.headers['etag'] as string });
    expect(bad.status).toBe(422);
    const dup = await api.call('put', '/settings/party-type-map', { reason: 'LS-5 test: duplicate', map: [{ source: 'Grid power', party_type: 'grid_power' }, { source: 'GRID_POWER', party_type: 'other' }] }, { 'if-match': r.headers['etag'] as string });
    expect(dup.status).toBe(422);
  });
});
