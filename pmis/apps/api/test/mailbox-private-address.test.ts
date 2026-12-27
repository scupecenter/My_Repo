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

import { mailHostAllowlisted } from '../src/mailbox/providers';

describe('mail host allowlist from Settings (item 253)', () => {
  it('matches exact hosts from the settings list only; env is not read', () => {
    process.env.MAIL_HOST_ALLOWLIST = 'mail.corp.local';
    try {
      expect(mailHostAllowlisted('mail.corp.local', [])).toBe(false);
    } finally {
      delete process.env.MAIL_HOST_ALLOWLIST;
    }
    expect(mailHostAllowlisted('Mail.Corp.Local.', ['mail.corp.local'])).toBe(true);
    expect(mailHostAllowlisted('evil-mail.corp.local', ['mail.corp.local'])).toBe(false);
    expect(mailHostAllowlisted('mail.corp.local.evil.example', ['mail.corp.local'])).toBe(false);
  });
});

import {
  MAIL_CATALOG, applyMailFieldMapping, imapHasAttachments, mailCatalogEntry,
  mailConflictDecision, mailConnectionFingerprint, validateMailFieldMapping,
} from '../src/mailbox/providers';

describe('mail audit completion (package 17)', () => {
  it('one catalogue entry, only implemented providers: tab 2, OFF, bilingual, pinned hosts', () => {
    expect(MAIL_CATALOG.map((e) => [e.key, e.tab, e.packageNo])).toEqual([
      ['mail_graph_ews_imap', 2, 17],
    ]);
    for (const e of MAIL_CATALOG) {
      expect(e.defaultEnabled).toBe(false);
      expect(e.labelAr.length).toBeGreaterThan(0);
      expect(e.providers).toEqual(['graph', 'ews', 'imap']);
    }
    expect(mailCatalogEntry('mail_graph_ews_imap')?.hosts).toContain('graph.microsoft.com');
    expect(mailCatalogEntry('gmail')).toBeNull();
  });
  it('IMAP attachments come from BODYSTRUCTURE, never constant false', () => {
    expect(imapHasAttachments('(("TEXT" "PLAIN")("APPLICATION" "PDF" ("NAME" "a.pdf") NIL NIL "BASE64" 100 NIL ("ATTACHMENT" ("FILENAME" "a.pdf"))) "MIXED")')).toBe(true);
    expect(imapHasAttachments('("TEXT" "PLAIN" ("CHARSET" "UTF-8") NIL NIL "7BIT" 100 3)')).toBe(false);
  });
  it('mapping targets are real columns of the same type, applied to the stored fields', () => {
    expect(validateMailFieldMapping({ subject: 'from_address' }).ok).toBe(true);
    expect(validateMailFieldMapping({ subject: 'title' }).ok).toBe(false);
    expect(validateMailFieldMapping({ subject: 'password' }).ok).toBe(false);
    expect(validateMailFieldMapping({ is_read: 'subject' }).ok).toBe(false);
    expect(validateMailFieldMapping({ subject: 'from_address', from_address: 'from_address' }).ok).toBe(false);
    const mapped = applyMailFieldMapping(
      { id: 'm1', subject: 'Hello', from: 'a@example.com', is_read: true },
      { subject: 'from_address' },
    );
    expect(mapped.from_address).toBe('Hello');
    expect(mapped.provider_msg_id).toBe('m1');
  });
  it('conflict decision: manual conflicts, local_wins keeps, provider_wins applies', () => {
    const input = { localReceivedAt: '2026-12-27T10:00:00Z',
      providerReceivedAt: '2026-12-27T09:00:00Z', localRead: true, providerRead: false };
    expect(mailConflictDecision({ policy: 'manual', ...input }).action).toBe('conflict');
    expect(mailConflictDecision({ policy: 'local_wins', ...input }).action).toBe('keep');
    expect(mailConflictDecision({ policy: 'provider_wins', ...input }).action).toBe('apply');
  });
  it('test fingerprint is stable for the tested connection and changes with the secret or endpoint', () => {
    const acc = { provider: 'imap', email_address: 'a@example.com',
      config: { host: 'mail.example.com', port: 993, username: 'a' } };
    const fp = mailConnectionFingerprint(acc, 'secret-1');
    expect(fp).toMatch(/^[0-9a-f]{64}$/);
    expect(mailConnectionFingerprint(acc, 'secret-1')).toBe(fp);
    expect(mailConnectionFingerprint(acc, 'secret-2')).not.toBe(fp);
    expect(mailConnectionFingerprint(
      { ...acc, config: { ...acc.config, host: 'other.example.com' } }, 'secret-1',
    )).not.toBe(fp);
    expect(fp).not.toContain('secret-1');
  });
});
