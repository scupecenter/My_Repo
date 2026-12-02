import { describe, expect, it } from 'vitest';
import { api, ApiError } from '@/api/client';
import { signIn } from '@/test/utils';

/** Warehouse inbound P1 (contract 0.15.3240): on by default, a required list that can be empty, an audited change with the version and a reason. */
const errCode = async (p: Promise<unknown>) => p.then(() => null, (e: ApiError) => `${e.status}:${e.code}`);

describe('warehouse inbound settings', () => {
  it('is on by default with the three header fields required and an empty report', async () => {
    await signIn('pm');
    const s = await api.get<{ enabled: boolean; required: string[] }>('/warehouse/inbound/settings');
    expect(s.enabled).toBe(true);
    expect(s.required).toEqual(['shipment_no', 'invoice_no', 'bol_awb_no']);
    expect((await api.get<{ items: unknown[] }>('/warehouse/inbound/report')).items).toEqual([]);
  }, 30_000);

  it('needs the version and a reason to save, then restores the default', async () => {
    await signIn('admin');
    const cur = await api.get<{ version: number }>('/warehouse/inbound/settings');
    expect(await errCode(api.put('/warehouse/inbound/settings', { version: cur.version, body: { enabled: true, required: [], reason: 'x' } }))).toMatch(/^422:/);
    const saved = await api.put<{ required: string[]; version: number }>('/warehouse/inbound/settings', { version: cur.version, body: { enabled: true, required: ['invoice_no'], reason: 'only the invoice counts' } });
    expect(saved.required).toEqual(['invoice_no']);
    expect(await errCode(api.put('/warehouse/inbound/settings', { version: cur.version, body: { enabled: true, required: [], reason: 'stale version' } }))).toBe('412:precondition_failed');
    await api.put('/warehouse/inbound/settings', { version: saved.version, body: { enabled: true, required: ['shipment_no', 'invoice_no', 'bol_awb_no'], reason: 'back to the default' } });
  }, 30_000);
});
