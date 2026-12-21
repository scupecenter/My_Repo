import { describe, expect, it } from 'vitest';
import { applyLimits, resetLimits } from '../src/ops/ops-limits';
import { cookiePolicy, deviceFingerprint, ipBindingKey, sessionPolicy } from '../src/auth/session-policy';

describe('SEC27 session cookie policy', () => {
  it('defaults to a host-only __Host- cookie that cannot be weakened by settings', () => {
    resetLimits();
    expect(cookiePolicy({ deploymentSecure: true, rememberMe: false, absoluteHours: 8, idleHours: 1 })).toMatchObject({
      name: '__Host-sham_session', httpOnly: true, secure: true, sameSite: 'strict', path: '/', domain: undefined,
      partitioned: false, priority: 'medium', maxAgeMs: 8 * 3600_000,
    });
    applyLimits({ 'session.cookie_http_only': 0, 'session.cookie_secure_required': 0, 'session.cookie_domain_mode': 1 }, [
      'session.cookie_http_only', 'session.cookie_secure_required', 'session.cookie_domain_mode',
    ]);
    expect(cookiePolicy({ deploymentSecure: true, rememberMe: false, absoluteHours: 8, idleHours: 1 })).toMatchObject({
      httpOnly: true, secure: true, domain: undefined,
    });
    resetLimits();
  });

  it('applies SameSite, path, priority, partitioned and browser-session settings only in safe combinations', () => {
    applyLimits({
      'session.cookie_same_site': 2,
      'session.cookie_host_prefix': 0,
      'session.cookie_path_mode': 1,
      'session.cookie_partitioned': 1,
      'session.cookie_priority': 2,
      'session.cookie_max_age_mode': 3,
    }, [
      'session.cookie_same_site', 'session.cookie_host_prefix', 'session.cookie_path_mode',
      'session.cookie_partitioned', 'session.cookie_priority', 'session.cookie_max_age_mode',
    ]);
    expect(cookiePolicy({ deploymentSecure: true, rememberMe: false, absoluteHours: 8, idleHours: 1 })).toMatchObject({
      name: 'sham_session', secure: true, sameSite: 'none', path: '/api', partitioned: true, priority: 'high', maxAgeMs: undefined,
    });
    applyLimits({ 'session.cookie_same_site': 1, 'session.cookie_partitioned': 1, 'session.cookie_host_prefix': 0, 'session.cookie_path_mode': 1 }, ['session.cookie_same_site', 'session.cookie_partitioned', 'session.cookie_host_prefix', 'session.cookie_path_mode']);
    expect(cookiePolicy({ deploymentSecure: false, rememberMe: false, absoluteHours: 8, idleHours: 1 })).toMatchObject({
      name: 'sham_session', secure: true, sameSite: 'lax', path: '/api', partitioned: false,
    });
    resetLimits();
  });

  it('remember-me has independent idle and absolute deadlines and a persistent cookie by default', () => {
    resetLimits();
    expect(sessionPolicy()).toMatchObject({
      rememberEnabled: true, rememberDefault: false, rememberIdleHours: 24, rememberAbsoluteHours: 168,
      maxPerUser: 0, maxPerDevice: 0, bindingMode: 'monitor', privilegeRevokeMode: 'others',
    });
    expect(cookiePolicy({ deploymentSecure: true, rememberMe: true, absoluteHours: 168, idleHours: 24 }).maxAgeMs).toBe(168 * 3600_000);
  });

  it('fingerprints are stable hashes and IP binding supports exact and subnet modes', () => {
    const a = deviceFingerprint({ 'user-agent': 'Browser A', 'sec-ch-ua-platform': '"Linux"', 'accept-language': 'ar,en' }, 2);
    const b = deviceFingerprint({ 'user-agent': 'Browser A', 'sec-ch-ua-platform': '"Linux"', 'accept-language': 'ar,en' }, 2);
    const c = deviceFingerprint({ 'user-agent': 'Browser B', 'sec-ch-ua-platform': '"Linux"', 'accept-language': 'ar,en' }, 2);
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(a).toBe(b);
    expect(a).not.toBe(c);
    expect(deviceFingerprint({ 'user-agent': 'Browser A' }, 0)).toBeNull();
    expect(ipBindingKey('203.0.113.44', 1)).toBe('203.0.113.44');
    expect(ipBindingKey('203.0.113.44', 2)).toBe('203.0.113.0/24');
    expect(ipBindingKey('2001:db8:abcd:1234::1', 2)).toBe('2001:db8:abcd:1234::/64');
    expect(ipBindingKey('not-an-ip', 1)).toBeNull();
  });
});
