import { describe, expect, it } from 'vitest';
import { WarehouseLotsService } from '../src/warehouse/warehouse-lots.service';

/** Item 7 (migration 1510): the first-expiry-first suggestion covers a quantity from the lots in the order the database lists them, and reports what it cannot cover. */
/** Item 7 (migration 3822): the first-expiry-first suggestion covers a quantity from the lots in the order the database lists them, and reports what it cannot cover. */
const ITEM = '11111111-1111-4111-8111-111111111111';
const lots = [
  { item_id: ITEM, item_code: 'A', item_name: 'A', uom: 'pcs', lot_no: 'OLD', expiry_date: '2026-12-20', on_hand: 10, reserved: 0 },
  { item_id: ITEM, item_code: 'A', item_name: 'A', uom: 'pcs', lot_no: 'NEW', expiry_date: '2027-06-01', on_hand: 40, reserved: 35 },
  { item_id: ITEM, item_code: 'A', item_name: 'A', uom: 'pcs', lot_no: 'NODATE', expiry_date: null, on_hand: 3, reserved: 0 },
];
const make = (enabled: boolean) => {
  const db = { tx: { $queryRaw: async (sql: { sql?: string; strings?: string[] }) => (String(sql.sql ?? sql.strings?.join('?')).includes('wh_lots_state') ? [{ r: { enabled, version: 1, can_edit: false } }] : lots) } };
  const access = { requireRegions: async () => null };
  return new WarehouseLotsService(db as never, access as never, {} as never);
};

describe('warehouse lots suggestion', () => {
  it('takes the oldest expiry first, uses only what is available, and reports the shortfall', async () => {
    const r = await make(true).suggest({ item_id: ITEM, qty: '14' });
    expect(r.allocations).toEqual([{ lot_no: 'OLD', expiry_date: '2026-12-20', qty: 10 }, { lot_no: 'NEW', expiry_date: '2027-06-01', qty: 4 }]);
    expect(r.short).toBe(0);
    const s = await make(true).suggest({ item_id: ITEM, qty: '30' });
    expect(s.allocations.map((a) => a.lot_no)).toEqual(['OLD', 'NEW', 'NODATE']);
    expect(s.short).toBe(12);
  });
  it('lists nothing while the option is off and rejects a bad quantity', async () => {
    const r = await make(false).suggest({ item_id: ITEM, qty: '5' });
    expect(r).toEqual({ enabled: false, allocations: [], short: 5 });
    await expect(make(true).suggest({ item_id: ITEM, qty: '0' })).rejects.toBeTruthy();
    await expect(make(true).suggest({ qty: '1' })).rejects.toBeTruthy();
  });
});
