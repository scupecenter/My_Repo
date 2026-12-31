import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  CONNECTOR_KINDS, canEnable, hasPlainSecret, missingFields, runProtocolTest,
} from '../src/integrations/framework/extended-connectors';

const root = join(__dirname, '..', '..', '..');
const sql = readFileSync(join(root, 'db/sql/202612312325_con13_missing_connectors.sql'), 'utf8');
const mirror = readFileSync(
  join(root, 'apps/api/prisma/migrations/202612312325_con13_missing_connectors/migration.sql'),
  'utf8');

const fullConfig: Record<string, Record<string, unknown>> = {
  gis_server: { base_url: 'https://gis.example', layer: 'sites' },
  cmdb_tmf: { base_url: 'https://oss.example', resource_path: '/service' },
  netconf_gnmi: { host: '10.0.0.1', port: 830, username: 'reader' },
  tr069_cpe: { acs_url: 'https://acs.example' },
  tower_power: { host: '10.0.0.2', protocol: 'modbus', registers: '40001' },
  hr_system: { base_url: 'https://hr.example', employees_path: '/employees' },
  attendance_devices: { source: 'api' },
  tsa_signing: { tsa_url: 'https://tsa.example', policy: '1.2.3', ca_ref: 'ca-1' },
  national_id: { issuer: 'https://id.example', client_id: 'alm', attribute_map: 'sub' },
  alert_intake: { source: 'alertmanager', secret_ref: 'vault:alert' },
  label_printer: { host: '10.0.0.3', port: 9100, destination: 'private:store' },
  crm_billing: { base_url: 'https://crm.example', object_map: 'site' },
};

describe('CON-13 missing connectors', () => {
  it('accept: each kind has a protocol test with its own target', async () => {
    expect(CONNECTOR_KINDS).toHaveLength(12);
    for (const def of CONNECTOR_KINDS) {
      const seen: string[] = [];
      const probe = await runProtocolTest(def.kind, fullConfig[def.kind],
        async (target) => { seen.push(target); return { ok: true, detail: 'ok' }; });
      expect(probe.ok).toBe(true);
      expect(probe.protocol).toBe(def.protocol);
      expect(seen[0]).toContain(def.probePath);
      expect(sql).toContain(`'${def.kind}'`);
    }
  });

  it('same form and gate: missing fields or plain secret fail; enable after test', async () => {
    expect(missingFields('gis_server', { base_url: 'x' })).toEqual(['layer']);
    expect(hasPlainSecret({ api_key: 'plain' })).toBe(true);
    const bad = await runProtocolTest('tsa_signing',
      { tsa_url: 'https://tsa.example' }, async () => ({ ok: true, detail: 'ok' }));
    expect(bad.ok).toBe(false);
    expect(canEnable('tested', true)).toBe(true);
    expect(canEnable('draft', null)).toBe(false);
    expect(sql).toContain('ext_connector_test');
    expect(sql).toContain('last_test_ok');
  });

  it('migration+mirror identical; settings OFF; RLS definer', () => {
    expect(mirror).toBe(sql);
    for (const needle of [
      'ext_connector_catalogue', 'ext_connector_configs',
      'ext_connector_records', 'connectors.extended', '"enabled":false',
      'FORCE ROW LEVEL SECURITY', 'SECURITY DEFINER',
    ]) expect(sql).toContain(needle);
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
describe('CON-13 execution proof as sham_app', () => {
  it('ext connector save/dashboard, secret-in-config refused, anon refused as sham_app', async () => {
    await execDb.query('BEGIN');
    try {
      await execDb.query(`UPDATE settings SET value = value || '{"enabled":true}'::jsonb WHERE key = 'connectors.extended'`);
      await beginAs(execDb, execAdmin.user.id, {});
      const saved = await asApp(async () => (await execDb.query(
        `SELECT public.ext_connector_save($1::jsonb, 'con13 exec test') AS j`,
        [JSON.stringify({ kind: 'gis_server', code: 'exec-gis', name: 'Exec GIS', config: { base_url: 'https://gis.example.com', layer: 'sites' }, state: 'draft' })])).rows[0].j);
      expect(saved.code).toBe('exec-gis');
      const dash = await asApp(async () => (await execDb.query(
        `SELECT public.ext_connector_dashboard_json() AS j`)).rows[0].j);
      expect(JSON.stringify(dash)).toContain('exec-gis');
      const direct = await asApp(async () => (await execDb.query(
        `SELECT count(*)::int AS n FROM public.ext_connector_configs WHERE code = 'exec-gis'`)).rows[0].n);
      expect(direct).toBe(0);
      await expectRefused(() => execDb.query(
        `SELECT public.ext_connector_save($1::jsonb, 'con13 secret')`,
        [JSON.stringify({ kind: 'gis_server', code: 'exec-bad', config: { password: 'x' } })]), /validation/i);
      await beginAs(execDb, null, {});
      await expectRefused(() => execDb.query(
        `SELECT public.ext_connector_save($1::jsonb, 'con13 anon')`,
        [JSON.stringify({ kind: 'gis_server', code: 'exec-anon', config: {} })]), /admin|actor|privilege/i);
    } finally { await execDb.query('ROLLBACK'); }
  });

});
