import assert from 'node:assert/strict';
import { test } from 'node:test';
import { resolveConnectMobileSettings } from './settings.js';
import { connectE2eSession } from './shell.js';

test('shell connect session consumes the E2E client for an active session only', async () => {
  const seen: string[] = [];
  const deps = {
    settings: () => resolveConnectMobileSettings({ enabled: true }),
    accessToken: async () => 'session-token',
    transport: async (req: { method: string; path: string }) => {
      seen.push(`${req.method} ${req.path}`);
      return { status: 200, body: { ok: true } };
    },
    sleep: async () => undefined,
  };
  assert.equal(connectE2eSession({ kind: 'signedOut' }, deps), null);
  const session = connectE2eSession(
    { kind: 'active', deviceId: 'd1', userId: 'u1' }, deps);
  if (!session) throw new Error('session expected');
  assert.equal(session.screen, 'connect');
  await session.identity();
  await session.reply('t1', 'ciphertext', 1);
  assert.deepEqual(seen, [
    'GET /messages/e2e/identity',
    'POST /messages/threads/t1/e2e/replies',
  ]);
  assert.equal(session.payloadRefused({ private_key: 'x' }), true);
  assert.equal(session.retryPolicy(1, 503).willRetry, true);
  assert.equal(session.deliveryLog().length, 2);
});
