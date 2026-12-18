import { afterEach, describe, expect, it } from 'vitest';
import { applyMailHostAllowlist, effectiveMailHosts, mailHostAllowlisted } from '../src/mailbox/host-allowlist';

/** TEST2-35: Settings hosts plus environment hosts, exact names only. */
describe('mail host allowlist', () => {
  afterEach(() => applyMailHostAllowlist([]));

  it('a settings host is allowed, case-insensitively, and nothing else is', () => {
    applyMailHostAllowlist(['Mail.Example.Local']);
    expect(mailHostAllowlisted('mail.example.local', {})).toBe(true);
    expect(mailHostAllowlisted('MAIL.EXAMPLE.LOCAL', {})).toBe(true);
    expect(mailHostAllowlisted('evil.example.local', {})).toBe(false);
    expect(mailHostAllowlisted('sub.mail.example.local', {})).toBe(false);
  });

  it('environment hosts keep working and are named by source', () => {
    applyMailHostAllowlist(['mail.example.local']);
    const env = { MAIL_HOST_ALLOWLIST: 'exchange.corp.local, mail.example.local' };
    expect(mailHostAllowlisted('exchange.corp.local', env)).toBe(true);
    expect(effectiveMailHosts(env)).toEqual([
      { host: 'exchange.corp.local', source: 'environment' },
      { host: 'mail.example.local', source: 'settings' },
    ]);
  });

  it('a save replaces the settings half at once', () => {
    applyMailHostAllowlist(['old.example.local']);
    applyMailHostAllowlist(['new.example.local']);
    expect(mailHostAllowlisted('old.example.local', {})).toBe(false);
    expect(mailHostAllowlisted('new.example.local', {})).toBe(true);
  });
});
