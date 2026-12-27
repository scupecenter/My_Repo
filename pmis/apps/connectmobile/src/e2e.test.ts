import assert from 'node:assert/strict';
import { test } from 'node:test';
import { resolveConnectMobileSettings } from './settings.js';
import { ConnectE2eClient, E2eClientError, payloadCarriesSecret, type E2eTransport } from './e2e.js';

const ON = resolveConnectMobileSettings({ enabled: true });

function fake(handler: (path: string) => { status: number; body: unknown }, settings = ON) {
  const seen: { method: string; path: string; body: unknown }[] = [];
  const transport: E2eTransport = async (req) => {
    seen.push({ method: req.method, path: req.path, body: req.body });
    return handler(req.path);
  };
  const client = new ConnectE2eClient({
    settings: () => settings,
    accessToken: async () => 'session-token',
    transport,
    sleep: async () => undefined,
  });
  return { client, seen };
}

test('e2e client: identity, device and reply are wired to the 9631 endpoints, public material only', async () => {
  const { client, seen } = fake((path) =>
    path.endsWith('/identity') ? { status: 201, body: { has_identity: true } }
      : path.endsWith('/devices') ? { status: 201, body: { id: 'd1' } }
        : { status: 201, body: { id: 't1' } });
  await client.createIdentity('pubkey');
  await client.registerDevice('devpub', 'signpub', 'cert');
  await client.reply('t1', 'ciphertext', 1);
  assert.deepEqual(seen.map((s) => `${s.method} ${s.path}`), [
    'POST /messages/e2e/identity',
    'POST /messages/e2e/devices',
    'POST /messages/threads/t1/e2e/replies',
  ]);
  assert.deepEqual(seen[0]!.body, { identity_public_key: 'pubkey' });
});

test('e2e client: a secret field anywhere in a payload is refused before it leaves', async () => {
  assert.equal(payloadCarriesSecret({ envelopes: { d1: { wrapped: 'x' } } }), false);
  assert.equal(payloadCarriesSecret({ private_key: 'x' }), true);
  assert.equal(payloadCarriesSecret({ nested: [{ recovery_code: 'x' }] }), true);
  const { client, seen } = fake(() => ({ status: 200, body: {} }));
  await assert.rejects(
    client.distributeKeys('t1', 1, { d1: { private_key: 'leak' } }),
    (e: unknown) => e instanceof E2eClientError && e.reason === 'secret_in_payload');
  assert.equal(seen.length, 0);
});

test('e2e client: transient failures retry then dead-letter; the log carries zero secrets', async () => {
  const { client, seen } = fake(() => ({ status: 503, body: {} }));
  await assert.rejects(client.identity(), (e: unknown) => e instanceof E2eClientError && e.status === 503);
  assert.equal(seen.length, 3);
  const log = client.deliveryLog();
  assert.deepEqual(log.map((l) => l.outcome), ['retry', 'retry', 'dead_letter']);
  assert.equal(JSON.stringify(log).includes('session-token'), false);
});

test('e2e client: off/killed gates and a 403 (server switch off) are never retried', async () => {
  const off = fake(() => ({ status: 200, body: {} }), resolveConnectMobileSettings(null));
  await assert.rejects(off.client.identity(), (e: unknown) => e instanceof E2eClientError);
  assert.equal(off.seen.length, 0);
  const { client, seen } = fake(() => ({ status: 403, body: {} }));
  await assert.rejects(client.identity(), (e: unknown) => e instanceof E2eClientError && e.status === 403);
  assert.equal(seen.length, 1);
});

test('e2e client: settings, backup restore, start and upgrade are wired to their endpoints', async () => {
  const { client, seen } = fake(() => ({ status: 200, body: {} }));
  await client.e2eSettings();
  await client.recoveryBackup();
  await client.startThread('t1', 'u2', 'Secret', 'ciphertext', { d1: { epk: 'e', nonce: 'n', wrapped: 'w' } });
  await client.upgradeThread('t1');
  assert.deepEqual(seen.map((s) => `${s.method} ${s.path}`), [
    'GET /settings/connect-e2e',
    'GET /messages/e2e/identity/backup',
    'POST /messages/threads/e2e',
    'POST /messages/threads/t1/e2e/upgrade',
  ]);
  assert.deepEqual(seen[2]!.body, {
    thread_id: 't1', to_user_id: 'u2', subject: 'Secret', ciphertext: 'ciphertext', key_version: 1,
    envelopes: { d1: { epk: 'e', nonce: 'n', wrapped: 'w' } },
  });
});

test('e2e client: concurrent directory reads dedupe to one request', async () => {
  const { client, seen } = fake(() => ({ status: 200, body: { users: [] } }));
  await Promise.all([client.directory(['u2', 'u1']), client.directory(['u1', 'u2'])]);
  assert.equal(seen.length, 1);
  assert.equal(seen[0]!.path, '/messages/e2e/directory?user_ids=u1%2Cu2');
});
