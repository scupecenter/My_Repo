import { describe, expect, it } from 'vitest';
import { parseSenderAddress } from '../src/mail/sender-address';

/** P-L23: the sender domain is read from one properly parsed address, never from "whatever follows the last @". */
describe('parseSenderAddress', () => {
  it('reads a plain address and a display-name address', () => {
    expect(parseSenderAddress('Ali@Example.com')).toEqual({ address: 'ali@example.com', domain: 'example.com' });
    expect(parseSenderAddress('Ali Omran <ali@example.com>')).toEqual({ address: 'ali@example.com', domain: 'example.com' });
  });
  it('refuses a second @, a second address, quotes and odd local parts', () => {
    expect(parseSenderAddress('victim@trusted.com@evil.com')).toBeNull();
    expect(parseSenderAddress('a@evil.com, b@trusted.com')).toBeNull();
    expect(parseSenderAddress('"a@trusted.com"@evil.com')).toBeNull();
    expect(parseSenderAddress('<a@trusted.com> <b@evil.com>')).toBeNull();
    expect(parseSenderAddress('a;b@trusted.com')).toBeNull();
  });
  it('refuses a domain that is not a plain host name', () => {
    expect(parseSenderAddress('a@localhost')).toBeNull();
    expect(parseSenderAddress('a@exa mple.com')).toBeNull();
    expect(parseSenderAddress('a@-bad.com')).toBeNull();
    expect(parseSenderAddress('')).toBeNull();
  });
});

import { dkimAligned, senderAuthRequired } from '../src/mail/sender-address';
describe('dkimAligned (SEC-PL-3443)', () => {
  it('accepts the same domain, a parent and a subdomain', () => {
    expect(dkimAligned('example.com', 'example.com')).toBe(true);
    expect(dkimAligned('mail.example.com', 'example.com')).toBe(true);
    expect(dkimAligned('example.com', 'mail.example.com')).toBe(true);
    expect(dkimAligned('example.com', ' EXAMPLE.com. ')).toBe(true);
  });
  it('refuses another domain, a look-alike, a bare suffix and a missing signer', () => {
    expect(dkimAligned('example.com', 'evil.com')).toBe(false);
    expect(dkimAligned('example.com', 'badexample.com')).toBe(false);
    expect(dkimAligned('example.com', 'com')).toBe(false);
    expect(dkimAligned('example.com', undefined)).toBe(false);
    expect(dkimAligned(undefined, 'example.com')).toBe(false);
    expect(dkimAligned('example.com', 'ex ample.com')).toBe(false);
  });
});

/** SEC-PL-3443: a whole-domain allow-list entry, or no list, never lets a mail skip SPF/DKIM. */
describe('senderAuthRequired', () => {
  it('is required when the address asks for it, with no list, or with any @domain entry', () => {
    expect(senderAuthRequired(true, ['a@example.com'])).toBe(true);
    expect(senderAuthRequired(false, [])).toBe(true);
    expect(senderAuthRequired(false, ['@example.com'])).toBe(true);
    expect(senderAuthRequired(false, ['a@example.com', ' @example.org'])).toBe(true);
  });
  it('is not required only for a list of exact addresses with require_auth off', () => {
    expect(senderAuthRequired(false, ['a@example.com', 'b@example.com'])).toBe(false);
  });
});
