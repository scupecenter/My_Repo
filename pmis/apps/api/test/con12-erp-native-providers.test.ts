import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ERP_OBJECT_KEYS, OAuthTokenCache, dynamicsCreatePayload, dynamicsItemsUrl, dynamicsOAuth,
  erpObjectMap, netsuiteAuthHeader, netsuiteRecordUrl, odooAuthenticateCall, odooCreateCall,
  odooSearchReadCall, parseDynamicsRows, parseNetSuiteRows, parseOdooResult,
} from '../src/common/erp-native-providers';

describe('CON-12 native ERP providers', () => {
  it('shared OAuth client-credentials: cache + exactly one renewal', async () => {
    let calls = 0;
    const cache = new OAuthTokenCache(async () => ({ access_token: `tok${++calls}`, expires_in: 3600 }));
    const cfg = dynamicsOAuth('tenant1', 'client1', 'secret1', 'https://org.crm.dynamics.com/');
    expect(cfg.scope).toBe('https://org.crm.dynamics.com/.default');
    expect(cfg.tokenUrl).toContain('/tenant1/oauth2/v2.0/token');
    expect(await cache.get(cfg)).toBe('tok1');
    expect(await cache.get(cfg)).toBe('tok1');
    expect(await cache.get(cfg, true)).toBe('tok2');
    await expect(cache.get(cfg, true)).rejects.toThrow('already used once');
  });

  it('dynamicsAdapter: OData read + push payloads, never the generic contract', () => {
    const map = erpObjectMap('dynamics', 'vendor', {});
    const url = dynamicsItemsUrl('https://org.crm.dynamics.com', map.entity, 50, 'USMF');
    expect(url).toContain('/data/VendorsV2?');
    expect(decodeURIComponent(url)).toContain("dataAreaId eq 'USMF'");
    expect(dynamicsCreatePayload(map, 'V-1', 'Acme', 'USMF'))
      .toEqual({ VendorAccountNumber: 'V-1', VendorName: 'Acme', dataAreaId: 'USMF' });
    expect(parseDynamicsRows({ value: [{ VendorAccountNumber: 'V-1' }] })).toHaveLength(1);
  });

  it('odooAdapter: JSON-RPC authenticate, search_read, create', () => {
    const auth = odooAuthenticateCall('prod', 'admin', 'api-key') as { params: { args: unknown[] } };
    expect(auth.params.args).toEqual(['prod', 'admin', 'api-key', {}]);
    const map = erpObjectMap('odoo', 'purchase_order', {});
    const read = JSON.stringify(odooSearchReadCall('prod', 7, 'api-key', map, 50));
    expect(read).toContain('execute_kw');
    expect(read).toContain('purchase.order');
    expect(read).toContain('search_read');
    expect(JSON.stringify(odooCreateCall('prod', 7, 'api-key', map, 'PO1', 'Acme'))).toContain('create');
    expect(parseOdooResult({ result: [1, 2] })).toEqual([1, 2]);
    expect(() => parseOdooResult({ error: { message: 'Access Denied' } })).toThrow('Access Denied');
  });

  it('netsuiteAdapter: SuiteTalk REST + token-based auth signature', () => {
    const url = netsuiteRecordUrl('', '1234567_SB1', 'vendor', 50);
    expect(url).toBe('https://1234567-sb1.suitetalk.api.netsuite.com/services/rest/record/v1/vendor?limit=50');
    const header = netsuiteAuthHeader({
      accountId: '1234567_SB1', consumerKey: 'ck', consumerSecret: 'cs',
      tokenId: 'ti', tokenSecret: 'ts',
    }, 'GET', url, 'nonce1', 1700000000);
    expect(header).toContain('OAuth realm="1234567_SB1"');
    expect(header).toContain('oauth_signature_method="HMAC-SHA256"');
    expect(header).toContain('oauth_signature=');
    expect(header).not.toContain('cs');
    expect(parseNetSuiteRows({ items: [{ id: '1' }] })).toHaveLength(1);
  });

  it('all eight objects have a map per provider, overridable from Settings', () => {
    for (const provider of ['dynamics', 'odoo', 'netsuite'] as const) {
      for (const key of ERP_OBJECT_KEYS) {
        expect(erpObjectMap(provider, key, {}).entity).toBeTruthy();
      }
    }
    expect(erpObjectMap('odoo', 'vendor', { erp_object_vendor: 'res.partner:ref:name' }).entity)
      .toBe('res.partner');
  });

  it('migration+mirror identical with RLS object-map doors', () => {
    const root = join(__dirname, '..', '..', '..');
    const mig = readFileSync(join(root, 'apps/api/prisma/migrations/202612311814_con12_erp_native_providers/migration.sql'), 'utf8');
    const mirror = readFileSync(join(root, 'db/sql/202612311814_con12_erp_native_providers.sql'), 'utf8');
    expect(mirror).toBe(mig);
    expect(mig).toContain('erp_object_maps');
    expect(mig).toContain('FORCE ROW LEVEL SECURITY');
  });
});

// ---- execution proof as sham_app (real doors, rolled back) ----
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll } from 'vitest';
import { beginAs, startApp, superDb } from './helpers';
import { type Actor, plainAdmin } from './wf-helpers';
let execApp: NestExpressApplication; let execDb: PgClient; let execAdmin: Actor;
beforeAll(async () => { execApp = await startApp(); execDb = await superDb(); execAdmin = await plainAdmin(execApp, execDb); });
afterAll(async () => { await execDb.end(); await execApp.close(); });
async function asApp<T>(run: () => Promise<T>): Promise<T> {
  await execDb.query('SET LOCAL ROLE sham_app');
  try { return await run(); } finally { await execDb.query('RESET ROLE'); }
}
async function expectRefused(run: () => Promise<unknown>, re: RegExp) {
  await execDb.query('SAVEPOINT exec_refused');
  await expect(asApp(run)).rejects.toThrow(re);
  await execDb.query('ROLLBACK TO SAVEPOINT exec_refused');
}
describe('CON-12 execution proof as sham_app', () => {
  it('erp object map save/read, direct empty, anon refused as sham_app', async () => {
    await execDb.query('BEGIN');
    try {
      await beginAs(execDb, execAdmin.user.id, {});
      const saved = await asApp(async () => (await execDb.query(
        `SELECT public.erp_object_map_save('exec-erp', 'exec_object', 'ExecEntity', 'code', 'name', 'con12 exec test') AS j`)).rows[0].j);
      expect(JSON.stringify(saved)).toContain('exec_object');
      const maps = await asApp(async () => (await execDb.query(
        `SELECT public.erp_object_maps_json('exec-erp') AS j`)).rows[0].j);
      expect(JSON.stringify(maps)).toContain('ExecEntity');
      const direct = await asApp(async () => (await execDb.query(
        `SELECT count(*)::int AS n FROM public.erp_object_maps WHERE provider = 'exec-erp'`)).rows[0].n);
      expect(direct).toBe(0);
      await expectRefused(() => execDb.query(
        `SELECT public.erp_object_map_save('exec-erp', 'bad', 'bad;drop', 'code', 'name', 'con12 bad')`), /identifier|validation/i);
      await beginAs(execDb, null, {});
      await expectRefused(() => execDb.query(
        `SELECT public.erp_object_map_save('exec-erp', 'x', 'X', 'code', 'name', 'con12 anon')`), /admin|actor|privilege/i);
    } finally { await execDb.query('ROLLBACK'); }
  });

});
