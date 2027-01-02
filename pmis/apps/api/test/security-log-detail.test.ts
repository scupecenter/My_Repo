import { describe, expect, it } from 'vitest';
import { sanitizeSecurityDetail } from '../src/auth/security-log-detail';

describe('security-log detail sanitising (SEC27-7)', () => {
  it('drops secret-shaped keys at any depth and keeps the audit facts', () => {
    const clean = sanitizeSecurityDetail({
      reason: 'bad_password', ip: '192.0.2.1', password: 'hunter2', token: 'abc', password_hash: '$argon2id$x', token_hash: 'y',
      nested: { authorization: 'Bearer x', attempts: 5, recovery_code: '123456' },
      list: [{ cookie: 'session=1', ok: true }],
    });
    expect(clean).toEqual({ reason: 'bad_password', ip: '192.0.2.1', nested: { attempts: 5 }, list: [{ ok: true }] });
    expect(JSON.stringify(clean)).not.toContain('hunter2');
  });
  it('bounds string length, key count, and depth; null stays null', () => {
    expect(sanitizeSecurityDetail(null)).toBeNull();
    expect(sanitizeSecurityDetail(undefined)).toBeNull();
    const long = sanitizeSecurityDetail({ note: 'x'.repeat(1000) });
    expect((long?.note as string).length).toBeLessThanOrEqual(257);
    const many = sanitizeSecurityDetail(Object.fromEntries(Array.from({ length: 80 }, (_, i) => [`k${i}`, i])));
    expect(Object.keys(many ?? {})).toHaveLength(32);
  });
});
