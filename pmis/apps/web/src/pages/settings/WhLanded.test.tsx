import { describe, expect, it } from 'vitest';
import { api, ApiError } from '@/api/client';
import { signIn } from '@/test/utils';

/** Warehouse landed cost (contract 0.15.3580): off by default, a change needs the version and a reason, costs are refused while off. */
const errCode = async (p: Promise<unknown>) => p.then(() => null, (e: ApiError) => `${e.status}:${e.code}`);

describe('warehouse landed cost settings', () => {
  it('is off by default and allocates by value', async () => {
    await signIn('pm');
    const s = await api.get<{ enabled: boolean; method: string; kinds: string[]; currency: string }>('/warehouse/inbound/landed-cost-settings');
    expect(s.enabled).toBe(false);
    expect((s as { post_valuation?: boolean }).post_valuation).toBe(false);
    expect(s.method).toBe('value');
    expect(s.kinds).toContain('freight');
  }, 30_000);

  it('needs a valid body, the version and a reason', async () => {
    await signIn('admin');
    const cur = await api.get<{ version: number }>('/warehouse/inbound/landed-cost-settings');
    const ok = { enabled: false, method: 'qty', kinds: ['freight'], currency: 'LYD', post_valuation: false };
    expect(await errCode(api.put('/warehouse/inbound/landed-cost-settings', { version: cur.version, body: { ...ok, reason: 'x' } }))).toMatch(/^422:/);
    expect(await errCode(api.put('/warehouse/inbound/landed-cost-settings', { version: cur.version, body: { ...ok, method: 'size', reason: 'bad method' } }))).toMatch(/^422:/);
    const saved = await api.put<{ method: string; version: number }>('/warehouse/inbound/landed-cost-settings', { version: cur.version, body: { ...ok, reason: 'try the quantity method' } });
    expect(saved.method).toBe('qty');
    expect(await errCode(api.put('/warehouse/inbound/landed-cost-settings', { version: cur.version, body: { ...ok, reason: 'stale version' } }))).toBe('412:precondition_failed');
    await api.put('/warehouse/inbound/landed-cost-settings', { version: saved.version, body: { ...ok, method: 'value', kinds: ['freight', 'customs', 'insurance', 'other'], reason: 'back to the default' } });
  }, 30_000);

  it('refuses cost lines while the switch is off', async () => {
    await signIn('admin');
    expect(await errCode(api.put('/warehouse/inbound/shipments/00000000-0000-0000-0000-000000000001/costs', { body: { items: [], reason: 'switched off' } }))).toMatch(/^4\d\d:/);
  }, 30_000);
});
