import { describe, expect, it } from 'vitest';
import { api, ApiError } from '@/api/client';
import { signIn } from '@/test/utils';

/** Warehouse inbound P2 (contract 0.15.3250): packs and pallets are on by default, the type list can be empty, a change needs the version and a reason. */
const errCode = async (p: Promise<unknown>) => p.then(() => null, (e: ApiError) => `${e.status}:${e.code}`);

describe('warehouse packing settings', () => {
  it('is on by default with retro serials allowed and no shipments yet', async () => {
    await signIn('pm');
    const s = await api.get<{ enabled: boolean; retro_serials: boolean; pallet_types: string[] }>('/warehouse/inbound/packing-settings');
    expect(s.enabled).toBe(true);
    expect(s.retro_serials).toBe(true);
    expect(s.pallet_types.length).toBeGreaterThan(0);
    expect((await api.get<{ items: unknown[] }>('/warehouse/inbound/shipments')).items).toEqual([]);
  }, 30_000);

  it('needs the version and a reason to save', async () => {
    await signIn('admin');
    const cur = await api.get<{ version: number }>('/warehouse/inbound/packing-settings');
    expect(await errCode(api.put('/warehouse/inbound/packing-settings', { version: cur.version, body: { enabled: true, retro_serials: true, pallet_types: [], reason: 'x' } }))).toMatch(/^422:/);
    const saved = await api.put<{ pallet_types: string[]; version: number }>('/warehouse/inbound/packing-settings', { version: cur.version, body: { enabled: true, retro_serials: true, pallet_types: ['Crate'], reason: 'one type only' } });
    expect(saved.pallet_types).toEqual(['Crate']);
    expect(await errCode(api.put('/warehouse/inbound/packing-settings', { version: cur.version, body: { enabled: true, retro_serials: true, pallet_types: [], reason: 'stale version' } }))).toBe('412:precondition_failed');
    await api.put('/warehouse/inbound/packing-settings', { version: saved.version, body: { enabled: true, retro_serials: true, pallet_types: ['Wooden', 'Plastic', 'Metal', 'Carton'], reason: 'back to the default' } });
  }, 30_000);
});
