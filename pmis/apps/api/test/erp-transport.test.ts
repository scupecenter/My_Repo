import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  isAddressAllowed, isLanAddress, parseAllowlistEntry, resolveWebhookUrl,
} from '../src/integrations/pinned-https';
import {
  erpLanAllowlist, erpTransportFromConfig, parseErpSecretEnvelope,
} from '../src/common/erp-providers';

const root = join(__dirname, '..', '..', '..');
const mig = readFileSync(join(__dirname, '..', 'prisma', 'migrations',
  '202701021535_erp_mirror_snapshot_uncapped', 'migration.sql'), 'utf8');
const mirror = readFileSync(join(root, 'db', 'sql', '202701021535_erp_mirror_snapshot_uncapped.sql'), 'utf8');
const svc = readFileSync(join(__dirname, '..', 'src', 'erp-sync', 'erp-sync.service.ts'), 'utf8');
const native = readFileSync(join(__dirname, '..', 'src', 'integrations', 'erp-native-client.ts'), 'utf8');
const ext = readFileSync(join(__dirname, '..', 'src', 'integrations', 'external-integrations.service.ts'), 'utf8');

describe('ERP LAN allowlist + mTLS through pinned transport, uncapped mirror (#3336)', () => {
  it('LAN addresses are private-only; loopback/link-local/metadata never open', () => {
    expect(isLanAddress('192.168.1.10')).toBe(true);
    expect(isLanAddress('10.0.0.5')).toBe(true);
    expect(isLanAddress('172.16.0.5')).toBe(true);
    expect(isLanAddress('172.32.0.5')).toBe(false);
    expect(isLanAddress('127.0.0.1')).toBe(false);
    expect(isLanAddress('169.254.169.254')).toBe(false);
    expect(isLanAddress('fd00::1')).toBe(true);
    expect(isLanAddress('::ffff:192.168.1.10')).toBe(true);
    const open = { allowPrivateHosts: ['127.0.0.1', '169.254.169.254', 'localhost'] };
    expect(isAddressAllowed('127.0.0.1', '127.0.0.1', open)).toBe(false);
    expect(isAddressAllowed('169.254.169.254', '169.254.169.254', open)).toBe(false);
    expect(isAddressAllowed('erp.example', '8.8.8.8')).toBe(true);
    expect(isAddressAllowed('erp.example', '192.168.1.10')).toBe(false);
  });

  it('allowlist: exact host, exact IP and CIDR open only the named LAN', () => {
    expect(isAddressAllowed('sap.local', '192.168.1.10', { allowPrivateHosts: ['sap.local'] })).toBe(true);
    expect(isAddressAllowed('other.local', '192.168.1.10', { allowPrivateHosts: ['sap.local'] })).toBe(false);
    expect(isAddressAllowed('sap.example', '192.168.1.10', { allowPrivateHosts: ['192.168.1.10'] })).toBe(true);
    expect(isAddressAllowed('sap.example', '192.168.1.11', { allowPrivateHosts: ['192.168.1.10'] })).toBe(false);
    expect(isAddressAllowed('sap.example', '10.20.30.40', { allowPrivateHosts: ['10.20.0.0/16'] })).toBe(true);
    expect(isAddressAllowed('sap.example', '10.21.30.40', { allowPrivateHosts: ['10.20.0.0/16'] })).toBe(false);
    expect(isAddressAllowed('sap.example', 'fd00::5', { allowPrivateHosts: ['fd00::/64'] })).toBe(true);
    expect(parseAllowlistEntry('0.0.0.0/0')).toBeNull();
    expect(parseAllowlistEntry('https://sap.local')).toBeNull();
    expect(parseAllowlistEntry('sap.local')).toEqual({ host: 'sap.local' });
  });

  it('resolve: LAN literal refused without allowlist, pinned with it', async () => {
    expect(await resolveWebhookUrl('https://192.168.1.10:44300/sap')).toEqual({ error: 'address not allowed' });
    const ok = await resolveWebhookUrl('https://192.168.1.10:44300/sap',
      { allowPrivateHosts: ['192.168.1.0/24'] });
    expect('target' in ok && ok.target.addresses).toEqual([{ address: '192.168.1.10', family: 4 }]);
    expect(await resolveWebhookUrl('https://127.0.0.1/sap', { allowPrivateHosts: ['127.0.0.1'] }))
      .toEqual({ error: 'address not allowed' });
    expect(await resolveWebhookUrl('https://sap.local/sap')).toEqual({ error: 'address not allowed' });
  });

  it('secret envelope: legacy plain stays the credential; mTLS only when enabled+sealed', () => {
    expect(parseErpSecretEnvelope('plain-token')).toEqual(
      { secret: 'plain-token', mtlsCert: null, mtlsKey: null, mtlsCa: null });
    const raw = JSON.stringify({ secret: 'tok', mtls_cert: 'CERT', mtls_key: 'KEY', mtls_ca: 'CA' });
    expect(parseErpSecretEnvelope(raw).secret).toBe('tok');
    expect(erpTransportFromConfig({}, raw).mtls).toBeNull();
    expect(erpTransportFromConfig({ mtls_enabled: true }, raw).mtls)
      .toEqual({ cert: 'CERT', key: 'KEY', ca: 'CA' });
    expect(erpTransportFromConfig({ mtls_enabled: true }, 'plain-token').mtlsConfigured).toBe(false);
    expect(erpLanAllowlist({ lan_allowlist: 'sap.local, 10.0.0.0/8\nsap.local' }))
      .toEqual(['sap.local', '10.0.0.0/8']);
    // OAuth client-credential JSON is not mistaken for the mTLS envelope.
    expect(parseErpSecretEnvelope('{"client_secret":"x"}').secret).toBe('{"client_secret":"x"}');
  });

  it('mirror snapshot uncapped: 999505 drops the limit signatures, callers pass no cap', () => {
    expect(mig).toBe(mirror);
    expect(mig).toContain('erp_mirror_apply(p_items jsonb, p_policy text)');
    expect(mig).toContain('erp_entity_mirror_apply(p_entity text, p_records jsonb, p_policy text)');
    expect(mig).toContain('DROP FUNCTION IF EXISTS public.erp_mirror_apply(jsonb, text, int)');
    expect(mig).not.toMatch(/LIMIT greatest/);
    expect(svc).not.toContain('maxItemsPerRun');
    expect(native).not.toContain('maxItems');
    expect(native).toContain('pages >= 10000');
  });

  it('one fetch path: no bare fetch in ERP files or the integrations service', () => {
    for (const src of [svc, native, ext]) {
      expect(src).not.toMatch(/(^|[^A-Za-z_.])fetch\(/m);
    }
    expect(ext).toContain('lan_allowlist');
    expect(ext).toContain('mtls_enabled');
    expect(svc).toContain('cfg.transport');
    expect(native).toContain('transport?.mtls');
  });
});
