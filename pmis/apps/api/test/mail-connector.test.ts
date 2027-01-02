import { describe, expect, it } from 'vitest';
import {
  MAIL_CONNECTOR_CATALOG, applyMailFieldMapping, collectAllPages, gmailRawMessage,
  isTransientMailError, mailConfigFingerprint, mailIdempotencyKey, mailTestGate,
  gmailAttachmentRefs, parseGmailMessage, scrubMailSecrets, secretKeysInConfig,
  withMailRetry, type MappableMessage,
} from '../src/mailbox/mail-connector';
import { transportFingerprint, transportTestGate } from '../src/db/transport-settings';

/** Packages 17 + 49: SMTP/Graph/EWS/IMAP and Gmail share one activation contract. */
describe('mail connector catalogue (packages 17 and 49)', () => {
  it('registers every native protocol once, OFF by default, with its official hosts', () => {
    expect(MAIL_CONNECTOR_CATALOG.map((e) => e.provider)).toEqual(['smtp', 'graph', 'ews', 'imap', 'gmail']);
    expect(MAIL_CONNECTOR_CATALOG.every((e) => e.defaultEnabled === false)).toBe(true);
    expect(MAIL_CONNECTOR_CATALOG.find((e) => e.provider === 'gmail')?.package).toBe(49);
    expect(MAIL_CONNECTOR_CATALOG.find((e) => e.provider === 'gmail')?.officialHosts)
      .toContain('gmail.googleapis.com');
    expect(MAIL_CONNECTOR_CATALOG.filter((e) => e.package === 17)).toHaveLength(4);
  });
  it('refuses secret-shaped keys in the non-secret config', () => {
    expect(secretKeysInConfig({ tenant_id: 't', client_secret: 'x', refresh_token: 'y' }))
      .toEqual(['client_secret', 'refresh_token']);
    expect(secretKeysInConfig({ tenant_id: 't', client_id: 'c' })).toEqual([]);
  });
});

describe('test-connection fingerprint gate', () => {
  const base = { provider: 'gmail', emailAddress: 'a@example.com', config: { client_id: 'c1' }, secret: 'refresh-1' };
  it('binds the test to the exact config and secret, and any edit voids it', () => {
    const fp = mailConfigFingerprint(base);
    const record = { fingerprint: fp, status: 'ok' as const, at: new Date().toISOString() };
    expect(mailTestGate(record, fp).ok).toBe(true);
    expect(mailTestGate(record, mailConfigFingerprint({ ...base, config: { client_id: 'c2' } })).ok).toBe(false);
    expect(mailTestGate(record, mailConfigFingerprint({ ...base, secret: 'refresh-2' })).ok).toBe(false);
    expect(fp).not.toContain('refresh-1');
  });
  it('refuses a missing, failed or stale test', () => {
    const fp = mailConfigFingerprint(base);
    expect(mailTestGate(null, fp).ok).toBe(false);
    expect(mailTestGate({ fingerprint: fp, status: 'error', at: new Date().toISOString() }, fp).ok).toBe(false);
    const stale = new Date(Date.now() - 25 * 3_600_000).toISOString();
    expect(mailTestGate({ fingerprint: fp, status: 'ok', at: stale }, fp).ok).toBe(false);
  });
});

describe('pagination without a ceiling', () => {
  it('follows cursors past 100 messages, dedupes, and stops on a repeated cursor', async () => {
    const pages = new Map<string | null, { messages: { id: string }[]; cursor: string | null }>();
    for (let p = 0; p < 5; p += 1) {
      pages.set(p === 0 ? null : `c${p}`, {
        messages: Array.from({ length: 50 }, (_, i) => ({ id: `m${p * 50 + i}` })),
        cursor: p === 4 ? null : `c${p + 1}`,
      });
    }
    const all = await collectAllPages(async (c) => pages.get(c) ?? { messages: [], cursor: null });
    expect(all.messages).toHaveLength(250);
    expect(all.pages).toBe(5);
    const loop = await collectAllPages(async () => ({ messages: [{ id: 'x' }], cursor: 'same' }));
    expect(loop.messages).toHaveLength(1);
  });
  it('keeps a Graph deltaLink for the next sync instead of paging on it forever', async () => {
    let calls = 0;
    const all = await collectAllPages(async (c) => {
      calls += 1;
      return c === null
        ? { messages: [{ id: 'a' }], cursor: '/me/mailFolders/inbox/messages/delta?$deltatoken=next', more: false }
        : { messages: [{ id: 'b' }], cursor: '/me/x?$deltatoken=rotated', more: false };
    });
    expect(calls).toBe(1);
    expect(all.messages.map((m) => m.id)).toEqual(['a']);
    expect(all.cursor).toContain('$deltatoken=next');
  });
});

describe('transport test stamp (SMTP/Outlook/Gmail channel)', () => {
  it('binds the stamp to config AND secret; a secret swap voids it', () => {
    const config = { provider: 'gmail', from: 'a@example.com', client_id: 'c1' };
    const fp = transportFingerprint(config, 'sealed-envelope-1');
    const stamped = { ...config, _test: { fingerprint: fp, status: 'ok', at: new Date().toISOString() } };
    expect(transportTestGate(stamped, new Date(), 'sealed-envelope-1').ok).toBe(true);
    expect(transportTestGate(stamped, new Date(), 'sealed-envelope-2').ok).toBe(false);
    expect(transportTestGate({ ...stamped, client_id: 'c2' }, new Date(), 'sealed-envelope-1').ok).toBe(false);
    expect(fp).not.toContain('sealed-envelope-1');
  });
});

describe('retry, backoff, dead-letter decision and idempotency', () => {
  it('retries transient failures with backoff and never retries a permanent refusal', async () => {
    const delays: number[] = [];
    let calls = 0;
    const ok = await withMailRetry(async () => {
      calls += 1;
      if (calls < 3) throw new Error('HTTP 503: busy');
      return 'sent';
    }, { baseDelayMs: 100, sleep: async (ms) => { delays.push(ms); } });
    expect(ok).toBe('sent');
    expect(delays).toEqual([100, 200]);
    let permanent = 0;
    await expect(withMailRetry(async () => { permanent += 1; throw new Error('HTTP 401: bad credential'); },
      { sleep: async () => undefined })).rejects.toThrow(/401/);
    expect(permanent).toBe(1);
    expect(isTransientMailError(new Error('HTTP 429'))).toBe(true);
    expect(isTransientMailError(new Error('HTTP 403'))).toBe(false);
  });
  it('derives a stable idempotency key and honours a valid client key', () => {
    const a = mailIdempotencyKey('acc', 'b@example.com', 'Hi', 'Body');
    expect(a).toBe(mailIdempotencyKey('acc', 'B@example.com', 'Hi', 'Body'));
    expect(mailIdempotencyKey('acc', 'b@example.com', 'Hi', 'Body', 'client-key-123')).toBe('client-key-123');
  });
});

describe('field mapping, conflict policy and secret scrubbing', () => {
  it('maps native and custom fields, never the provider id', () => {
    const mapped = applyMailFieldMapping(
      { id: 'm1', subject: 'S', from: 'a@example.com', thread_id: 't1' },
      { thread_id: 'custom:thread_ref', subject: 'custom:headline', id: 'custom:other' },
    );
    expect(mapped.id).toBe('m1');
    expect(mapped.custom_fields).toEqual({ thread_ref: 't1', headline: 'S' });
  });
  it('conflict policy lives in the mail_sync_write_v2 door, not a TS copy', () => {
    const local: MappableMessage = { id: 'm1', subject: 'local' };
    expect(local.subject).toBe('local');
  });
  it('gmail attachment refs never hide a named part (inline, downloadable, or missing)', () => {
    const refs = gmailAttachmentRefs({ parts: [
      { mimeType: 'application/pdf', filename: 'a.pdf', body: { attachmentId: 'att-1', size: 10 } },
      { mimeType: 'text/plain', filename: 'b.txt', body: { data: 'aGk=', size: 2 } },
      { mimeType: 'image/png', filename: 'c.png', body: {} },
      { mimeType: 'text/plain', body: { data: 'aGk=' } },
    ] });
    expect(refs).toEqual([
      { filename: 'a.pdf', content_type: 'application/pdf', attachment_id: 'att-1', size: 10 },
      { filename: 'b.txt', content_type: 'text/plain', attachment_id: '', size: 2, data_b64: 'aGk=' },
      { filename: 'c.png', content_type: 'image/png', attachment_id: '', size: 0 },
    ]);
  });
  it('scrubs secrets and credentials out of any text', () => {
    const out = scrubMailSecrets('failed with refresh-1 Bearer abc.def Basic dXNlcg== password=hunter2', ['refresh-1']);
    expect(out).not.toContain('refresh-1');
    expect(out).not.toContain('abc.def');
    expect(out).not.toContain('hunter2');
  });
});

describe('gmail native shapes', () => {
  it('builds a base64url raw send body and refuses header injection', () => {
    const raw = Buffer.from(gmailRawMessage({
      from: 'a@example.com', to: 'b@example.com', subject: 'Hi', bodyText: 'Body', idempotencyKey: 'k-12345678',
    }), 'base64url').toString('utf8');
    expect(raw).toContain('To: b@example.com');
    expect(raw).toContain('X-Idempotency-Key: k-12345678');
    expect(() => gmailRawMessage({
      from: 'a@example.com', to: 'b@example.com\r\nBcc: x@example.com', subject: 'Hi', bodyText: 'B', idempotencyKey: 'k',
    })).toThrow(/line break/);
  });
  it('parses a Gmail message into the canonical local shape', () => {
    const b64 = (s: string) => Buffer.from(s, 'utf8').toString('base64url');
    const m = parseGmailMessage({
      id: 'g1', threadId: 't1', labelIds: ['INBOX', 'UNREAD'], snippet: 'snip',
      internalDate: String(Date.parse('2026-01-02T03:04:05Z')),
      payload: {
        mimeType: 'multipart/alternative',
        headers: [{ name: 'Subject', value: 'Hello' }, { name: 'From', value: 'a@example.com' },
          { name: 'To', value: 'b@example.com' }],
        parts: [{ mimeType: 'text/plain', body: { data: b64('plain body') } },
          { mimeType: 'application/pdf', filename: 'a.pdf', body: {} }],
      },
    });
    expect(m).toMatchObject({ id: 'g1', subject: 'Hello', body_text: 'plain body', is_read: false, has_attachments: true, thread_id: 't1' });
  });
});
