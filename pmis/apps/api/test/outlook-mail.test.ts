import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config/config';
import { buildSendMail, GraphError, OutlookMail } from '../src/mail/outlook';
import { TEST_CONTEXT_KEY } from './global-setup';
import { TEST_FILE_ENC_KEY, TEST_TOTP_ENC_KEY } from './helpers';

/**
 * Outbound mail through Microsoft 365 (AH-52): the Graph sendMail client against a fake Microsoft sign-in + Graph on the loopback interface.
 * No database: the client, the payload and the env settings are all exercised without one.
 */
const SECRET = 'outlook-test-secret-9f3a';
const BASE_ENV = {
  NODE_ENV: 'test', DATABASE_URL: 'postgresql://x@127.0.0.1/x', LOG_HMAC_KEY: 'test-only-hmac-key-0123456789abcdef', TOTP_ENC_KEY: TEST_TOTP_ENC_KEY, FILE_ENC_KEY: TEST_FILE_ENC_KEY, PMIS_CONTEXT_KEY: TEST_CONTEXT_KEY,
};
const OUTLOOK_ENV = {
  MAIL_PROVIDER: 'outlook', OUTLOOK_TENANT_ID: 'tenant-1234', OUTLOOK_CLIENT_ID: 'client-5678', OUTLOOK_CLIENT_SECRET: SECRET,
  OUTLOOK_SENDER: 'GSDN Workspace <pmis@aljeel.test>',
};

interface SeenSend { auth: string | undefined; body: Record<string, unknown> }
let server: Server;
let base: string;
let tokenHits = 0;
let tokenStatus = 200;
let sendStatus = 202;
let seen: SeenSend[] = [];
let tokenBody: Record<string, string> = {};

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve) => {
    let s = '';
    req.on('data', (d: Buffer) => { s += d.toString('utf8'); });
    req.on('end', () => resolve(s));
  });
}

beforeAll(async () => {
  server = createServer(async (req, res: ServerResponse) => {
    const url = req.url ?? '';
    if (req.method === 'POST' && url.endsWith('/oauth2/v2.0/token')) {
      tokenHits++;
      tokenBody = Object.fromEntries(new URLSearchParams(await readBody(req)));
      res.writeHead(tokenStatus, { 'content-type': 'application/json' });
      res.end(tokenStatus === 200
        ? JSON.stringify({ token_type: 'Bearer', expires_in: 3600, access_token: 'tok-1' })
        : JSON.stringify({ error: 'invalid_client', error_description: 'bad credentials' }));
      return;
    }
    if (req.method === 'POST' && url.includes('/v1.0/users/') && url.endsWith('/sendMail')) {
      seen.push({ auth: req.headers.authorization, body: JSON.parse(await readBody(req)) as Record<string, unknown> });
      res.writeHead(sendStatus, { 'content-type': 'application/json' });
      res.end(sendStatus === 202 ? '' : JSON.stringify({ error: { code: 'Error', message: 'refused' } }));
      return;
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const a = server.address();
  base = `http://127.0.0.1:${typeof a === 'object' && a ? a.port : 0}`;
});
afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

const client = () => new OutlookMail(
  { tenantId: 'tenant-1234', clientId: 'client-5678', clientSecret: SECRET, sender: 'pmis@aljeel.test', timeoutMs: 5000 },
  fetch,
  { loginBase: base, graphBase: base },
);

describe('Outlook settings from the environment', () => {
  it('reads the tenant, client, sender and provider with MAIL_PROVIDER=outlook', () => {
    const c = loadConfig({ ...BASE_ENV, ...OUTLOOK_ENV });
    expect(c.mail).toMatchObject({ enabled: true, provider: 'outlook', fromAddress: 'pmis@aljeel.test', fromHeader: 'GSDN Workspace <pmis@aljeel.test>' });
    expect(c.mail?.outlook).toMatchObject({ tenantId: 'tenant-1234', clientId: 'client-5678', sender: 'pmis@aljeel.test' });
  });

  it('refuses a half configuration with one readable error naming the missing setting', () => {
    expect(() => loadConfig({ ...BASE_ENV, MAIL_PROVIDER: 'outlook' })).toThrow(/OUTLOOK_TENANT_ID/);
    expect(() => loadConfig({ ...BASE_ENV, ...OUTLOOK_ENV, OUTLOOK_CLIENT_SECRET: '' })).toThrow(/OUTLOOK_CLIENT_SECRET/);
    expect(() => loadConfig({ ...BASE_ENV, ...OUTLOOK_ENV, OUTLOOK_SENDER: 'not-an-address' })).toThrow(/OUTLOOK_SENDER/);
    expect(() => loadConfig({ ...BASE_ENV, MAIL_PROVIDER: 'outlook', OUTLOOK_TENANT_ID: 't', OUTLOOK_CLIENT_ID: 'c', OUTLOOK_CLIENT_SECRET: 's' })).toThrow(/OUTLOOK_SENDER/);
  });

  it('keeps SMTP the default: MAIL_PROVIDER=smtp with no relay stays off', () => {
    expect(loadConfig({ ...BASE_ENV, MAIL_PROVIDER: 'smtp' }).mail).toMatchObject({ enabled: false, provider: 'smtp' });
    expect(loadConfig({ ...BASE_ENV }).mail?.provider).toBe('smtp');
  });
});

describe('the Graph sendMail client', () => {
  it('builds the sendMail payload: subject, text body, recipient and the X-PMIS-Kind header', () => {
    const b = buildSendMail({ to: 'a@example.test', subject: 'رسالة اختبار', text: 'سطر أول\nسطر ثان', kind: 'mail.test' });
    expect(b).toEqual({
      message: {
        subject: 'رسالة اختبار',
        body: { contentType: 'Text', content: 'سطر أول\nسطر ثان' },
        toRecipients: [{ emailAddress: { address: 'a@example.test' } }],
        internetMessageHeaders: [{ name: 'X-PMIS-Kind', value: 'mail.test' }],
      },
      saveToSentItems: false,
    });
    expect(buildSendMail({ to: 'a@example.test', subject: 'x', text: 'y' }).message).not.toHaveProperty('internetMessageHeaders');
    expect(() => buildSendMail({ to: 'not-an-address', subject: 'x', text: 'y' })).toThrow(GraphError);
  });

  it('fetches the token once, reuses it, and sends as the configured mailbox', async () => {
    tokenHits = 0; sendStatus = 202; seen = [];
    const m = client();
    await expect(m.send({ to: 'reader@example.test', subject: 'Hello', text: 'body', kind: 'mail.test' })).resolves.toEqual({ messageId: null });
    await expect(m.send({ to: 'second@example.test', subject: 'Hello 2', text: 'body 2' })).resolves.toEqual({ messageId: null });
    expect(tokenHits).toBe(1);
    expect(tokenBody).toMatchObject({ client_id: 'client-5678', scope: 'https://graph.microsoft.com/.default', grant_type: 'client_credentials' });
    expect(tokenBody.client_secret).toBe(SECRET);
    expect(seen).toHaveLength(2);
    expect(seen[0]?.auth).toBe('Bearer tok-1');
    const msg = (seen[0]?.body.message ?? {}) as Record<string, unknown>;
    expect(msg.subject).toBe('Hello');
    expect((msg.body as Record<string, unknown>).content).toBe('body');
    expect(msg.toRecipients).toEqual([{ emailAddress: { address: 'reader@example.test' } }]);
  });

  it('a refused token is permanent and never quotes the secret', async () => {
    tokenStatus = 401;
    const m = client();
    let caught: unknown;
    try {
      await m.send({ to: 'a@example.test', subject: 'x', text: 'y' });
    } catch (e) {
      caught = e;
    } finally {
      tokenStatus = 200;
    }
    expect(caught).toBeInstanceOf(GraphError);
    expect((caught as GraphError).permanent).toBe(true);
    expect((caught as GraphError).code).toBe(401);
    expect((caught as Error).message).not.toContain(SECRET);
  });

  it('a 4xx refusal of the mail is permanent; a 429 or 5xx is retried', async () => {
    sendStatus = 400;
    await expect(client().send({ to: 'a@example.test', subject: 'x', text: 'y' })).rejects.toMatchObject({ permanent: true, code: 400 });
    sendStatus = 429;
    await expect(client().send({ to: 'a@example.test', subject: 'x', text: 'y' })).rejects.toMatchObject({ permanent: false, code: 429 });
    sendStatus = 500;
    await expect(client().send({ to: 'a@example.test', subject: 'x', text: 'y' })).rejects.toMatchObject({ permanent: false, code: 500 });
    sendStatus = 202;
  });

  it('an unreachable Graph is transient, never a raw fetch error', async () => {
    const down = new OutlookMail(
      { tenantId: 't', clientId: 'c', clientSecret: SECRET, sender: 'pmis@aljeel.test', timeoutMs: 1000 },
      fetch,
      { loginBase: 'http://127.0.0.1:1', graphBase: 'http://127.0.0.1:1' },
    );
    await expect(down.send({ to: 'a@example.test', subject: 'x', text: 'y' })).rejects.toMatchObject({ permanent: false });
    await expect(down.send({ to: 'a@example.test', subject: 'x', text: 'y' })).rejects.toBeInstanceOf(GraphError);
  });
});
