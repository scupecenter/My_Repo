// MSW handlers for local sign-in (ADR 0012): login, change password, step-up by password, create user, admin reset. Synthetic only.
import { http, HttpResponse } from 'msw';
import { API_BASE } from '@/api/client';
import { accountKeyOf, ACCOUNTS, attempts, cred, db, save, sessionBody, STAFF, stepUpValid, tfLabel, viewer, type Cred } from './db';
import { ENROL_CODE_MS, matchStep, newEnrolCode, newRecoveryCodes, newSecret, normaliseEnrolCode, otpauth } from './totp';
import { guard, problem, stepUp } from './handlers';
import { userOf } from './handlers.admin';
import { uid } from './ids';
import { NEW_DEVICE_MOCK_CODE, newDeviceState } from './newDevice';
import { passkeyState } from './passkeys';
import { sblock } from './signinBlock';

const B = API_BASE;
const LOCK_AFTER = 5, LOCK_MS = 15 * 60_000, RATE_PER_MIN = 10;
const GENERIC = () => problem(401, 'invalid_credentials', 'The identifier or the password is not correct');
const compact = (s: string) => s.replace(/[\s-]/g, '');
const COMMON = new Set(['password1234', 'password12345', 'passw0rd1234', 'qwertyuiop12', 'qwerty123456', '123456789012', '1234567890123', 'changeme1234', 'welcome12345', 'letmein12345', 'administrator']);

/** Account key for an employee ID, email or phone. Demo accounts, created local users and registry staff alike. */
function findAccount(identifier: string): string | null {
  const id = identifier.trim(), low = id.toLowerCase(), ph = compact(id);
  if (!id) return null;
  for (const u of db().admin.users) {
    const s = u.local ?? STAFF.find((x) => x.employee_id === u.employee_id);
    if (!s) continue;
    if ((u.employee_id && u.employee_id === id) || s.email.toLowerCase() === low || (!!s.phone && compact(s.phone) === ph)) return accountKeyOf(u);
  }
  // Demo accounts that are not in the admin list (the first sign-in account has no employee ID yet).
  return Object.keys(ACCOUNTS).find((k) => ACCOUNTS[k].email === low) ?? null;
}

/** Policy of ADR 0012. Returns rule codes; the real API names the same rules in `errors[]`. */
export function passwordRules(pw: string, current: string | null, who: { email?: string; employee_id?: string | null; phone?: string | null }) {
  const out: string[] = [], low = pw.toLowerCase();
  if (pw.length < 12) out.push('too_short');
  if (pw.length > 128) out.push('too_long');
  if (current !== null && pw === current) out.push('same_as_current');
  const local = (who.email ?? '').split('@')[0].toLowerCase();
  if (local.length >= 3 && low.includes(local)) out.push('contains_email');
  if (who.employee_id && low.includes(who.employee_id)) out.push('contains_employee_id');
  const digits = compact(who.phone ?? '').replace('+', '');
  if (digits.length >= 6 && compact(pw).includes(digits)) out.push('contains_phone');
  if (COMMON.has(low)) out.push('common_password');
  return out;
}
const weak = (path: string, rules: string[]) => problem(422, 'weak_password', 'The password does not meet the policy', { errors: rules.map((code) => ({ path, code })) });

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
function generatePassword(n = 16) {
  const b = new Uint32Array(n);
  crypto.getRandomValues(b);
  return Array.from(b, (x) => ALPHABET[x % ALPHABET.length]).join('');
}

function recordFailure(key: string) {
  const c = cred(key);
  if (!c) return;
  c.failures += 1;
  if (c.failures >= LOCK_AFTER) { c.locked_until = Date.now() + LOCK_MS; c.failures = 0; }
}
const PENDING_MS = 5 * 60_000;
type CodeBody = { code?: string; recovery_code?: string };
type CodeResult = 'ok' | 'bad' | 'replay' | 'locked';

/** The real server counts wrong codes apart from passwords and locks the account after 5, ending the pending sign-in. */
async function checkCode(c: Cred, b: CodeBody, secret: string | null): Promise<CodeResult> {
  const tf = c.tf!;
  if (c.locked_until && c.locked_until > Date.now()) return 'locked';
  const fail = (): CodeResult => {
    tf.failures += 1;
    if (tf.failures >= LOCK_AFTER) { tf.failures = 0; c.locked_until = Date.now() + LOCK_MS; db().pending = null; }
    return 'bad';
  };
  if (b.recovery_code !== undefined) {
    const norm = b.recovery_code.toUpperCase().replace(/[\s-]/g, '');
    const i = tf.codes.findIndex((x) => x.replace('-', '') === norm);
    if (i < 0) return fail();
    tf.codes.splice(i, 1); tf.failures = 0;
    return 'ok';
  }
  const step = secret ? await matchStep(secret, (b.code ?? '').replace(/\s/g, '')) : null;
  if (step === null) return fail();
  if (tf.lastStep !== null && step <= tf.lastStep) { fail(); return 'replay'; }
  tf.lastStep = step; tf.failures = 0;
  return 'ok';
}
const codeProblem = (r: Exclude<CodeResult, 'ok'>) => r === 'locked'
  ? problem(429, 'account_locked', 'Too many wrong codes. The account is locked for a while.', {})
  : problem(401, 'invalid_code', 'The code is not correct', { detail: r === 'replay' ? 'This code was already used. Wait for the next code and try again.' : 'The code is not correct.' });
/** The real server matches the enrolment code in the database; a miss counts toward the same lock as a wrong code. */
function checkEnrolCode(c: Cred, typed: string): 'ok' | 'bad' | 'expired' | 'locked' {
  const tf = c.tf!;
  if (c.locked_until && c.locked_until > Date.now()) return 'locked';
  const miss = () => {
    tf.failures += 1;
    if (tf.failures >= LOCK_AFTER) { tf.failures = 0; c.locked_until = Date.now() + LOCK_MS; db().pending = null; }
  };
  if (!tf.enrolCode || normaliseEnrolCode(typed) !== normaliseEnrolCode(tf.enrolCode)) { miss(); return 'bad'; }
  if ((tf.enrolExpires ?? 0) <= Date.now()) { miss(); return 'expired'; }
  return 'ok';
}
const enrolProblem = (r: 'bad' | 'expired' | 'locked') => r === 'locked'
  ? problem(429, 'account_locked', 'Too many wrong codes. The account is locked for a while.', {})
  : r === 'expired'
    ? problem(401, 'enrol_code_expired', 'This enrolment code has expired. Ask your administrator for a new one.')
    : problem(401, 'invalid_enrol_code', 'The enrolment code is not correct. Check it with your administrator, who can issue a new one.');
const freshTf = (): NonNullable<Cred['tf']> => ({ on: true, secret: null, pending: null, codes: [], lastStep: null, failures: 0, enrolCode: newEnrolCode(), enrolExpires: Date.now() + ENROL_CODE_MS, enforced: true });
const codeBody = (tf: NonNullable<Cred['tf']>) => ({ enrol_code: tf.enrolCode!, enrol_code_expires_at: new Date(tf.enrolExpires!).toISOString() });
const pendingOf = (kind: 'two_factor' | 'enrol') => {
  const p = db().pending;
  return p && p.kind === kind && p.until > Date.now() && cred(p.account)?.tf?.on ? p : null;
};
const startSession = (key: string) => {
  const u = db().admin.users.find((x) => accountKeyOf(x) === key);
  const employee_id = u ? u.employee_id || null : ACCOUNTS[key]?.employee_id ?? null;
  db().session = { account: key, linked: employee_id !== null, stepupAt: null, method: 'local' };
  db().pending = null;
};

const isAdmin = () => viewer()?.key === 'pm';
const needAdmin = () => guard() ?? (isAdmin() ? null : problem(403, 'action_forbidden', 'Administrators only'));
const whoOf = (key: string) => {
  const u = db().admin.users.find((x) => accountKeyOf(x) === key);
  const s = u?.local ?? STAFF.find((x) => x.employee_id === u?.employee_id) ?? ACCOUNTS[key];
  return { email: s?.email, employee_id: u?.employee_id ?? ACCOUNTS[key]?.employee_id, phone: u?.local ? u.local.phone : STAFF.find((x) => x.employee_id === u?.employee_id)?.phone };
};

const TF_NOT_ON = () => problem(409, 'invalid_transition', 'Two-factor is not on for this user: there is nothing to reset');
const userByParam = (id: string | readonly string[] | undefined) => db().admin.users.find((x) => (x.local ? x.local.id : uid(x.employee_id)) === id);

export { checkCode, codeProblem, recordFailure, GENERIC, whoOf, userByParam, needAdmin };

export const authHandlers = [
  http.post(`${B}/auth/local/login`, async ({ request }) => {
    const now = Date.now();
    while (attempts.length && now - attempts[0] > 60_000) attempts.shift();
    if (attempts.length >= RATE_PER_MIN) return problem(429, 'rate_limited', 'Too many attempts', {});
    attempts.push(now);
    const b = (await request.json().catch(() => ({}))) as { identifier?: string; password?: string };
    if (typeof b.identifier !== 'string' || typeof b.password !== 'string' || !b.identifier || !b.password) return problem(400, 'validation_failed', 'Identifier and password are required');
    // Unknown identifier, wrong password, locked, local sign-in off, suspended or disabled: the same 401.
    const key = findAccount(b.identifier), c = key ? cred(key) : null;
    if (!key || !c || !c.enabled || (c.locked_until && c.locked_until > now)) return GENERIC();
    const u = db().admin.users.find((x) => accountKeyOf(x) === key);
    if (u && (u.status === 'suspended' || u.status === 'disabled')) return GENERIC();
    if (c.password !== b.password) { recordFailure(key); save(); return GENERIC(); }
    c.failures = 0; c.locked_until = null;
    // 0.15.1631: the sign-in block (N-108, block part) refuses non-admins after a right password; a System Admin always signs in.
    if (sblock.enabled && key !== 'pm') return problem(403, 'sign_in_paused', 'Sign-ins are paused for maintenance. A System Admin can still sign in.');
    // Two-factor on: the password alone gives no session; a pending sign-in waits for the code (or the enrolment).
    if (c.tf?.on) {
      const next = c.tf.secret ? 'two_factor' as const : 'enrol' as const, until = now + PENDING_MS;
      db().pending = { account: key, kind: next, until };
      save();
      return HttpResponse.json({ authenticated: false, next, expires_at: new Date(until).toISOString() });
    }
    // 0.15.192: new-device email code (off by default; never for System Admins unless included, never for two-factor accounts).
    if (newDeviceState.enabled && !c.tf?.on && (key !== 'pm' || newDeviceState.include_admins) && !newDeviceState.known.has(key)) {
      if (newDeviceState.bypass.delete(key)) { startSession(key); save(); return HttpResponse.json(sessionBody()); }
      const until = now + PENDING_MS;
      db().pending = { account: key, kind: 'device_code', until };
      save();
      return HttpResponse.json({ authenticated: false, next: 'device_code', expires_at: new Date(until).toISOString() });
    }
    startSession(key);
    save();
    return HttpResponse.json(sessionBody());
  }),

  http.post(`${B}/auth/local/2fa/device-code`, async ({ request }) => {
    const p = db().pending;
    if (!p || p.kind !== 'device_code' || p.until <= Date.now()) return problem(401, 'unauthenticated', 'This sign-in has expired. Enter your password again.');
    const b = (await request.json().catch(() => ({}))) as { code?: string };
    if (typeof b.code !== 'string' || !/^[0-9]{6}$/.test(b.code)) return problem(422, 'validation_failed', 'Send the 6-digit code', { errors: [{ path: '/code', code: 'invalid' }] });
    if (b.code !== NEW_DEVICE_MOCK_CODE) return problem(422, 'invalid_code', 'This code is not right.', { errors: [{ path: '/code', code: 'invalid' }] });
    newDeviceState.known.add(p.account);
    startSession(p.account);
    save();
    return HttpResponse.json(sessionBody());
  }),

  http.post(`${B}/auth/local/2fa`, async ({ request }) => {
    const p = pendingOf('two_factor');
    if (!p) return problem(401, 'unauthenticated', 'This sign-in has expired. Enter your password again.');
    const b = (await request.json().catch(() => ({}))) as CodeBody;
    if ((b.code === undefined) === (b.recovery_code === undefined)) return problem(422, 'validation_failed', 'Send code or recovery_code', { errors: [{ path: '/code', code: 'required' }] });
    const c = cred(p.account)!;
    const r = await checkCode(c, b, c.tf!.secret);
    if (r !== 'ok') { save(); return codeProblem(r); }
    startSession(p.account);
    save();
    return HttpResponse.json(sessionBody());
  }),

  // 0.15.194: a passkey instead of the code, only inside a pending two_factor sign-in and only while an admin has passkeys on.
  http.post(`${B}/auth/local/2fa/passkey/options`, () => {
    const p = pendingOf('two_factor');
    if (!p) return problem(401, 'unauthenticated', 'This sign-in has expired. Enter your password again.');
    const list = passkeyState.items[p.account] ?? [];
    if (!passkeyState.enabled || !passkeyState.ready || !list.length) return HttpResponse.json({ available: false, options: null });
    return HttpResponse.json({ available: true, options: { challenge: 'AAAA', rpId: 'localhost', userVerification: 'required', allowCredentials: list.map((x) => ({ id: x.credential_id, type: 'public-key' })) } });
  }),
  http.post(`${B}/auth/local/2fa/passkey`, async ({ request }) => {
    const p = pendingOf('two_factor');
    if (!p) return problem(401, 'unauthenticated', 'This sign-in has expired. Enter your password again.');
    const b = (await request.json().catch(() => ({}))) as { response?: { id?: string } };
    const row = (passkeyState.items[p.account] ?? []).find((x) => x.credential_id === b.response?.id);
    if (!passkeyState.enabled || !row) return problem(401, 'invalid_code', 'The passkey was not accepted.');
    row.last_used_at = new Date().toISOString();
    startSession(p.account);
    save();
    return HttpResponse.json(sessionBody());
  }),

  http.post(`${B}/auth/local/2fa/enrol/start`, async ({ request }) => {
    const p = pendingOf('enrol');
    if (!p) return problem(401, 'unauthenticated', 'This sign-in has expired. Enter your password again.');
    const c = cred(p.account)!;
    const b = (await request.json().catch(() => ({}))) as { enrol_code?: unknown };
    if (typeof b.enrol_code !== 'string' || !b.enrol_code.trim()) return problem(422, 'validation_failed', 'Enter the enrolment code from your administrator.', { errors: [{ path: '/enrol_code', code: 'required' }] });
    // No secret and no QR code without a right code.
    const ok = checkEnrolCode(c, b.enrol_code);
    if (ok !== 'ok') { save(); return enrolProblem(ok); }
    c.tf!.pending = newSecret();
    const email = whoOf(p.account).email ?? p.account;
    save();
    return HttpResponse.json({ secret: c.tf!.pending, otpauth_uri: otpauth(c.tf!.pending, email), issuer: 'GSDN Workspace', account: email, algorithm: 'SHA1', digits: 6, period: 30 });
  }),

  http.post(`${B}/auth/local/2fa/enrol/confirm`, async ({ request }) => {
    const p = pendingOf('enrol');
    if (!p) return problem(401, 'unauthenticated', 'This sign-in has expired. Enter your password again.');
    const c = cred(p.account)!;
    const b = (await request.json().catch(() => ({}))) as { code?: string; enrol_code?: unknown };
    if (typeof b.enrol_code !== 'string' || !b.enrol_code.trim()) return problem(422, 'validation_failed', 'Enter the enrolment code from your administrator.', { errors: [{ path: '/enrol_code', code: 'required' }] });
    const r = c.tf!.pending ? await checkCode(c, { code: b.code ?? '' }, c.tf!.pending) : 'bad';
    if (r !== 'ok') { save(); return codeProblem(r); }
    const ok = checkEnrolCode(c, b.enrol_code);
    if (ok !== 'ok') { save(); return enrolProblem(ok); }
    c.tf!.enrolCode = null; c.tf!.enrolExpires = null; // single use
    c.tf!.secret = c.tf!.pending; c.tf!.pending = null;
    c.tf!.codes = newRecoveryCodes();
    const codes = [...c.tf!.codes];
    startSession(p.account);
    save();
    return HttpResponse.json({ session: sessionBody(), recovery_codes: codes });
  }),

  http.post(`${B}/auth/local/2fa/recovery-codes`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const c = cred(db().session!.account);
    if (!c?.tf?.on || !c.tf.secret) return problem(409, 'invalid_transition', 'Two-factor is not on for your account');
    const b = (await request.json().catch(() => ({}))) as { code?: string };
    const r = await checkCode(c, { code: b.code ?? '' }, c.tf.secret);
    if (r !== 'ok') { save(); return codeProblem(r); }
    c.tf.codes = newRecoveryCodes();
    save();
    return HttpResponse.json({ recovery_codes: [...c.tf.codes], recovery_codes_remaining: c.tf.codes.length });
  }),

  http.post(`${B}/auth/local/password`, async ({ request }) => {
    const s = db().session;
    if (!s) return problem(401, 'unauthenticated', 'Sign in required');
    const c = cred(s.account);
    if (!c) return problem(401, 'unauthenticated', 'This session has no password');
    const b = (await request.json().catch(() => ({}))) as { current_password?: string; new_password?: string };
    if (b.current_password !== c.password) { recordFailure(s.account); save(); return GENERIC(); }
    const rules = passwordRules(b.new_password ?? '', c.password, whoOf(s.account));
    if (rules.length) return weak('/new_password', rules);
    c.password = b.new_password!; c.must_change = false; c.failures = 0;
    save();
    return HttpResponse.json(sessionBody());
  }),

  http.post(`${B}/auth/local/step-up`, async ({ request }) => {
    const s = db().session;
    if (!s) return problem(401, 'unauthenticated', 'Sign in required');
    const c = cred(s.account);
    const b = (await request.json().catch(() => ({}))) as { password?: string } & CodeBody;
    const needCode = tfLabel(c) === 'on';
    if (needCode && (b.code === undefined) === (b.recovery_code === undefined)) return problem(422, 'validation_failed', 'A code is required', { errors: [{ path: '/code', code: 'required' }] });
    if (!c || (c.locked_until && c.locked_until > Date.now()) || c.password !== b.password) { recordFailure(s.account); save(); return GENERIC(); }
    c.failures = 0;
    if (needCode) {
      const r = await checkCode(c, b, c.tf!.secret);
      if (r !== 'ok') { save(); return codeProblem(r); }
    }
    s.stepupAt = Date.now(); save();
    return HttpResponse.json(sessionBody());
  }),

  http.post(`${B}/users`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = (await request.json().catch(() => ({}))) as { display_name?: string; email?: string; employee_id?: string | null; phone?: string | null; temporary_password?: string; reason?: string };
    const errors: { path: string; code: string }[] = [];
    const name = (b.display_name ?? '').trim(), email = (b.email ?? '').trim(), emp = b.employee_id ?? null, phone = b.phone ? compact(b.phone) : null;
    if (!name) errors.push({ path: '/display_name', code: 'required' });
    if (!/^[^@\s]+@[^@\s.]+(?:\.[^@\s.]+)+$/.test(email)) errors.push({ path: '/email', code: 'invalid' });
    if (emp !== null && !/^[0-9]{4}$/.test(emp)) errors.push({ path: '/employee_id', code: 'invalid' });
    if (phone !== null && !/^\+[1-9][0-9]{7,14}$/.test(phone)) errors.push({ path: '/phone', code: 'invalid' });
    if ((b.reason ?? '').trim().length < 3) errors.push({ path: '/reason', code: 'required' });
    if (errors.length) return problem(422, 'validation_failed', 'Validation failed', { errors });
    const dup: { path: string; code: string }[] = [];
    for (const u of db().admin.users) {
      const s = u.local ?? STAFF.find((x) => x.employee_id === u.employee_id);
      if (s?.email.toLowerCase() === email.toLowerCase()) dup.push({ path: '/email', code: 'duplicate' });
      if (emp && u.employee_id === emp) dup.push({ path: '/employee_id', code: 'duplicate' });
      if (phone && s?.phone && compact(s.phone) === phone) dup.push({ path: '/phone', code: 'duplicate' });
    }
    if (dup.length) return problem(409, 'duplicate', 'Email, employee ID or phone is already used', { errors: dup.filter((d, i) => dup.findIndex((x) => x.path === d.path) === i) });
    const typed = b.temporary_password;
    const id = crypto.randomUUID();
    if (typed !== undefined) {
      const rules = passwordRules(typed, null, { email, employee_id: emp, phone });
      if (rules.length) return weak('/temporary_password', rules);
    }
    const pw = typed ?? generatePassword();
    const u = { employee_id: emp ?? '', status: 'pending_assignment' as const, version: 1, mfa: { exempt: false, until: null, reason: null, by: null }, local: { id, display_name: name, email, phone } };
    db().admin.users.push(u);
    const c = cred(accountKeyOf(u), true)!;
    Object.assign(c, { password: pw, must_change: true, failures: 0, locked_until: null, enabled: true });
    save();
    return HttpResponse.json({ user: userOf(u), temporary_password: pw }, { status: 201 });
  }),

  http.post(`${B}/users/:id/password-reset`, async ({ params, request }) => {
    const g = needAdmin(); if (g) return g;
    if (!stepUpValid()) return stepUp();
    const u = db().admin.users.find((x) => (x.local ? x.local.id : uid(x.employee_id)) === params.id);
    if (!u) return problem(404, 'not_found', 'User not found');
    if (u.employee_id && u.employee_id === viewer()!.employee_id) return problem(403, 'self_beneficiary', 'Use change password for your own account');
    const b = (await request.json().catch(() => ({}))) as { reason?: string; temporary_password?: string };
    if ((b.reason ?? '').trim().length < 3) return problem(422, 'validation_failed', 'A reason is required', { errors: [{ path: '/reason', code: 'required' }] });
    const key = accountKeyOf(u);
    if (b.temporary_password !== undefined) {
      const rules = passwordRules(b.temporary_password, null, whoOf(key));
      if (rules.length) return weak('/temporary_password', rules);
    }
    const pw = b.temporary_password ?? generatePassword();
    const c = cred(key, true)!;
    Object.assign(c, { password: pw, must_change: true, failures: 0, locked_until: null, enabled: true });
    save();
    return HttpResponse.json({ temporary_password: pw });
  }),
  http.post(`${B}/users/:id/account-recovery`, async ({ params, request }) => {
    const g = needAdmin(); if (g) return g;
    if (!stepUpValid()) return stepUp();
    const u = db().admin.users.find((x) => (x.local ? x.local.id : uid(x.employee_id)) === params.id);
    if (!u) return problem(404, 'not_found', 'User not found');
    if (u.employee_id && u.employee_id === viewer()!.employee_id) return problem(403, 'self_beneficiary', 'Another admin must issue your recovery code');
    const b = (await request.json().catch((err) => { console.warn('handlers.auth.ts: operation failed, using fallback', err instanceof Error ? err.name : 'error'); return {}; })) as { reason?: string };
    if ((b.reason ?? '').trim().length < 3) return problem(422, 'validation_failed', 'A reason is required', { errors: [{ path: '/reason', code: 'required' }] });
    const key = accountKeyOf(u);
    const code = String(100000 + (Date.now() % 900000));
    resetCodes.set(key, { code, until: Date.now() + 10 * 60_000, attempts: 0 });
    lastReset.code = code;
    const who = whoOf(key);
    return HttpResponse.json({ recovery_code: code, identifier: who.email ?? '', expires_at: new Date(Date.now() + 10 * 60_000).toISOString() });
  }),

  http.post(`${B}/users/:id/unlock`, async ({ params, request }) => {
    const g = needAdmin(); if (g) return g;
    if (!stepUpValid()) return stepUp();
    const u = db().admin.users.find((x) => (x.local ? x.local.id : uid(x.employee_id)) === params.id);
    if (!u) return problem(404, 'not_found', 'User not found');
    if (u.employee_id && u.employee_id === viewer()!.employee_id) return problem(403, 'self_beneficiary', 'Another admin must unlock your account');
    const b = (await request.json().catch((err) => { console.warn('handlers.auth.ts: operation failed, using fallback', err instanceof Error ? err.name : 'error'); return {}; })) as { reason?: string };
    if ((b.reason ?? '').trim().length < 3) return problem(422, 'validation_failed', 'A reason is required', { errors: [{ path: '/reason', code: 'required' }] });
    const c = cred(accountKeyOf(u), true)!;
    const was = !!c.locked_until && c.locked_until > Date.now();
    c.failures = 0; c.locked_until = null;
    save();
    return HttpResponse.json({ unlocked: true, was_temporary: was, was_permanent: false });
  }),

  http.put(`${B}/users/:id/two-factor`, async ({ params, request }) => {
    const g = needAdmin(); if (g) return g;
    if (!stepUpValid()) return stepUp();
    const u = userByParam(params.id);
    if (!u) return problem(404, 'not_found', 'User not found');
    const b = (await request.json().catch(() => ({}))) as { enabled?: boolean; reason?: string };
    if (typeof b.enabled !== 'boolean' || (b.reason ?? '').trim().length < 3) return problem(422, 'validation_failed', 'enabled and a reason are required', { errors: [{ path: typeof b.enabled !== 'boolean' ? '/enabled' : '/reason', code: 'required' }] });
    if (u.employee_id && u.employee_id === viewer()!.employee_id) return problem(403, 'self_beneficiary', 'You cannot change your own two-factor');
    const c = cred(accountKeyOf(u));
    if (!c?.enabled) return problem(422, 'validation_failed', 'Two-factor needs a local account', { errors: [{ path: '/user_id', code: 'no_local_account' }] });
    const turnedOn = b.enabled && tfLabel(c) === 'off';
    if (turnedOn) c.tf = freshTf();
    else if (b.enabled && c.tf) c.tf.enforced = true; // 0.9.2: on for a user who turned it on themselves = enforced
    if (!b.enabled) delete c.tf;
    save();
    // Turning it on returns the one-time enrolment code, once (contract 0.6.0).
    return HttpResponse.json({ two_factor: tfLabel(c), ...(turnedOn ? codeBody(c.tf!) : {}) });
  }),

  http.post(`${B}/users/:id/two-factor/reset`, async ({ params, request }) => {
    const g = needAdmin(); if (g) return g;
    if (!stepUpValid()) return stepUp();
    const u = userByParam(params.id);
    if (!u) return problem(404, 'not_found', 'User not found');
    const b = (await request.json().catch(() => ({}))) as { reason?: string };
    if ((b.reason ?? '').trim().length < 3) return problem(422, 'validation_failed', 'A reason is required', { errors: [{ path: '/reason', code: 'required' }] });
    if (u.employee_id && u.employee_id === viewer()!.employee_id) return problem(403, 'self_beneficiary', 'You cannot change your own two-factor');
    const c = cred(accountKeyOf(u));
    if (!c?.tf?.on) return TF_NOT_ON();
    c.tf = { ...freshTf(), enforced: !!c.tf.enforced };
    save();
    return HttpResponse.json({ two_factor: 'pending_enrolment', ...codeBody(c.tf) });
  }),

  http.post(`${B}/users/:id/two-factor/enrol-code`, async ({ params, request }) => {
    const g = needAdmin(); if (g) return g;
    if (!stepUpValid()) return stepUp();
    const u = userByParam(params.id);
    if (!u) return problem(404, 'not_found', 'User not found');
    const b = (await request.json().catch(() => ({}))) as { reason?: string };
    if ((b.reason ?? '').trim().length < 3) return problem(422, 'validation_failed', 'A reason is required', { errors: [{ path: '/reason', code: 'required' }] });
    if (u.employee_id && u.employee_id === viewer()!.employee_id) return problem(403, 'self_beneficiary', 'You cannot change your own two-factor');
    const c = cred(accountKeyOf(u));
    if (tfLabel(c) !== 'pending_enrolment') return problem(409, 'invalid_transition', 'This user is not waiting for enrolment, so there is no enrolment code to issue');
    // The old code stops working; a half-made enrolment and the pending sign-in end.
    c!.tf!.enrolCode = newEnrolCode(); c!.tf!.enrolExpires = Date.now() + ENROL_CODE_MS; c!.tf!.pending = null; c!.tf!.failures = 0;
    if (db().pending?.account === accountKeyOf(u)) db().pending = null;
    save();
    return HttpResponse.json({ two_factor: 'pending_enrolment', ...codeBody(c!.tf!) });
  }),
];

/** "Forgot password" by email (contract 0.15.79). Links live in memory only; a test reads the last one from `resetLinks`. */
export const resetLinks = new Map<string, { key: string; until: number }>();
export const lastReset = { token: '', code: '' };
/** SEC27-04: 6-digit recovery codes (mobile and admin-issued), in memory only; a test reads the last one. */
export const resetCodes = new Map<string, { code: string; until: number; attempts: number }>();
const RESET_MS = 30 * 60_000;
const RESET_RATE_PER_HOUR = 10;
const resetHits: number[] = [];
const badLink = () => problem(422, 'invalid_code', 'This link is not valid or has expired. Ask for a new one.', { errors: [{ path: '/token', code: 'invalid' }] });

export const passwordResetHandlers = [
  http.post(`${B}/auth/local/password-reset/request`, async ({ request }) => {
    const now = Date.now();
    while (resetHits.length && now - resetHits[0] > 3_600_000) resetHits.shift();
    if (resetHits.length >= RESET_RATE_PER_HOUR) return problem(429, 'rate_limited', 'Too many attempts', {});
    resetHits.push(now);
    const b = (await request.json().catch((err) => { console.warn('handlers.auth.ts: operation failed, using fallback', err instanceof Error ? err.name : 'error'); return {}; })) as { identifier?: string; channel?: string };
    if (typeof b.identifier !== 'string' || !b.identifier.trim()) return problem(400, 'validation_failed', 'Identifier is required');
    const key = findAccount(b.identifier), c = key ? cred(key) : null;
    const u = key ? db().admin.users.find((x) => accountKeyOf(x) === key) : null;
    // Same answer for everyone. Only local-password accounts that are active and not System Admins get a link.
    if (key && c?.enabled && u && u.status === 'active' && key !== 'pm') {
      if (b.channel === 'sms') {
        const code = String(100000 + (now % 900000));
        resetCodes.set(key, { code, until: now + 10 * 60_000, attempts: 0 });
        lastReset.code = code;
      } else {
        const token = Array.from({ length: 43 }, (_, i) => 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-_'[(i * 7 + now) % 64]).join('');
        resetLinks.set(token, { key, until: now + RESET_MS });
        lastReset.token = token;
      }
    }
    return HttpResponse.json({ accepted: true }, { status: 202 });
  }),
  http.post(`${B}/auth/local/password-reset/confirm`, async ({ request }) => {
    const b = (await request.json().catch((err) => { console.warn('handlers.auth.ts: operation failed, using fallback', err instanceof Error ? err.name : 'error'); return {}; })) as { token?: string; identifier?: string; code?: string; new_password?: string };
    let link = typeof b.token === 'string' ? resetLinks.get(b.token) : undefined;
    if (!link && typeof b.identifier === 'string' && typeof b.code === 'string') {
      const key = findAccount(b.identifier);
      const rc = key ? resetCodes.get(key) : undefined;
      if (key && rc && rc.until >= Date.now()) {
        if (rc.code === b.code) link = { key, until: rc.until };
        else { rc.attempts += 1; if (rc.attempts >= 5) resetCodes.delete(key); }
      }
    }
    if (!link || link.until < Date.now() || typeof b.new_password !== 'string') return badLink();
    const c = cred(link.key), u = db().admin.users.find((x) => accountKeyOf(x) === link.key);
    if (!c || !u) return badLink();
    const s = u.local ?? STAFF.find((x) => x.employee_id === u.employee_id);
    const rules = passwordRules(b.new_password, c.password, { email: s?.email, employee_id: u.employee_id, phone: s?.phone });
    if (rules.length) return weak('/new_password', rules);
    c.password = b.new_password; c.must_change = false;
    if (typeof b.token === 'string') resetLinks.delete(b.token);
    resetCodes.delete(link.key);
    save();
    return new HttpResponse(null, { status: 204 });
  }),
];
