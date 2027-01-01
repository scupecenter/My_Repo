#!/usr/bin/env node
/**
 * HOLD-EMAIL-RESET-TEST: end-to-end password-reset flow test over real SMTP against the live stack.
 *
 * What it proves, in one run, against a live deployment (no mocks):
 *   1. The account signs in with its current password (baseline).
 *   2. POST /api/v1/auth/local/password-reset/request answers 202.
 *   3. The reset mail is really sent (the server's worker delivers over its configured SMTP relay) and lands in the
 *      account's mailbox: it is read back over IMAP TLS and the token link is extracted from the mail itself.
 *   4. POST /api/v1/auth/local/password-reset/confirm with that token answers 204.
 *   5. Old-password invalidation: sign-in with the previous password is now 401; sign-in with the new one succeeds.
 *   6. The link works once: a second confirm with the same token answers 422 invalid_code.
 *   7. Restore: the same flow sets the original password back, so the account is left exactly as found.
 *
 * Safety (owner constraint: no production data wipes):
 *   - The script never truncates, reseeds or resets any data. It touches exactly one thing: the password of the
 *     dedicated test account named by RESET_TEST_EMAIL, twice, ending at its original value. Reset mails stay in the
 *     test mailbox.
 *   - The reset flow allows 3 requests per account per hour; one run uses 2 (change + restore). A 429 means the
 *     account already spent its hour budget: wait and re-run.
 *   - No secret is ever printed: passwords and the token never appear in the output or in any file.
 *
 * Usage:
 *   PMIS_BASE_URL=https://pmis.sham.local \
 *   RESET_TEST_EMAIL=pmis.reset.test@example.com \
 *   RESET_TEST_PASSWORD='current password' \
 *   RESET_IMAP_HOST=mail.example.com \
 *   RESET_IMAP_PASS='mailbox password' \
 *   node pmis/tools/check-email-reset-flow.mjs
 *
 * Optional: RESET_IMAP_PORT (993), RESET_IMAP_USER (defaults to RESET_TEST_EMAIL), RESET_MAIL_TIMEOUT_MS (240000),
 * RESET_IMAP_REJECT_UNAUTHORIZED (1; set 0 only for a self-signed relay you trust).
 *
 * Exit code: 0 every step passed, 1 a step failed, 2 bad usage/environment, 3 rate-limited (wait one hour).
 *
 * Decisions (recorded for the pull request):
 *   - Standalone zero-dependency script (node:tls + global fetch), same family as tools/check-rls.mjs: it runs from
 *     any machine that can reach the stack and the mailbox, not inside the API process.
 *   - The mail is found by the X-Workspace-Kind header (identity.password_reset), not by the subject line, so a subject
 *     rewording or a brand rename cannot silently blind the test.
 *   - A baseline UID is taken before the request, so an old reset mail already in the box is never mistaken for the
 *     new one.
 *   - The new password is generated with the same unambiguous alphabet as the API's generateTemporaryPassword and is
 *     checked against the parts of the password policy the script can see (length, email local part, not common).
 */
import { connect } from 'node:tls';
import { isIP } from 'node:net';
import { randomInt } from 'node:crypto';

// ---------------------------------------------------------------- env
const env = (k, d) => {
  const v = process.env[k];
  return v === undefined || v === '' ? d : v;
};
const need = (k) => {
  const v = env(k);
  if (!v) {
    console.error(`missing required environment variable ${k} (see the header comment of this script)`);
    process.exit(2);
  }
  return v;
};

const BASE = need('PMIS_BASE_URL').replace(/\/+$/, '');
const EMAIL = need('RESET_TEST_EMAIL').toLowerCase();
const ORIGINAL_PASSWORD = need('RESET_TEST_PASSWORD');
const IMAP_HOST = need('RESET_IMAP_HOST');
const IMAP_PORT = Number(env('RESET_IMAP_PORT', '993'));
const IMAP_USER = env('RESET_IMAP_USER', EMAIL);
const IMAP_PASS = need('RESET_IMAP_PASS');
const MAIL_TIMEOUT_MS = Number(env('RESET_MAIL_TIMEOUT_MS', '240000'));
const IMAP_TLS_CHECK = env('RESET_IMAP_REJECT_UNAUTHORIZED', '1') !== '0';
const RESET_KIND = 'identity.password_reset';
const TOKEN_RE = /\/reset-password#token=([A-Za-z0-9_-]{43})/;

// ---------------------------------------------------------------- output
let failures = 0;
const step = (ok, label, extra = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'}  ${label}${extra ? ` - ${extra}` : ''}`);
  if (!ok) failures++;
};

// ---------------------------------------------------------------- HTTP
async function api(path, body) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 15_000);
  try {
    const res = await fetch(`${BASE}/api/v1${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: ctrl.signal,
      redirect: 'manual',
    });
    let json = null;
    try {
      json = await res.json();
    } catch {
      /* 204 and friends carry no body */
    }
    return { status: res.status, json };
  } finally {
    clearTimeout(t);
  }
}

/** Sign-in answer classification: 'ok' (200, session or pending second step), 'rejected' (401), or the raw status. */
async function tryLogin(password) {
  const r = await api('/auth/local/login', { identifier: EMAIL, password });
  if (r.status === 200) return 'ok';
  if (r.status === 401) return 'rejected';
  return `status ${r.status}`;
}

// ---------------------------------------------------------------- IMAP (minimal IMAP4rev1 over TLS)
class Imap {
  constructor() {
    this.buf = Buffer.alloc(0);
    this.waiters = [];
    this.tag = 0;
  }

  open() {
    return new Promise((resolve, reject) => {
      this.greeting = { resolve, reject };
      this.sock = connect(
        { host: IMAP_HOST, port: IMAP_PORT, servername: isIP(IMAP_HOST) ? undefined : IMAP_HOST, rejectUnauthorized: IMAP_TLS_CHECK },
        () => this.checkGreeting(),
      );
      this.sock.setTimeout(20_000, () => this.die(new Error('imap: the server did not answer in time')));
      this.sock.on('data', (d) => this.onData(d));
      this.sock.on('error', (e) => this.die(e));
      this.sock.on('close', () => this.die(new Error('imap: the server closed the connection')));
    });
  }

  checkGreeting() {
    if (!this.greeting) return;
    const s = this.buf.toString('latin1');
    const g = this.greeting;
    if (/^\* OK/m.test(s)) {
      this.greeting = null;
      this.buf = Buffer.alloc(0);
      g.resolve();
    } else if (/^\* (BAD|NO)/m.test(s)) {
      this.greeting = null;
      g.reject(new Error('imap: the greeting was refused'));
    }
  }

  die(e) {
    if (this.dead) return;
    this.dead = e;
    if (this.greeting) {
      this.greeting.reject(e);
      this.greeting = null;
    }
    for (const w of this.waiters.splice(0)) w.reject(e);
  }

  onData(d) {
    this.buf = Buffer.concat([this.buf, d]);
    if (this.buf.length > 8_000_000) return this.die(new Error('imap: answer too large'));
    if (this.greeting) return this.checkGreeting();
    this.pump();
  }

  pump() {
    // A command is complete when its tagged reply line arrived. Literal bytes ({n}) are part of the stream, so we
    // only look for the tag at a line start; everything before it is the command's payload. Commands are sent one
    // at a time (every call is awaited), so at most one waiter exists.
    for (const w of [...this.waiters]) {
      const m = new RegExp(`(?:\\r?\\n|^)${w.tag} (OK|NO|BAD)([^\\r\\n]*)\\r?\\n`).exec(this.buf.toString('latin1'));
      if (!m) continue;
      const end = (m.index ?? 0) + m[0].length;
      const payload = this.buf.subarray(0, end).toString('utf8');
      this.buf = this.buf.subarray(end);
      this.waiters.splice(this.waiters.indexOf(w), 1);
      if (m[1] === 'OK') w.resolve(payload);
      else w.reject(new Error(`imap: ${w.verb} refused: ${m[1]} ${(m[2] || '').slice(0, 200)}`));
    }
  }

  cmd(line, verb) {
    const tag = `a${String(++this.tag).padStart(4, '0')}`;
    return new Promise((resolve, reject) => {
      if (this.dead) return reject(this.dead);
      const w = { tag, verb, text: () => this.buf.toString('latin1'), resolve, reject };
      this.waiters.push(w);
      this.sock.write(`${tag} ${line}\r\n`, 'latin1');
      this.pump();
    });
  }

  async login(user, pass) {
    const q = (s) => `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
    await this.cmd(`LOGIN ${q(user)} ${q(pass)}`, 'LOGIN');
  }

  async select(box) {
    await this.cmd(`SELECT ${box}`, 'SELECT');
  }

  /** UIDs of every reset mail in the box, ascending. */
  async resetUids() {
    const r = await this.cmd(`UID SEARCH HEADER X-Workspace-Kind "${RESET_KIND}"`, 'SEARCH');
    const m = /^\* SEARCH((?: \d+)*)/m.exec(r);
    return (m?.[1] ?? '').trim().split(' ').filter(Boolean).map(Number).sort((a, b) => a - b);
  }

  /** Full raw message of one UID. */
  async fetchMessage(uid) {
    return this.cmd(`UID FETCH ${uid} (BODY.PEEK[])`, 'FETCH');
  }

  async logout() {
    try {
      await this.cmd('LOGOUT', 'LOGOUT');
    } catch {
      /* closing anyway */
    }
    this.sock.destroy();
  }
}

/** Wait until a reset mail with a UID above baseline appears; return its token. */
async function awaitResetToken(baselineUid) {
  const deadline = Date.now() + MAIL_TIMEOUT_MS;
  const imap = new Imap();
  await imap.open();
  try {
    await imap.login(IMAP_USER, IMAP_PASS);
    await imap.select('INBOX');
    for (;;) {
      const uids = (await imap.resetUids()).filter((u) => u > baselineUid);
      if (uids.length > 0) {
        const raw = await imap.fetchMessage(uids[uids.length - 1]);
        const m = TOKEN_RE.exec(raw);
        if (m) return m[1];
        // A newer mail exists but holds no link: keep waiting (it may be a stale fetch or a different kind).
      }
      if (Date.now() > deadline) {
        throw new Error(
          `no reset mail arrived within ${Math.round(MAIL_TIMEOUT_MS / 1000)}s. The worker sends once a minute; if nothing ` +
            'ever arrives, check that SMTP is entered, tested and enabled in Settings (without it the outbox only records mails as logged; no server-environment variable is needed or read).',
        );
      }
      await new Promise((r) => setTimeout(r, 5_000));
    }
  } finally {
    imap.logout();
  }
}

/** Current highest reset-mail UID (0 when the box has none): the baseline the next mail must beat. */
async function baselineUid() {
  const imap = new Imap();
  await imap.open();
  try {
    await imap.login(IMAP_USER, IMAP_PASS);
    await imap.select('INBOX');
    const uids = await imap.resetUids();
    return uids.length ? uids[uids.length - 1] : 0;
  } finally {
    imap.logout();
  }
}

// ---------------------------------------------------------------- password generator (mirrors the API's temporary-password generator)
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
function newPassword() {
  const local = EMAIL.split('@')[0].toLowerCase();
  for (;;) {
    let out = '';
    for (let i = 0; i < 24; i++) out += ALPHABET[randomInt(ALPHABET.length)];
    if (!/[A-Z]/.test(out) || !/[a-z]/.test(out) || !/[2-9]/.test(out)) continue;
    if (local.length >= 3 && out.toLowerCase().includes(local)) continue;
    if (/^(.)\1+$/.test(out)) continue;
    return out;
  }
}

// ---------------------------------------------------------------- the flow
async function requestReset() {
  const r = await api('/auth/local/password-reset/request', { identifier: EMAIL });
  if (r.status === 429) {
    console.error('rate-limited (429): the account already used its hourly reset budget - wait one hour and re-run.');
    process.exit(3);
  }
  return r;
}

async function confirmReset(token, password) {
  return api('/auth/local/password-reset/confirm', { token, new_password: password });
}

async function main() {
  console.log(`email reset flow test against ${BASE} for account ${EMAIL.replace(/(^.).*(@.*$)/, '$1...$2')}`);

  // 1. baseline sign-in
  const before = await tryLogin(ORIGINAL_PASSWORD);
  step(before === 'ok', 'baseline: the account signs in with its current password', before === 'ok' ? '' : `got ${before}`);
  if (before !== 'ok') process.exit(1);

  // 2. request + mail
  const base = await baselineUid();
  const req1 = await requestReset();
  step(req1.status === 202, 'reset request answers 202', `got ${req1.status}`);
  if (req1.status !== 202) process.exit(1);

  let token;
  try {
    token = await awaitResetToken(base);
    step(true, 'the reset mail arrived over real SMTP (IMAP read, X-Workspace-Kind matched, link extracted)');
  } catch (e) {
    step(false, 'the reset mail arrived over real SMTP', e.message);
    process.exit(1);
  }

  // 3. confirm
  const newPass = newPassword();
  const c1 = await confirmReset(token, newPass);
  step(c1.status === 204, 'confirm with the mailed token answers 204', `got ${c1.status}`);
  if (c1.status !== 204) process.exit(1);

  // 4. old-password invalidation, new password works
  const oldAfter = await tryLogin(ORIGINAL_PASSWORD);
  step(oldAfter === 'rejected', 'old-password invalidation: the previous password is now 401', `got ${oldAfter}`);
  const newAfter = await tryLogin(newPass);
  step(newAfter === 'ok', 'the new password signs in', `got ${newAfter}`);

  // 5. the link works once
  const replay = await confirmReset(token, newPassword());
  step(
    replay.status === 422 && replay.json?.code === 'invalid_code',
    'token replay answers 422 invalid_code',
    `got ${replay.status}${replay.json?.code ? ` ${replay.json.code}` : ''}`,
  );

  // 6. restore the original password through the same flow
  const base2 = await baselineUid();
  const req2 = await requestReset();
  step(req2.status === 202, 'restore: second reset request answers 202', `got ${req2.status}`);
  if (req2.status !== 202) process.exit(1);
  try {
    const token2 = await awaitResetToken(base2);
    const c2 = await confirmReset(token2, ORIGINAL_PASSWORD);
    step(c2.status === 204, 'restore: confirm back to the original password answers 204', `got ${c2.status}`);
  } catch (e) {
    step(false, 'restore: the second reset mail arrived', e.message);
    console.error('WARNING: the account is left with a changed password. Re-run to restore it.');
    process.exit(1);
  }
  const restored = await tryLogin(ORIGINAL_PASSWORD);
  step(restored === 'ok', 'restore: the original password signs in again', `got ${restored}`);

  console.log(failures === 0 ? 'PASS: the whole reset flow works over real SMTP.' : `FAILED: ${failures} step(s) failed.`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error(`unreachable or broken environment: ${e.message}`);
  process.exit(2);
});
