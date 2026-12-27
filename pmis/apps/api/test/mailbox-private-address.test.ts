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
  MAIL_CATALOG, gmailHistoryCall, gmailNextPageToken, gmailWatchCall,
  imapHasAttachments, mailCatalogEntry, mailConflictDecision,
  validateMailFieldMapping,
} from '../src/mailbox/providers';

describe('mail audit completion (packages 17/49)', () => {
  it('one catalogue: tab 2, OFF, bilingual, pinned hosts', () => {
    expect(MAIL_CATALOG.map((e) => [e.key, e.tab, e.packageNo])).toEqual([
      ['smtp', 2, 17], ['mail_graph_ews_imap', 2, 17], ['gmail', 2, 49],
    ]);
    for (const e of MAIL_CATALOG) {
      expect(e.defaultEnabled).toBe(false);
      expect(e.labelAr.length).toBeGreaterThan(0);
    }
    expect(mailCatalogEntry('gmail')?.hosts).toContain('gmail.googleapis.com');
  });
  it('IMAP attachments come from BODYSTRUCTURE, never constant false', () => {
    expect(imapHasAttachments('(("TEXT" "PLAIN")("APPLICATION" "PDF" ("NAME" "a.pdf") NIL NIL "BASE64" 100 NIL ("ATTACHMENT" ("FILENAME" "a.pdf"))) "MIXED")')).toBe(true);
    expect(imapHasAttachments('("TEXT" "PLAIN" ("CHARSET" "UTF-8") NIL NIL "7BIT" 100 3)')).toBe(false);
  });
  it('Gmail watch/history builders page without a cap', () => {
    expect(gmailWatchCall('projects/p/topics/mail').url).toContain('/users/me/watch');
    expect(() => gmailWatchCall('nope')).toThrow();
    expect(gmailHistoryCall('123', 'tok').url).toContain('pageToken=tok');
    expect(gmailNextPageToken({ nextPageToken: 'n' })).toBe('n');
    expect(gmailNextPageToken({})).toBe(null);
  });
  it('mapping/conflict guards', () => {
    expect(validateMailFieldMapping({ subject: 'title' }).ok).toBe(true);
    expect(validateMailFieldMapping({ subject: 'password' }).ok).toBe(false);
    expect(mailConflictDecision({ policy: 'manual', localReceivedAt: '2026-12-27T10:00:00Z',
      providerReceivedAt: '2026-12-27T09:00:00Z', localRead: true, providerRead: false }).action)
      .toBe('conflict');
  });
});
