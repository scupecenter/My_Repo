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
    const sql = read('../../../db/sql/12763_mail_rls_watch.sql');
    expect(sql).toContain('FORCE ROW LEVEL SECURITY');
    expect(sql).toContain('mail_accounts');
    expect(sql).toContain('mail_messages');
    expect(sql).toContain('automation_emit_event');
    expect(sql).not.toMatch(/CREATE TABLE[^;]*outbox/i);
    expect(sql).toContain('label_ar');
    expect(sql).toContain('"enabled":false');
  });
});
