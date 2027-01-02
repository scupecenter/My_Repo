import { describe, expect, it } from 'vitest';
import {
  configureReportSealSecret, normalizeReportSealSettings, sealPolicyFor, sealReport, verifySealedReport,
} from '../src/exports/report-seal';

configureReportSealSecret('batch-e-test-secret-0123456789abcdef');

describe('issued report seal (trust item 15)', () => {
  it('seals snapshot, numbers and issue time; one tampered number fails', () => {
    const snapshot = { totals: { done: 41, late: 3 }, rows: [{ pct: 93.5 }] };
    const s = sealReport({ reportKey: 'weekly-pack', snapshot, issuedAt: new Date('2026-12-17T10:00:00Z') });
    expect(s.numbers).toEqual({ 'totals.done': 41, 'totals.late': 3, 'rows[0].pct': 93.5 });
    const base = { reportKey: 'weekly-pack', issuedAt: s.issued_at, digest: s.digest, kid: s.kid, signature: s.signature };
    expect(verifySealedReport({ ...base, snapshot })).toBe('valid');
    expect(verifySealedReport({ ...base, snapshot: { totals: { done: 42, late: 3 }, rows: [{ pct: 93.5 }] } })).toBe('tampered');
    expect(verifySealedReport({ ...base, snapshot }, { revokedKids: [s.kid] })).toBe('revoked_key');
  });
  it('policy is per report key over the global default', () => {
    const cfg = normalizeReportSealSettings({ required: false, per_report: { finance: { required: true, public_verify: true } } });
    expect(sealPolicyFor(cfg, 'finance')).toMatchObject({ required: true, public_verify: true });
    expect(sealPolicyFor(cfg, 'weekly-pack')).toMatchObject({ required: false, public_verify: false });
  });
});
