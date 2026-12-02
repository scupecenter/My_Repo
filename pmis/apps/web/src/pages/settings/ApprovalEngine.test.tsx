import { describe, expect, it } from 'vitest';
import { api, ApiError } from '@/api/client';
import { signIn } from '@/test/utils';

/** ENG-23 (contract 0.15.3000): the approval engine is off by default, keeps a stage list that can be empty and refuses duplicates. */
const errCode = async (p: Promise<unknown>) => p.then(() => null, (e: ApiError) => `${e.status}:${e.code}`);

describe('approval engine settings', () => {
  it('is off by default with no stages and an empty record', async () => {
    await signIn('pm');
    const s = await api.get<{ enabled: boolean; stages: unknown[]; areas: { key: string }[] }>('/approval-engine');
    expect(s.enabled).toBe(false);
    expect(s.stages).toEqual([]);
    expect(s.areas.length).toBeGreaterThan(0);
    expect((await api.get<{ items: unknown[] }>('/approval-engine/decisions')).items).toEqual([]);
  }, 30_000);

  it('needs the version and a reason to save, then keeps the stages', async () => {
    await signIn('admin');
    const cur = await api.get<{ version: number }>('/approval-engine');
    expect(await errCode(api.put('/approval-engine', { version: cur.version, body: { enabled: true, stages: [], reason: 'x' } }))).toMatch(/^422:/);
    const stage = { area: 'snag', register_key: null, seq: 1, name_en: 'Supervisor', name_ar: '', rule: 'any_one', is_active: true };
    const saved = await api.put<{ enabled: boolean; stages: unknown[]; version: number }>('/approval-engine', { version: cur.version, body: { enabled: true, stages: [stage], reason: 'name the first level' } });
    expect(saved.enabled).toBe(true);
    expect(saved.stages).toHaveLength(1);
    expect(await errCode(api.put('/approval-engine', { version: cur.version, body: { enabled: false, stages: [], reason: 'stale version' } }))).toBe('412:precondition_failed');
    await api.put('/approval-engine', { version: saved.version, body: { enabled: false, stages: [], reason: 'back to the default' } });
  }, 30_000);
});
