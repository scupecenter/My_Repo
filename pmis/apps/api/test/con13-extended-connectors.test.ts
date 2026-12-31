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
