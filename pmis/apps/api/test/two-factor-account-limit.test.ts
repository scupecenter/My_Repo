import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { applyLimits, loginLimits, resetLimits } from '../src/common/ops-limits';

/** Audit L-1: the per-account two-factor attempt limit has its own setting (login.identifier_attempts), not the per-IP number. */
describe('two-factor per-account limit', () => {
  afterEach(() => resetLimits());

  it('every 2fa:user limiter call uses the per-account number and none uses the per-IP one', () => {
    const src = readFileSync(join(__dirname, '../src/auth/auth.service.ts'), 'utf8');
    const calls = src.split('\n').filter((l) => l.includes('`2fa:user:'));
    expect(calls.length).toBeGreaterThanOrEqual(3);
    for (const l of calls) {
      expect(l).toContain('loginLimits().perIdentifier');
      expect(l).not.toContain('perIp');
    }
  });

  it('the two numbers move independently and the default per-account number is the smaller one', () => {
    expect(loginLimits().perIdentifier).toBeLessThan(loginLimits().perIp);
    applyLimits({ 'login.ip_attempts': 50, 'login.identifier_attempts': 3 }, ['login.ip_attempts', 'login.identifier_attempts']);
    expect(loginLimits().perIp).toBe(50);
    expect(loginLimits().perIdentifier).toBe(3);
  });
});
