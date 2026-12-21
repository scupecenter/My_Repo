import { describe, expect, it } from 'vitest';
import { passwordStrength } from './passwordStrength';
import { ruleKey } from './passwordRules';

describe('live password strength (SEC27)', () => {
  it('scores weak and strong passwords', () => {
    expect(passwordStrength('').score).toBe(0);
    expect(passwordStrength('aaaaaaaaaaaaaa').score).toBe(0);
    expect(passwordStrength('Password123456').score).toBe(0);
    expect(passwordStrength('Violet-Lantern-Harbour-77').score).toBeGreaterThanOrEqual(3);
    expect(passwordStrength('xx-Salem-Violet-99', ['Salem']).score).toBeLessThanOrEqual(1);
  });
  it('maps the new server codes to message keys', () => {
    expect(ruleKey('breached_password')).toBe('breached_password');
    expect(ruleKey('breached_check_unavailable')).toBe('breached_check_unavailable');
    expect(ruleKey('reused_password')).toBe('reused_password');
    expect(ruleKey('contains_username')).toBe('contains_username');
    expect(ruleKey('contains_name')).toBe('contains_name');
    expect(ruleKey('weak_strength')).toBe('weak_strength');
    expect(ruleKey('common_password')).toBe('common_password');
    expect(ruleKey('same_as_current')).toBe('same_as_current');
  });
});
