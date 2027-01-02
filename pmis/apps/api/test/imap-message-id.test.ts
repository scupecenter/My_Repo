import { describe, expect, it } from 'vitest';
import { parseImapFetch } from '../src/mailbox/providers';

// Regression: the FETCH parser split away the `* <seq> FETCH` line, so every
// message id fell back to the mailbox total (`imap:<total>` for all rows)
// and distinct messages collided on one id.
describe('IMAP message id', () => {
  const raw = [
    '* 7 FETCH (UID 101 FLAGS (\\Seen) ENVELOPE ("Mon, 01 Jan 2027 10:00:00 +0200" "first" "a@example.com" NIL NIL "b@example.com" NIL NIL NIL "<m1@example.com>") BODY[TEXT]<0> {5}',
    'hello)',
    '* 8 FETCH (UID 102 FLAGS () ENVELOPE ("Mon, 01 Jan 2027 11:00:00 +0200" "second" "c@example.com" NIL NIL "b@example.com" NIL NIL NIL "<m2@example.com>") BODY[TEXT]<0> {5}',
    'world)',
    'a1 OK FETCH completed',
  ].join('\r\n');

  it('gives each message its own stable UID id, never the mailbox total', () => {
    const messages = parseImapFetch(raw);
    expect(messages.map((m) => m.id)).toEqual(['imap:101', 'imap:102']);
    expect(messages.map((m) => m.subject)).toEqual(['first', 'second']);
    expect(messages[0]?.is_read).toBe(true);
    expect(messages[1]?.is_read).toBe(false);
  });

  it('falls back to the sequence number when the server omits UID', () => {
    const noUid = raw.replace('UID 101 ', '').replace('UID 102 ', '');
    expect(parseImapFetch(noUid).map((m) => m.id)).toEqual(['imap:7', 'imap:8']);
  });

  it('returns no messages for an empty FETCH response', () => {
    expect(parseImapFetch('a1 OK FETCH completed')).toEqual([]);
  });
});
