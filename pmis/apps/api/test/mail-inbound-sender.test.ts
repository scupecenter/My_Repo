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
