import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import * as argon2 from 'argon2';
import { describe, expect, it } from 'vitest';
import { COMMON_PASSWORDS } from '../src/auth/common-passwords';
import { applyPasswordExemptions, breachedPasswordError, DEFAULT_PASSWORD_POLICY, generateTemporaryPassword, passwordExpiryStatus, passwordPolicyErrors, passwordStrength, resolvePasswordPolicy, type PasswordPolicy } from '../src/auth/password.policy';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { hashPassword, verifyPassword } from '../src/auth/password.service';
import { normaliseIdentifier } from '../src/auth/auth.service';

// the argon2 library writes the parameters in the order m, p, t
const PHC = /^\$argon2id\$v=19\$m=65536,(p=1,t=3|t=3,p=1)\$/;
const ctx = { email: 'amira.salem@example.test', employeeId: '4821', phone: '+218911234567' };
const codes = (pw: string) => passwordPolicyErrors(pw, ctx, '/p').map((e) => e.code);

describe('password policy (ADR 0012 section 2)', () => {
  it('accepts a long unrelated passphrase', () => {
    expect(codes('Violet-Lantern-Harbour-77')).toEqual([]);
  });
  it('rejects fewer than 12 and more than 128 characters', () => {
    expect(codes('Short-1-Aa')).toContain('too_short');
    expect(codes('a'.repeat(129) + 'Q7!')).toContain('too_long');
    expect(codes('Qx7-' + 'b'.repeat(124))).not.toContain('too_long');
  });
  it('rejects the email local part, the employee ID and the phone number', () => {
    expect(codes('xx-Amira.Salem-yy-99')).toContain('contains_email');
    expect(codes('xx-4821-yy-Violet-Lantern')).toContain('contains_employee_id');
    expect(codes('call-218911234567-now')).toContain('contains_phone');
    expect(codes('call-+218 91 123 4567-now')).toContain('contains_phone');
  });
  it('rejects common passwords and their simple variants', () => {
    expect(COMMON_PASSWORDS.length).toBeGreaterThanOrEqual(300);
    expect(codes('Password123456')).toContain('common_password');
    expect(codes('P@ssw0rd-1234')).toContain('common_password');
    expect(codes('qwertyuiop123')).toContain('common_password');
    expect(codes('aaaaaaaaaaaaaa')).toContain('common_password');
    expect(codes('123456789012')).toContain('common_password');
  });
  it('does not apply the email rule to a very short local part', () => {
    expect(passwordPolicyErrors('Violet-Lantern-Harbour-77', { email: 'al@example.test' }, '/p')).toEqual([]);
  });
});

describe('temporary passwords', () => {
  it('are 16 characters from the unambiguous alphabet, random, and pass the policy', () => {
    const seen = new Set<string>();
    for (let i = 0; i < 200; i++) {
      const p = generateTemporaryPassword(ctx);
      expect(p).toHaveLength(16);
      expect(p).toMatch(/^[ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789]{16}$/);
      expect(passwordPolicyErrors(p, ctx, '/p')).toEqual([]);
      seen.add(p);
    }
    expect(seen.size).toBe(200);
  });
});

describe('argon2id hashing', () => {
  it('uses argon2id with 64 MiB, 3 passes and 1 lane, and verifies', async () => {
    const h = await hashPassword('Violet-Lantern-Harbour-77');
    expect(h).toMatch(PHC);
    expect(await verifyPassword(h, 'Violet-Lantern-Harbour-77')).toBe(true);
    expect(await verifyPassword(h, 'Violet-Lantern-Harbour-78')).toBe(false);
    expect(await verifyPassword('not a hash', 'x')).toBe(false);
    expect((await argon2.verify(h, 'Violet-Lantern-Harbour-77'))).toBe(true);
  });
});

describe('identifier normalisation', () => {
  it('keeps IDs and emails and turns typed phones into E.164', () => {
    expect(normaliseIdentifier(' 4821 ')).toBe('4821');
    expect(normaliseIdentifier('A@B.test')).toBe('A@B.test');
    expect(normaliseIdentifier('+218 91 123 4567')).toBe('+218911234567');
    expect(normaliseIdentifier('00218911234567')).toBe('+218911234567');
  });
});

describe('cli hash-password', () => {
  const run = (input: string, env: Record<string, string> = {}) =>
    spawnSync(resolve(__dirname, '..', 'node_modules', '.bin', 'tsx'), ['src/cli.ts', 'hash-password'], {
      cwd: resolve(__dirname, '..'),
      input,
      encoding: 'utf8',
      env: { ...process.env, ...env },
    });

  it('prints an argon2id PHC hash for a good password (trailing newline ignored)', async () => {
    const r = run('Violet-Lantern-Harbour-77\n');
    expect(r.status).toBe(0);
    const hash = r.stdout.trim();
    expect(hash).toMatch(PHC);
    expect(await argon2.verify(hash, 'Violet-Lantern-Harbour-77')).toBe(true);
    expect(r.stderr).not.toContain('Violet');
  });
  it('exits 1 with a message for a weak password and prints no hash', () => {
    for (const weak of ['short', 'Password123456\n']) {
      const r = run(weak);
      expect(r.status).toBe(1);
      expect(r.stdout).toBe('');
      expect(r.stderr).toMatch(/not accepted/);
      expect(r.stderr).not.toContain(weak.trim());
    }
  });
});

describe('password policy from the setting (migration 9638)', () => {
  const strict: PasswordPolicy = { ...DEFAULT_PASSWORD_POLICY, min_length: 16, require_uppercase: true, require_lowercase: true, require_digit: true, require_symbol: true, expiry_days: 90 };
  const codesWith = (pw: string, policy: PasswordPolicy) => passwordPolicyErrors(pw, ctx, '/p', policy).map((e) => e.code);

  it('applies the saved minimum length instead of the hardcoded 12', () => {
    expect(codesWith('Short-1-Aa!', strict)).toContain('too_short');
    expect(codesWith('Violet-Lantern-77', strict)).toEqual([]);
  });
  it('requires each complexity class only when the setting asks for it', () => {
    expect(codesWith('violet-lantern-harbour-77', strict)).toEqual(['require_uppercase']);
    expect(codesWith('VIOLET-LANTERN-HARBOUR-77', strict)).toEqual(['require_lowercase']);
    expect(codesWith('Violet-Lantern-Harbour!', strict)).toEqual(['require_digit']);
    expect(codesWith('VioletLanternHarbour77', strict)).toEqual(['require_symbol']);
    expect(codesWith('Violet-Lantern-Harbour-77', strict)).toEqual([]);
    expect(codesWith('violet-lantern-harbour-77', DEFAULT_PASSWORD_POLICY)).toEqual([]);
  });
  it('resolves a partial or out-of-range policy onto the defaults', () => {
    expect(resolvePasswordPolicy({ min_length: 20 })).toMatchObject({ min_length: 20, max_length: 128 });
    expect(resolvePasswordPolicy({ min_length: 200 })).toMatchObject({ min_length: 12 });
    expect(resolvePasswordPolicy({ max_length: 10 })).toMatchObject({ max_length: 128 });
    expect(resolvePasswordPolicy({ min_length: 30, max_length: 20 })).toMatchObject({ min_length: 30, max_length: 31 });
    expect(resolvePasswordPolicy({ expiry_days: 0 })).toMatchObject({ expiry_days: null });
    expect(resolvePasswordPolicy({ expiry_days: 90 })).toMatchObject({ expiry_days: 90 });
    expect(resolvePasswordPolicy(null)).toEqual(DEFAULT_PASSWORD_POLICY);
  });
  it('counts expiry from the day the password was set', () => {
    const now = new Date('2026-12-11T12:00:00Z');
    expect(passwordExpiryStatus('2026-09-01T12:00:00Z', strict, now).expired).toBe(true);
    expect(passwordExpiryStatus('2026-09-01T12:00:00Z', strict, now).days_left).toBe(0);
    const fresh = passwordExpiryStatus('2026-12-01T12:00:00Z', strict, now);
    expect(fresh.expired).toBe(false);
    expect(fresh.days_left).toBe(80);
    expect(passwordExpiryStatus('2026-01-01T12:00:00Z', DEFAULT_PASSWORD_POLICY, now)).toEqual({ expired: false, expires_at: null, days_left: null });
    expect(passwordExpiryStatus(null, strict, now)).toEqual({ expired: false, expires_at: null, days_left: null });
  });
  it('generates temporary passwords that pass the saved policy', () => {
    for (let i = 0; i < 50; i++) {
      const p = generateTemporaryPassword(ctx, strict);
      expect(p).toHaveLength(16);
      expect(p).toMatch(/[!#$%&*+?@]/);
      expect(passwordPolicyErrors(p, ctx, '/p', strict)).toEqual([]);
    }
    const long = generateTemporaryPassword(ctx, { ...DEFAULT_PASSWORD_POLICY, min_length: 20 });
    expect(long).toHaveLength(20);
    expect(passwordPolicyErrors(long, ctx, '/p', { ...DEFAULT_PASSWORD_POLICY, min_length: 20 })).toEqual([]);
  });
});

describe('SEC27 full policy (migration 9638)', () => {

  it('defaults: history 5, common/breached/personal blocking and forced change on', () => {
    expect(DEFAULT_PASSWORD_POLICY).toMatchObject({
      history_count: 5, block_common: true, breached_mode: 'fail_open', block_personal: true,
      force_change_first_login: true, force_change_admin_reset: true, min_strength_score: 0,
    });
    expect(resolvePasswordPolicy({ history_count: 99 })).toMatchObject({ history_count: 5 });
    expect(resolvePasswordPolicy({ history_count: 0, block_common: false })).toMatchObject({ history_count: 0, block_common: false });
    expect(resolvePasswordPolicy({ breached_mode: 'fail_closed' })).toMatchObject({ breached_mode: 'fail_closed' });
    expect(resolvePasswordPolicy({ breached_endpoint: 'http://insecure.test/' })).toMatchObject({ breached_endpoint: DEFAULT_PASSWORD_POLICY.breached_endpoint });
  });

  it('blocks sequential and keyboard runs and leet spellings, honouring the toggles (SEC27-2)', () => {
    const codesFor = (pw: string, policy = DEFAULT_PASSWORD_POLICY) => passwordPolicyErrors(pw, ctx, '/p', policy).map((e) => e.code);
    expect(DEFAULT_PASSWORD_POLICY.block_sequential).toBe(true);
    expect(codesFor('Violet-abcdef-99')).toContain('sequential_password');
    expect(codesFor('Violet-987654-99')).toContain('sequential_password');
    expect(codesFor('Violet-qwerty-99')).toContain('sequential_password');
    expect(codesFor('Violet-abcdef-99', { ...DEFAULT_PASSWORD_POLICY, block_sequential: false })).not.toContain('sequential_password');
    expect(codesFor('P@ssw0rd123456')).toContain('common_password');
    expect(codesFor('P@ssw0rd123456', { ...DEFAULT_PASSWORD_POLICY, block_common: false })).not.toContain('common_password');
  });

  it('blocks username and display-name words, and honours the personal toggle', () => {
    const c = { email: 'amira.salem@example.test', username: 'asalem', displayName: 'Amira Salem', employeeId: '4821', phone: '+218911234567' };
    const withCtx = (pw: string, policy = DEFAULT_PASSWORD_POLICY) => passwordPolicyErrors(pw, c, '/p', policy).map((e) => e.code);
    expect(withCtx('xx-asalem-Violet-99')).toContain('contains_username');
    expect(withCtx('xx-Salem-Violet-99!')).toContain('contains_name');
    expect(withCtx('xx-Salem-Violet-99!', { ...DEFAULT_PASSWORD_POLICY, block_personal: false })).not.toContain('contains_name');
    expect(withCtx('Password123456', { ...DEFAULT_PASSWORD_POLICY, block_common: false })).not.toContain('common_password');
  });

  it('scores live strength and enforces the floor only when set', () => {
    expect(passwordStrength('aaaaaaaaaaaaaa').score).toBe(0);
    expect(passwordStrength('Violet-Lantern-Harbour-77').score).toBeGreaterThanOrEqual(3);
    expect(passwordStrength('short').score).toBe(0);
    const floor = { ...DEFAULT_PASSWORD_POLICY, min_strength_score: 3 };
    expect(passwordPolicyErrors('violetlantern77', ctx, '/p', floor).map((e) => e.code)).toContain('weak_strength');
    expect(passwordPolicyErrors('Violet-Lantern-Harbour-77', ctx, '/p', floor)).toEqual([]);
  });

  it('exemptions waive their scopes and never the length', () => {
    const errors = [
      { path: '/p', code: 'too_short', message: 'x' },
      { path: '/p', code: 'require_digit', message: 'x' },
      { path: '/p', code: 'breached_password', message: 'x' },
      { path: '/p', code: 'reused_password', message: 'x' },
    ];
    const applied = applyPasswordExemptions(errors, ['complexity', 'common_breached', 'history']);
    expect(applied.errors.map((e) => e.code)).toEqual(['too_short']);
    expect(applied.waived).toEqual(['require_digit', 'breached_password', 'reused_password']);
  });

  it('breached check sends only the 5-char prefix and matches the suffix locally', async () => {
    const pw = 'Violet-Lantern-Harbour-77';
    const sha1 = createHash('sha1').update(pw).digest('hex').toUpperCase();
    let seenUrl = '';
    const hit = (async (url: string) => { seenUrl = String(url); return { ok: true, text: async () => `${sha1.slice(5)}:42\n` }; }) as unknown as typeof fetch;
    const err = await breachedPasswordError(pw, '/p', DEFAULT_PASSWORD_POLICY, hit);
    expect(err?.code).toBe('breached_password');
    expect(seenUrl.endsWith(sha1.slice(0, 5))).toBe(true);
    expect(seenUrl).not.toContain(sha1.slice(5));
    const miss = (async () => ({ ok: true, text: async () => 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA:1\n' })) as unknown as typeof fetch;
    expect(await breachedPasswordError(pw, '/p', DEFAULT_PASSWORD_POLICY, miss)).toBeNull();
  });

  it('breached check failure follows the mode: fail_open allows, fail_closed refuses, off never calls', async () => {
    const down = (async () => { throw new Error('down'); }) as unknown as typeof fetch;
    expect(await breachedPasswordError('Violet-Lantern-Harbour-77', '/p', DEFAULT_PASSWORD_POLICY, down)).toBeNull();
    const closed = await breachedPasswordError('Violet-Lantern-Harbour-77', '/p', { ...DEFAULT_PASSWORD_POLICY, breached_mode: 'fail_closed' }, down);
    expect(closed?.code).toBe('breached_check_unavailable');
    let called = false;
    const spy = (async () => { called = true; return { ok: true, text: async () => '' }; }) as unknown as typeof fetch;
    expect(await breachedPasswordError('x', '/p', { ...DEFAULT_PASSWORD_POLICY, breached_mode: 'off' }, spy)).toBeNull();
    expect(called).toBe(false);
  });

  it('migration and db/sql mirror are byte-identical and carry history, exemptions and triggers', () => {
    const mig = readFileSync(resolve(__dirname, '../prisma/migrations/9638_password_policy/migration.sql'), 'utf8');
    const mirror = readFileSync(resolve(__dirname, '../../../db/sql/9638_password_policy.sql'), 'utf8');
    expect(mirror).toBe(mig);
    for (const needle of ['local_password_history', 'password_policy_exemptions', 'local_credentials_password_history',
      'local_credentials_force_change', 'password_history_hashes', 'admin_grant_password_policy_exemption',
      'password_policy_exemption_grant', 'password_policy_update']) {
      expect(mig).toContain(needle);
    }
  });
});
