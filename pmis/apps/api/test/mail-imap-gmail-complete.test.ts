import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { imapHasAttachments, gmailHistoryPath, parseGmailHistoryIds } from '../src/mailbox/providers';

const read = (p: string) => readFileSync(new URL(p, import.meta.url), 'utf8');

describe('mail IMAP attachments + Gmail watch/history (17+49)', () => {
  it('IMAP BODYSTRUCTURE attachment detection', () => {
    expect(imapHasAttachments('("text" "plain" NIL NIL NIL "7bit" 100 5)')).toBe(false);
    expect(imapHasAttachments('(("text" "plain" NIL NIL NIL "7bit" 100 5)("application" "pdf" ("name" "a.pdf") NIL NIL "base64" 200 NIL ("attachment" ("filename" "a.pdf"))) "mixed")')).toBe(true);
  });
  it('Gmail history path + ids paginated shape', () => {
    expect(gmailHistoryPath('12345', 'tok')).toContain('startHistoryId=12345');
    expect(gmailHistoryPath('12345', 'tok')).toContain('pageToken=tok');
    expect(parseGmailHistoryIds({ history: [{ messagesAdded: [{ message: { id: 'a' } }] }, { messages: [{ id: 'b' }] }] })).toEqual(['a', 'b']);
  });
  it('static: watch/history wired, no fetch/env, FORCE RLS, registry OFF, outbox sole', () => {
    const providers = read('../src/mailbox/providers.ts');
    expect(providers).toContain('/users/me/watch');
    expect(providers).toContain('BODYSTRUCTURE');
    expect(providers).not.toMatch(/(?:await|=|return)\s+fetch\s*\(/);
    expect(providers).not.toContain('process.env');
    const sql = read('../../../db/sql/202701021501_mail_rls_watch.sql');
    expect(sql).toContain('FORCE ROW LEVEL SECURITY');
    expect(sql).toContain('mail_accounts');
    expect(sql).toContain('mail_messages');
    expect(sql).toContain('automation_emit_event');
    expect(sql).not.toMatch(/CREATE TABLE[^;]*outbox/i);
    expect(sql).toContain('label_ar');
    expect(sql).toContain('"enabled":false');
  });
});

import { decodeImapPart, parseImapAttachments, parsePubSubPush } from '../src/mailbox/providers';

describe('IMAP attachment bytes + Gmail Pub/Sub receiver (17+49 completion)', () => {
  const structure = '(("text" "plain" NIL NIL NIL "7bit" 100 5)("application" "pdf" ("name" "a.pdf") NIL NIL "base64" 200 NIL ("attachment" ("filename" "a.pdf")) NIL) "mixed" ("boundary" "x") NIL NIL)';
  it('parses attachment parts with section, filename, encoding; inline images are not attachments', () => {
    expect(parseImapAttachments(structure)).toEqual([
      { section: '2', filename: 'a.pdf', content_type: 'application/pdf', encoding: 'base64', size: 200 }]);
    const inline = '(("text" "html" NIL NIL NIL "7bit" 100 5)("image" "png" ("name" "logo.png") NIL "<cid>" "base64" 300 NIL ("inline" ("filename" "logo.png")) NIL) "related" NIL NIL NIL)';
    expect(parseImapAttachments(inline)).toEqual([]);
    expect(imapHasAttachments(inline)).toBe(false);
  });
  it('decodes base64 and quoted-printable part bytes', () => {
    expect(decodeImapPart(Buffer.from('hello').toString('base64'), 'base64').toString()).toBe('hello');
    expect(decodeImapPart('caf=C3=A9', 'quoted-printable').toString()).toBe('café');
  });
  it('parses a Pub/Sub push envelope and refuses junk', () => {
    const data = Buffer.from(JSON.stringify({ emailAddress: 'a@example.com', historyId: '987' })).toString('base64');
    expect(parsePubSubPush({ message: { data, messageId: 'm1' }, subscription: 'projects/p/subscriptions/s' }))
      .toEqual({ email: 'a@example.com', historyId: '987', messageId: 'm1' });
    expect(parsePubSubPush({ message: { data: '!!!' } })).toBeNull();
    expect(parsePubSubPush(null)).toBeNull();
  });
  it('static: push syncs for real, Pub/Sub is set from the screen, attachments never drop silently', () => {
    const svc = read('../src/mailbox/mailbox.service.ts');
    expect(svc).toContain("syncAccount(acc, secret, null, clientSecret, 'push')");
    expect(svc).toContain('mail_gmail_push_account');
    expect(svc).toContain('mail_pubsub_settings_save');
    const providers = read('../src/mailbox/providers.ts');
    expect(providers).not.toContain('.slice(0, 20)');
    expect(providers).toContain('nothing was dropped silently');
    expect(providers).toContain('contentBytes');
    expect(providers).toContain('GetAttachment');
    const screen = read('../../web/src/pages/settings/MailSettings.tsx');
    expect(screen).toContain('mail-gmail-pubsub-topic');
    expect(screen).toContain('mail-pubsub-audience');
    expect(screen).toContain('mail-pubsub-service-account');
    const sql = read('../../../db/sql/202701021503_mail_attachments_pubsub.sql');
    expect(sql).toContain('mail_gmail_push_sync_write');
    expect(sql).toContain('mail_pubsub_settings_save');
    const gate = read('../../../db/sql/202701021502_mail_gmail_connector_gate.sql');
    expect(gate).toContain("'pubsub_topic'");
  });
});
