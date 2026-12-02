import { describe, expect, it } from 'vitest';
import { api, ApiError } from '@/api/client';
import { signIn } from '@/test/utils';

/** G-13 (contract 0.15.3610): off by default, nothing derived while off, a change needs the version and a reason, the counters are read only. */
const errCode = async (p: Promise<unknown>) => p.then(() => null, (e: ApiError) => `${e.status}:${e.code}`);

describe('warranty start on PAC', () => {
  it('is off by default, with the default tasks, and derives nothing', async () => {
    await signIn('admin');
    const s = await api.get<{ enabled: boolean; lead_days: number; tasks: Record<string, { pac: string; fac: string | null }> }>('/settings/warranty-pac-auto');
    expect(s.enabled).toBe(false);
    expect(s.tasks.SiteDlp?.pac).toBe('B13');
    expect(s.tasks.Equipment?.pac).toBe('D16');
    const c = await api.get<{ enabled: boolean; items: unknown[] }>('/warranty-dlp/pac-counters');
    expect(c).toMatchObject({ enabled: false, items: [] });
  }, 30_000);

  it('needs a valid body, the version and a reason to save', async () => {
    await signIn('admin');
    const cur = await api.get<{ version: number }>('/settings/warranty-pac-auto');
    const ok = { enabled: false, lead_days: 45, tasks: { SiteDlp: { pac: 'B13', fac: 'B15' } } };
    expect(await errCode(api.put('/settings/warranty-pac-auto', { version: cur.version, body: { ...ok, reason: 'x' } }))).toMatch(/^422:/);
    expect(await errCode(api.put('/settings/warranty-pac-auto', { version: cur.version, body: { ...ok, tasks: { Nope: { pac: 'B13' } }, reason: 'unknown kind' } }))).toMatch(/^422:/);
    expect(await errCode(api.put('/settings/warranty-pac-auto', { version: cur.version, body: { ...ok, tasks: { SiteDlp: { pac: 'ZZZ' } }, reason: 'unknown task' } }))).toMatch(/^422:/);
    const saved = await api.put<{ lead_days: number; version: number }>('/settings/warranty-pac-auto', { version: cur.version, body: { ...ok, reason: 'try 45 days' } });
    expect(saved.lead_days).toBe(45);
    expect(await errCode(api.put('/settings/warranty-pac-auto', { version: cur.version, body: { ...ok, reason: 'stale version' } }))).toBe('412:precondition_failed');
    await api.put('/settings/warranty-pac-auto', { version: saved.version, body: { enabled: false, lead_days: 30, tasks: { SiteDlp: { pac: 'B13', fac: 'B15' }, Equipment: { pac: 'D16', fac: 'D18' } }, reason: 'back to the default' } });
  }, 30_000);
});
