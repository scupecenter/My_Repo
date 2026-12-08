import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { REDACTED, redact, redactPathForLog, redactString } from '../src/common/redact';

/** S-6 (security review): log hygiene. Nothing enforces "no secrets in the journal" by convention alone, so this test does. */
const SRC = join(__dirname, '..', 'src');

function* walk(dir: string): Generator<string> {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) yield* walk(p);
    else if (p.endsWith('.ts')) yield p;
  }
}

const SECRET_WORD = /password|secret|token|api_?key|authorization|cookie|\botp\b|\btotp\b|recovery_?code|private_?key/i;
/** A direct logger call: log.log(...), this.logger.error(...) and so on. Comments and imports do not match. */
const LOG_CALL = /\b(?:this\.)?log(?:ger)?\.(?:log|error|warn|debug|verbose|fatal)\(/;

describe('log hygiene (S-6)', () => {
  it('no source file logs to the console directly (the eslint no-console rule backs this)', () => {
    const hits: string[] = [];
    for (const f of walk(SRC)) {
      if (f.endsWith('src/cli.ts') || f.endsWith('src/documents/storage-cli.ts')) continue; // a CLI's console output is its interface
      const lines = readFileSync(f, 'utf8').split('\n');
      for (const [i, line] of lines.entries()) {
        if (/\bconsole\.(log|info|debug|warn|error)\(/.test(line) && !(lines[i - 1] ?? '').includes('eslint-disable-next-line no-console')) hits.push(`${f}:${i + 1}`);
      }
    }
    expect(hits).toEqual([]);
  });

  it('no logger call line names a secret (password, token, OTP, ...)', () => {
    const hits: string[] = [];
    for (const f of walk(SRC)) {
      if (f.endsWith('common/redact.ts')) continue;
      for (const [i, line] of readFileSync(f, 'utf8').split('\n').entries()) {
        if (LOG_CALL.test(line) && SECRET_WORD.test(line) && !/redact/.test(line)) hits.push(`${f}:${i + 1}: ${line.trim().slice(0, 120)}`);
      }
    }
    expect(hits).toEqual([]);
  });

  it('request and error logging never include the query string or a path secret (reset links travel in query/body, the calendar-feed secret travels in the path)', () => {
    for (const f of ['app.factory.ts', 'common/problem.filter.ts']) {
      const s = readFileSync(join(SRC, f), 'utf8');
      expect(s).toContain('redactPathForLog(req.originalUrl)');
      expect(s).not.toContain("originalUrl.split('?')[0]");
      expect(s).not.toMatch(/log(?:ger)?\.(?:log|error)\(`\$\{req\.method\} \$\{req\.originalUrl\}/);
    }
  });
});

describe('redact (S-6)', () => {
  it('masks sensitive keys at any depth and keeps the rest', () => {
    const out = redact({
      user: '1001',
      password: 'hunter2-hunter2',
      nested: { token: 'abc', list: [{ otp: '123456', ok: 1 }] },
    }) as Record<string, unknown>;
    expect(out.user).toBe('1001');
    expect(out.password).toBe(REDACTED);
    const nested = out.nested as Record<string, unknown>;
    expect(nested.token).toBe(REDACTED);
    expect((nested.list as Record<string, unknown>[])[0]!.otp).toBe(REDACTED);
    expect((nested.list as Record<string, unknown>[])[0]!.ok).toBe(1);
    const text = JSON.stringify(out);
    expect(text).not.toContain('hunter2-hunter2');
    expect(text).not.toContain('123456');
  });

  it('masks key/value pairs in a free-text line and leaves ordinary text alone', () => {
    expect(redactString('sign-in failed for 1001: bad_password')).toBe('sign-in failed for 1001: bad_password');
    expect(redactString('body {"password":"S3cret!","user":"1001"}')).toBe(`body {"password":"${REDACTED}","user":"1001"}`);
    expect(redactString('headers token=abcd1234 ok')).toBe(`headers token=${REDACTED} ok`);
  });
});

describe('redactPathForLog (calendar-feed secret)', () => {
  const secret = 'AbCdEf0123456789-_AbCdEf0123456789-_AbCdEf0';
  it('masks the calendar-feed secret segment, with or without the API prefix and query', () => {
    expect(redactPathForLog(`/api/v1/me/calendar-feed/${secret}.ics`)).toBe(`/api/v1/me/calendar-feed/${REDACTED}`);
    expect(redactPathForLog(`/me/calendar-feed/${secret}.ics?x=1`)).toBe(`/me/calendar-feed/${REDACTED}`);
    expect(redactPathForLog(`/api/v1/me/calendar-feed/${secret}.ics`)).not.toContain(secret);
  });
  it('keeps the feed status route and ordinary paths readable, and drops the query', () => {
    expect(redactPathForLog('/api/v1/me/calendar-feed')).toBe('/api/v1/me/calendar-feed');
    expect(redactPathForLog('/api/v1/tasks?token=abc')).toBe('/api/v1/tasks');
    expect(redactPathForLog(undefined)).toBe('');
  });
  it('masks a calendar-feed secret quoted inside a free-text error line', () => {
    const line = redactString(`GET /api/v1/me/calendar-feed/${secret}.ics failed`);
    expect(line).toBe(`GET /api/v1/me/calendar-feed/${REDACTED} failed`);
    expect(line).not.toContain(secret);
  });
});

describe('redactPathForLog (public report link token)', () => {
  const token = 'AbCdEf0123456789-_AbCdEf0123456789-_AbCdEf0';
  it('masks the token of a public report link in a path and in an error line', () => {
    expect(redactPathForLog(`/api/v1/public/reports/${token}?x=1`)).toBe(`/api/v1/public/reports/${REDACTED}`);
    expect(redactString(`GET /api/v1/public/reports/${token} failed`)).toBe(`GET /api/v1/public/reports/${REDACTED} failed`);
  });
});
