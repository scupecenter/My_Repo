import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { nonceOk, signInbound, timestampFresh, verifyInbound } from '../src/integrations/inbound.signing';

/** ARCH46-27: timestamp expiry, nonce shape, signature, dedup and nonce expiry. */
const root = join(__dirname, '..', '..', '..');
const sql = readFileSync(join(root, 'db', 'sql', '99997_arch46_webhook_replay_expiry.sql'), 'utf8');
const mirror = readFileSync(
  join(__dirname, '..', 'prisma', 'migrations', '99997_arch46_webhook_replay_expiry', 'migration.sql'), 'utf8');
const service = readFileSync(join(__dirname, '..', 'src', 'integrations', 'inbound.service.ts'), 'utf8');

describe('ARCH46-27 webhook replay', () => {
  it('mirror is byte-identical and expiry is after the maximum window plus grace', () => {
    expect(mirror).toBe(sql);
    expect(sql).toContain("interval '960 seconds'");
    expect(sql).toContain('inbound_requests_nonce_uq');
    expect(service).toContain('inbound_replay_expire()');
  });
  it('a stale or future timestamp outside the window is refused', () => {
    const now = 1_800_000_000_000;
    expect(timestampFresh('1800000000', now, 300)).toBe(true);
    expect(timestampFresh('1799999000', now, 300)).toBe(false);
    expect(timestampFresh('1800001000', now, 300)).toBe(false);
    expect(timestampFresh(undefined, now, 300)).toBe(false);
    expect(timestampFresh('not-a-time', now, 300)).toBe(false);
  });
  it('signature covers timestamp, nonce and body; tampering any part fails', () => {
    const sig = `sha256=${signInbound('s3cret', '1800000000', 'nonce-1234', '{"a":1}')}`;
    expect(verifyInbound('s3cret', '1800000000', 'nonce-1234', '{"a":1}', sig)).toBe(true);
    expect(verifyInbound('s3cret', '1800000001', 'nonce-1234', '{"a":1}', sig)).toBe(false);
    expect(verifyInbound('s3cret', '1800000000', 'nonce-9999', '{"a":1}', sig)).toBe(false);
    expect(verifyInbound('s3cret', '1800000000', 'nonce-1234', '{"a":2}', sig)).toBe(false);
    expect(nonceOk('nonce-1234')).toBe(true);
    expect(nonceOk('short')).toBe(false);
    expect(nonceOk(undefined)).toBe(false);
  });
});
