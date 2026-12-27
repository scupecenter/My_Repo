import { describe, expect, it } from 'vitest';
import { trustMobileSummary } from './trust-keys';
describe('trust mobile summary', () => {
  it('counts keys without secret material', () => {
    const r = trustMobileSummary({ keys: [
      { purpose: 'report_seal', kid: 'a', status: 'active', provider: 'pkcs11' },
      { purpose: 'qr_label', kid: 'b', status: 'verify_only', provider: 'aws_kms' }],
      key_provider: { imposed: true }, rotation_alerts: [{}] });
    expect(r).toMatchObject({ imposed: true, total: 2, active: 1, expiring_soon: 1 });
    expect(JSON.stringify(r)).not.toContain('secret');
  });
});
