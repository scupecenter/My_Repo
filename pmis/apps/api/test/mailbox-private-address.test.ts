import { describe, expect, it } from 'vitest';
import { isPrivateAddress } from '../src/mailbox/providers';

/** P-L1 (#1917): the mail-host SSRF guard judges every written form of a loopback, private or embedded IPv4 address. */
describe('mail host address guard', () => {
  it.each(['127.0.0.1', '10.1.2.3', '192.168.0.9', '169.254.169.254', '::1', '::ffff:127.0.0.1', '::ffff:7f00:1', '::ffff:a00:1', '64:ff9b::7f00:1', '64:ff9b::a9fe:a9fe', '2002:7f00:1::1', 'fe80::1', 'fd00::1', 'not-an-ip'])('refuses %s', (a) => {
    expect(isPrivateAddress(a)).toBe(true);
  });
  it.each(['8.8.8.8', '93.184.216.34', '2606:4700:4700::1111', '::ffff:808:808'])('allows %s', (a) => {
    expect(isPrivateAddress(a)).toBe(false);
  });
});
