import assert from 'node:assert/strict';
import { test } from 'node:test';
import { maySync, wipeRevokedDevice } from './device-revocation.js';

test('device revocation (trust item 20): wipes the sealed briefcase and queue and reports the wipe', async () => {
  const store = new Map([['cm.briefcase.a', 'x'], ['cm.briefcase.index', 'y'], ['cm.queue.1', 'z'], ['other', 'keep']]);
  const backend = {
    keys: async (p: string) => [...store.keys()].filter((k) => k.startsWith(p)),
    remove: async (k: string) => { store.delete(k); },
  };
  let reported: unknown = null;
  const r = await wipeRevokedDevice(backend, 'dev-1', async (rep) => { reported = rep; });
  assert.equal(r.device_id, 'dev-1');
  assert.equal(r.wiped_entries, 2);
  assert.equal(r.wiped_actions, 1);
  assert.deepEqual(reported, r);
  assert.deepEqual([...store.keys()], ['other']);
  assert.equal(maySync(['dev-1'], 'dev-1'), false);
  assert.equal(maySync(['dev-1'], 'dev-2'), true);
});
