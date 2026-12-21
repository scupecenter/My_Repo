import { describe, expect, it } from 'vitest';
import { OPS_LIMIT_DEFAULTS, recoveryLimits } from '../src/common/ops-limits';
import { isRecoveryCode, normaliseRecoveryIdentifier, progressiveDelaySeconds, recoveryCodeHash } from '../src/auth/recovery.rules';

/** SEC27-04 (migration 12310): the pure rules of account recovery and lockout. No database. */
describe('account recovery rules (SEC27-04)', () => {
  it('defaults keep today\'s behaviour and every channel is a screen setting', () => {
    expect(recoveryLimits()).toEqual({
      emailEnabled: true, smsEnabled: true, adminEnabled: true,
      linkMinutes: 30, codeMinutes: 10,
      requestPerIp: 10, requestPerIdentifier: 3, requestWindowMinutes: 60, confirmPerIp: 20,
      codeAttempts: 5, delayBaseSeconds: 2, delayMaxSeconds: 60,
      requireExtraFactor: false, notifyAdmin: true,
      permanentFailures: 0, lockNotifyAdmin: true,
    });
    for (const k of ['recovery.email_enabled', 'recovery.sms_enabled', 'recovery.admin_enabled', 'recovery.link_minutes',
      'recovery.code_minutes', 'recovery.request_ip_limit', 'recovery.request_identifier_limit', 'recovery.request_window_minutes',
      'recovery.confirm_ip_limit', 'recovery.code_attempts', 'recovery.delay_base_seconds', 'recovery.delay_max_seconds',
      'recovery.require_extra_factor', 'recovery.notify_admin', 'lockout.permanent_failures', 'lockout.notify_admin'] as const) {
      expect(OPS_LIMIT_DEFAULTS[k], k).toBeTypeOf('number');
    }
  });

  it('normalises the identifier the same way for request and confirm', () => {
    expect(normaliseRecoveryIdentifier('  Amira@Example.TEST ')).toBe('amira@example.test');
    expect(normaliseRecoveryIdentifier('+218 91-123 (4567)')).toBe('+218911234567');
    expect(normaliseRecoveryIdentifier(' 4821 ')).toBe('4821');
  });

  it('accepts only a 6-digit code', () => {
    expect(isRecoveryCode('012345')).toBe(true);
    for (const bad of ['12345', '1234567', '12a456', '', ' 123456']) expect(isRecoveryCode(bad), bad).toBe(false);
  });

  it('stores only a keyed hash bound to the identifier, never the code', () => {
    const h = recoveryCodeHash(Buffer.from('test-key'), 'amira@example.test', '012345');
    expect(h).toMatch(/^[0-9a-f]{64}$/);
    expect(h).not.toContain('012345');
    expect(recoveryCodeHash(Buffer.from('test-key'), 'other@example.test', '012345')).not.toBe(h);
    expect(recoveryCodeHash(Buffer.from('other-key'), 'amira@example.test', '012345')).not.toBe(h);
    expect(recoveryCodeHash(Buffer.from('test-key'), 'amira@example.test', '012346')).not.toBe(h);
  });

  it('delay grows progressively and is capped', () => {
    expect(progressiveDelaySeconds(0, 2, 60)).toBe(0);
    expect(progressiveDelaySeconds(1, 2, 60)).toBe(2);
    expect(progressiveDelaySeconds(2, 2, 60)).toBe(4);
    expect(progressiveDelaySeconds(3, 2, 60)).toBe(8);
    expect(progressiveDelaySeconds(20, 2, 60)).toBe(60);
    expect(progressiveDelaySeconds(3, 30, 10)).toBe(10);
  });
});
