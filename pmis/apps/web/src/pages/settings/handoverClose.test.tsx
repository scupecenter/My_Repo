import { describe, expect, it } from 'vitest';
import { api, ApiError } from '@/api/client';
import { signIn } from '@/test/utils';

/** G-16 (contract 0.15.8064): off by default, nothing derived while off, a change needs the version and a reason. */
const errCode = async (p: Promise<unknown>) => p.then(() => null, (e: ApiError) => `${e.status}:${e.code}`);

describe('stock follows handover', () => {
  it('is off by default and derives nothing', async () => {
    await signIn('admin');
    const s = await api.get<{ enabled: boolean; task: string; tolerance: number }>('/settings/warehouse-handover-close');
    expect(s).toMatchObject({ enabled: false, task: 'D17', tolerance: 0 });
    expect(await api.get('/warehouse/handover-close')).toMatchObject({ enabled: false, items: [] });
  }, 30_000);

  it('needs a valid body, the version and a reason to save', async () => {
    await signIn('admin');
    const cur = await api.get<{ version: number }>('/settings/warehouse-handover-close');
    const ok = { enabled: false, task: 'D17', tolerance: 2 };
    expect(await errCode(api.put('/settings/warehouse-handover-close', { version: cur.version, body: { ...ok, reason: 'x' } }))).toMatch(/^422:/);
    expect(await errCode(api.put('/settings/warehouse-handover-close', { version: cur.version, body: { ...ok, task: 'ZZZ', reason: 'unknown task' } }))).toMatch(/^422:/);
    const saved = await api.put<{ tolerance: number; version: number }>('/settings/warehouse-handover-close', { version: cur.version, body: { ...ok, reason: 'try a tolerance' } });
    expect(saved.tolerance).toBe(2);
    expect(await errCode(api.put('/settings/warehouse-handover-close', { version: cur.version, body: { ...ok, reason: 'stale version' } }))).toBe('412:precondition_failed');
    await api.put('/settings/warehouse-handover-close', { version: saved.version, body: { enabled: false, task: 'D17', tolerance: 0, reason: 'back to the default' } });
  }, 30_000);
});
