import { describe, expect, it } from 'vitest';
import { spareAllocationErrors, spareBelowReorder, spareReconciliation } from '../src/warehouse/spare-parts.rules';

/** 999730: spare parts inside Warehouse — contract allocation, reorder, reconciliation. */
describe('spare part contract allocation', () => {
  it('accepts a spare with an allocated quantity under a named contract', () => {
    expect(spareAllocationErrors({ is_spare: true, contract_allocation_qty: 40, contract_ref: 'CT-2026-7' })).toEqual([]);
    expect(spareAllocationErrors({ is_spare: true })).toEqual([]);
    expect(spareAllocationErrors({})).toEqual([]);
  });

  it('negative: refuses a contract allocation on a non-spare item', () => {
    const errors = spareAllocationErrors({ is_spare: false, contract_allocation_qty: 10, contract_ref: 'CT-1' });
    expect(errors.map((e) => e.path)).toContain('/is_spare');
    // unmarking a spare while its allocation remains is the same refusal
    expect(spareAllocationErrors({ is_spare: false, contract_ref: 'CT-1' }).map((e) => e.path)).toContain('/is_spare');
  });

  it('negative: refuses an allocation without a contract, and a negative allocation', () => {
    expect(spareAllocationErrors({ is_spare: true, contract_allocation_qty: 5 }).map((e) => e.path)).toContain('/contract_ref');
    expect(spareAllocationErrors({ is_spare: true, contract_allocation_qty: 5, contract_ref: '  ' }).map((e) => e.path)).toContain('/contract_ref');
    expect(spareAllocationErrors({ is_spare: true, contract_allocation_qty: -1, contract_ref: 'CT-1' }).map((e) => e.path)).toContain('/contract_allocation_qty');
  });
});

describe('spare part material reconciliation', () => {
  it('remaining = issued - installed - returned, balanced at zero', () => {
    expect(spareReconciliation(100, 80, 20)).toEqual({ remaining: 0, status: 'balanced' });
    expect(spareReconciliation(100, 70, 20)).toEqual({ remaining: 10, status: 'remaining_on_site' });
    expect(spareReconciliation(0, 0, 0)).toEqual({ remaining: 0, status: 'balanced' });
  });

  it('negative: installed beyond issued minus returned is over_installed, never balanced', () => {
    expect(spareReconciliation(50, 60, 0)).toEqual({ remaining: -10, status: 'over_installed' });
    expect(spareReconciliation(50, 40, 20)).toEqual({ remaining: -10, status: 'over_installed' });
  });

  it('negative: unknown installed is never reported as a balanced zero', () => {
    expect(spareReconciliation(100, null, 20)).toEqual({ remaining: null, status: 'installed_unknown' });
  });

  it('reorder uses the existing limit against available stock', () => {
    expect(spareBelowReorder(5, 5)).toBe(true);
    expect(spareBelowReorder(4, 5)).toBe(true);
    expect(spareBelowReorder(6, 5)).toBe(false);
    expect(spareBelowReorder(0, null)).toBe(false);
  });
});
