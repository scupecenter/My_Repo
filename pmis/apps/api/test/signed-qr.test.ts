import { describe, expect, it } from 'vitest';
import { configureQrSigningSecret, issueQrToken, normalizeQrTrustSettings, verifyQrTokenOffline } from '../src/trust/signed-qr';

configureQrSigningSecret('batch-e-test-secret-0123456789abcdef');

describe('signed QR labels (trust item 19)', () => {
  it('issues a minimal signed payload and verifies integrity offline, without claiming revocation freshness', () => {
    const { token, payload } = issueQrToken({ family: 'warehouse_item', ref: 'item-1', code: 'WH-1' });
    expect(Object.keys(payload).sort()).toEqual(['code', 'exp', 'fam', 'iat', 'jti', 'kid', 'ref', 'v']);
    const v = verifyQrTokenOffline(token);
    expect(v.integrity).toBe('valid');
    expect(v.revocation_fresh).toBe(false);
    expect(v.status).toBe('unknown_offline');
  });
  it('tampering with the code fails integrity', () => {
    const { token } = issueQrToken({ family: 'register_record', ref: 'r1', code: 'A-1' });
    const [p, body, sig] = token.split('.');
    const forged = JSON.parse(Buffer.from(body!, 'base64url').toString('utf8')) as Record<string, unknown>;
    forged.code = 'A-2';
    const bad = `${p}.${Buffer.from(JSON.stringify(forged)).toString('base64url')}.${sig}`;
    expect(verifyQrTokenOffline(bad).integrity).toBe('invalid');
  });
  it('expired and revoked-key labels refuse; settings stay per family', () => {
    const old = issueQrToken({ family: 'library_form', ref: 'f1', code: 'F-1', ttlDays: 1, now: new Date('2026-01-01T00:00:00Z') });
    expect(verifyQrTokenOffline(old.token, { now: new Date('2026-01-03T00:00:00Z') }).integrity).toBe('expired');
    expect(verifyQrTokenOffline(old.token, { revokedKids: [old.payload.kid] }).integrity).toBe('revoked_key');
    const cfg = normalizeQrTrustSettings({ families: { site_sign: { require_signed_scan: true, ttl_days: 30 } } });
    expect(cfg.families.site_sign).toMatchObject({ require_signed_scan: true, ttl_days: 30 });
    expect(cfg.families.warehouse_item!.require_signed_scan).toBe(false);
  });
});
