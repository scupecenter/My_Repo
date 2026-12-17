import { describe, expect, it } from 'vitest';
import { maySync, wipeRevokedDevice } from './device-revocation.js';

describe('device revocation (trust item 20)', () => {
  it('wipes the sealed briefcase and queue and reports the wipe', async () => {
    const store = new Map([['cm.briefcase.a', 'x'], ['cm.briefcase.index', 'y'], ['cm.queue.1', 'z'], ['other', 'keep']]);
    const backend = {
      keys: async (p: string) => [...store.keys()].filter((k) => k.startsWith(p)),
      remove: async (k: string) => { store.delete(k); },
    };
    let reported: unknown = null;
    const r = await wipeRevokedDevice(backend, 'dev-1', async (rep) => { reported = rep; });
    expect(r).toMatchObject({ device_id: 'dev-1', wiped_entries: 2, wiped_actions: 1 });
    expect(reported).toEqual(r);
    expect([...store.keys()]).toEqual(['other']);
    expect(maySync(['dev-1'], 'dev-1')).toBe(false);
    expect(maySync(['dev-1'], 'dev-2')).toBe(true);
  });
});
