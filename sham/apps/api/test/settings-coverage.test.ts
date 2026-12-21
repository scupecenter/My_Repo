import { describe, expect, it } from 'vitest';
import { SettingsCoverageController, parseBackendDoor } from '../src/settings/settings-coverage.controller';

/** Report2 F5: the registry write door accepts one complete row and nothing else. */
describe('backend door registration input', () => {
  it('normalises a complete row and keeps an empty UI route as no-UI', () => {
    expect(parseBackendDoor({ door: ' delivery_retry ', kind: 'sql', ui_route: '', label_en: 'Delivery retry', label_ar: 'إعادة محاولة التسليم', reason: 'Report2 F5 registry' }))
      .toEqual({ door: 'delivery_retry', kind: 'sql', ui_route: null, label_en: 'Delivery retry', label_ar: 'إعادة محاولة التسليم', reason: 'Report2 F5 registry' });
  });
  it('rejects an off-site UI route, an unknown kind and a missing reason', () => {
    expect(() => parseBackendDoor({ door: 'x', kind: 'api', ui_route: 'https://example.invalid', label_en: 'X', label_ar: 'س', reason: 'why' })).toThrow();
    expect(() => parseBackendDoor({ door: 'x', kind: 'other', ui_route: '/settings', label_en: 'X', label_ar: 'س', reason: 'why' })).toThrow();
    expect(() => parseBackendDoor({ door: 'x', kind: 'api', ui_route: '/settings', label_en: 'X', label_ar: 'س', reason: '' })).toThrow();
  });
});

/** Instinct notes: the coverage routes require a session, refuse tokens/guests, and are rate limited per user. */
describe('settings coverage rate limit + auth', () => {
  const calls: string[] = [];
  const adminAccess = { requireAdmin: async (m: string, a: string) => { calls.push(`${m}.${a}`); } } as never;
  const denyAccess = { requireAdmin: async () => { throw new Error('action_forbidden'); } } as never;
  const auth = { user: { id: 'u1' }, state: { guest: null }, apiToken: undefined } as never;
  const coverageRows = [{ switches: { items: [] }, settings: { total: 0, sql_only: 0, items: [] }, backend: { total: 0, without_ui: 0, items: [] } }];
  const doorBody = { door: 'delivery_retry', kind: 'sql', ui_route: '', label_en: 'Delivery retry', label_ar: 'إعادة محاولة التسليم', reason: 'Report2 F5 registry' };

  it('rate-limits the coverage read per user before calling the definer doors', async () => {
    const hits: string[] = [];
    const limiter = { hit: async (k: string) => { hits.push(k); return 0; } } as never;
    const db = { tx: { $queryRaw: async () => coverageRows } } as never;
    const c = new SettingsCoverageController(db, limiter, adminAccess);
    const out = await c.coverage(auth);
    expect(hits).toEqual(['settings-coverage:user:u1']);
    expect(out.switches).toEqual({ items: [] });
  });

  it('rate-limits the backend-doors write per user', async () => {
    const hits: string[] = [];
    const limiter = { hit: async (k: string) => { hits.push(k); return 0; } } as never;
    const db = { tx: { $queryRaw: async () => [{ j: { total: 1, without_ui: 0, items: [] } }] } } as never;
    const c = new SettingsCoverageController(db, limiter, adminAccess);
    await c.registerBackendDoor(auth, doorBody);
    expect(hits).toEqual(['settings-coverage:backend-doors:user:u1']);
  });

  it('refuses a personal API token on the write without hitting the limiter or the door', async () => {
    const hits: string[] = [];
    const limiter = { hit: async (k: string) => { hits.push(k); return 0; } } as never;
    let dbCalls = 0;
    const db = { tx: { $queryRaw: async () => { dbCalls += 1; return []; } } } as never;
    const c = new SettingsCoverageController(db, limiter, adminAccess);
    const tokenAuth = { user: { id: 'u1' }, state: { guest: null }, apiToken: { id: 't1', scopes: [] } } as never;
    await expect(c.registerBackendDoor(tokenAuth, doorBody)).rejects.toThrow();
    expect(hits).toEqual([]);
    expect(dbCalls).toBe(0);
  });

  it('refuses a signed-in non-admin on both routes before the limiter or any door runs', async () => {
    const hits: string[] = [];
    const limiter = { hit: async (k: string) => { hits.push(k); return 0; } } as never;
    let dbCalls = 0;
    const db = { tx: { $queryRaw: async () => { dbCalls += 1; return []; } } } as never;
    const c = new SettingsCoverageController(db, limiter, denyAccess);
    await expect(c.coverage(auth)).rejects.toThrow('action_forbidden');
    await expect(c.registerBackendDoor(auth, doorBody)).rejects.toThrow('action_forbidden');
    expect(hits).toEqual([]);
    expect(dbCalls).toBe(0);
  });

  it('asks admin.settings view for the read and admin.settings edit for the write', async () => {
    calls.length = 0;
    const limiter = { hit: async () => 0 } as never;
    const db = { tx: { $queryRaw: async () => coverageRows } } as never;
    const c = new SettingsCoverageController(db, limiter, adminAccess);
    await c.coverage(auth);
    await c.registerBackendDoor(auth, doorBody);
    expect(calls).toEqual(['admin.settings.view', 'admin.settings.edit']);
  });
});
