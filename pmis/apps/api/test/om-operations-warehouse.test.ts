import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { workOrderErrors, workOrderSettings, WORK_ORDER_SEED } from '../src/registers/work-orders.rules';
import {
  OM_SEED, omBomErrors, omBomRequirements, omMaterialLineErrors, omReconcile,
  omReorderVerdict, omSettings, omSlaVerdict, omStockPolicyErrors, omWorkOrderErrors,
} from '../src/warehouse/om-operations.rules';

/** 999729 (O&M 5/8): PM/CM/EM dispatch + SLA, spare parts inside Warehouse, BOM/min-max/reorder. */
const root = join(__dirname, '..', '..', '..');
const read = (p: string) => readFileSync(join(root, p), 'utf8');

describe('O&M settings (rules.work_orders.om)', () => {
  it('seeds PM/CM/EM response and restore targets', () => {
    expect(OM_SEED.sla.EM).toEqual({ response_hours: 1, restore_hours: 4 });
    expect(omSettings(null)).toEqual(OM_SEED);
    expect(workOrderSettings({ work_orders: { om: { sla: { EM: { response_hours: 2, restore_hours: 8 } } } } }).om.sla.EM)
      .toEqual({ response_hours: 2, restore_hours: 8 });
  });
  it('negative: malformed or inverted SLA never opens a gate', () => {
    const s = omSettings({ work_orders: { om: { sla: { CM: { response_hours: -5, restore_hours: 1 } }, require_fault_category: 'yes' } } });
    expect(s.sla.CM.response_hours).toBe(OM_SEED.sla.CM.response_hours);
    expect(s.sla.CM.restore_hours).toBeGreaterThanOrEqual(s.sla.CM.response_hours);
    expect(s.require_fault_category).toBe(true);
  });
});

describe('PM/CM/EM dispatch and SLA', () => {
  const em = {
    om_kind: 'EM', fault_category: 'Power', priority: 'Critical', status: 'Assigned',
    reported_at: '2026-12-26T00:00:00Z', dispatch_team_ref: 'team-a', dispatched_at: '2026-12-26T00:30:00Z',
  };
  it('derives response/restore due times from the kind policy', () => {
    const v = omSlaVerdict(OM_SEED, em, Date.parse('2026-12-26T00:45:00Z'));
    expect(v).toMatchObject({ kind: 'EM', state: 'responded', response_due_at: '2026-12-26T01:00:00.000Z', restore_due_at: '2026-12-26T04:00:00.000Z', response_breached: false, restore_breached: false });
    expect(omWorkOrderErrors(OM_SEED, em)).toEqual([]);
  });
  it('flags an undispatched emergency past its restore target as breached', () => {
    const v = omSlaVerdict(OM_SEED, { ...em, status: 'Reported', dispatched_at: undefined, dispatch_team_ref: undefined },
      Date.parse('2026-12-26T05:00:00Z'));
    expect(v.state).toBe('reported');
    expect(v.response_breached).toBe(true);
    expect(v.restore_breached).toBe(true);
  });
  it('negative: invalid kind, missing fault category, PM from a breakdown, EM at low priority', () => {
    expect(omWorkOrderErrors(OM_SEED, { om_kind: 'XX', status: 'Reported' })).toContain('om_kind_invalid');
    expect(omWorkOrderErrors(OM_SEED, { om_kind: 'CM', status: 'Reported' })).toContain('fault_category_required');
    expect(omWorkOrderErrors(OM_SEED, { om_kind: 'PM', source: 'Breakdown', status: 'Reported' })).toContain('pm_source_must_be_planned');
    expect(omWorkOrderErrors(OM_SEED, { om_kind: 'EM', fault_category: 'Power', priority: 'Low', status: 'Reported' })).toContain('em_priority_too_low');
  });
  it('negative: dispatched status without team/time and out-of-order stamps are refused', () => {
    expect(omWorkOrderErrors(OM_SEED, { om_kind: 'CM', fault_category: 'RAN', status: 'InProgress' }))
      .toEqual(expect.arrayContaining(['dispatched_at_required', 'dispatch_team_required']));
    expect(omWorkOrderErrors(OM_SEED, {
      ...em, reported_at: '2026-12-26T02:00:00Z', responded_at: '2026-12-26T00:10:00Z', restored_at: '2026-12-26T00:05:00Z',
    })).toEqual(expect.arrayContaining(['dispatched_before_reported', 'responded_before_dispatched', 'restored_before_responded']));
    expect(omWorkOrderErrors(OM_SEED, { ...em, dispatched_at: '2026-02-31' })).toContain('dispatched_at_invalid');
  });
  it('legacy work orders without an O&M kind are untouched, and the register gate carries O&M errors', () => {
    expect(omWorkOrderErrors(OM_SEED, { status: 'Closed' })).toEqual([]);
    expect(workOrderErrors(WORK_ORDER_SEED, { om_kind: 'EM', status: 'Assigned', priority: 'Critical' }))
      .toEqual(expect.arrayContaining(['fault_category_required', 'dispatched_at_required', 'dispatch_team_required']));
  });
});

describe('spare-part material lines (contract/site/qty/serial/lot)', () => {
  const line = { item_id: 'i1', qty: 2, contract_ref: 'CT-9', site_id: 's1', serials: ['SN-1', 'SN-2'], disposition: 'installed' };
  it('accepts a fully tagged serial-tracked issue line', () => {
    expect(omMaterialLineErrors(OM_SEED, 'issue', line, { serial_tracked: true, is_spare_part: true })).toEqual([]);
  });
  it('negative: missing contract/site tag, non-positive qty, wrong disposition for the direction', () => {
    expect(omMaterialLineErrors(OM_SEED, 'issue', { item_id: 'i1', qty: 0 }, { serial_tracked: false }))
      .toEqual(expect.arrayContaining(['qty_must_be_positive', 'contract_tag_required', 'site_tag_required']));
    expect(omMaterialLineErrors(OM_SEED, 'issue', { ...line, disposition: 'surplus' }, { serial_tracked: true }))
      .toContain('disposition_not_for_issue');
    expect(omMaterialLineErrors(OM_SEED, 'return', { ...line, disposition: 'installed' }, { serial_tracked: true }, 5))
      .toContain('disposition_not_for_return');
    expect(omMaterialLineErrors(OM_SEED, 'issue', { ...line, disposition: 'lost' }, { serial_tracked: true }))
      .toContain('disposition_invalid');
  });
  it('negative: serial count mismatch, duplicate serials, fractional serial qty', () => {
    expect(omMaterialLineErrors(OM_SEED, 'issue', { ...line, serials: ['SN-1'] }, { serial_tracked: true }))
      .toContain('serial_count_mismatch');
    expect(omMaterialLineErrors(OM_SEED, 'issue', { ...line, serials: ['SN-1', 'sn-1'] }, { serial_tracked: true }))
      .toContain('serial_duplicate');
    expect(omMaterialLineErrors(OM_SEED, 'issue', { ...line, qty: 1.5, serials: ['SN-1'] }, { serial_tracked: true }))
      .toContain('serial_qty_must_be_whole');
  });
  it('negative: lots over the line, lot-tracked lots not adding up, invalid lot', () => {
    const base = { item_id: 'i1', qty: 10, contract_ref: 'CT-9', site_id: 's1' };
    expect(omMaterialLineErrors(OM_SEED, 'issue', { ...base, lots: [{ lot_no: 'L1', qty: 11 }] }, { serial_tracked: false }))
      .toContain('lot_qty_over_line');
    expect(omMaterialLineErrors(OM_SEED, 'issue', { ...base, lots: [{ lot_no: 'L1', qty: 4 }] }, { serial_tracked: false, lot_tracked: true }))
      .toContain('lot_qty_mismatch');
    expect(omMaterialLineErrors(OM_SEED, 'issue', { ...base, lots: [{ lot_no: '', qty: 0 }] }, { serial_tracked: false }))
      .toContain('lot_invalid');
  });
  it('negative: a return above what the work order still holds is refused', () => {
    expect(omMaterialLineErrors(OM_SEED, 'return', { ...line, disposition: 'returned' }, { serial_tracked: true }, 1))
      .toContain('return_over_issued');
    expect(omMaterialLineErrors(OM_SEED, 'return', { ...line, disposition: 'surplus' }, { serial_tracked: true }, 2)).toEqual([]);
  });
});

describe('material reconciliation', () => {
  it('derives remaining on site and remaining contractual with no flags when balanced', () => {
    const r = omReconcile({ contractual: 100, received: 90, issued: 60, returned: 10, installed: 40, consumed: 5, damaged: 2, surplus: 3 });
    expect(r.remaining_on_site).toBe(0);
    expect(r.remaining_contractual).toBe(53);
    expect(r.flags).toEqual([]);
  });
  it('negative: every imbalance is named, never hidden', () => {
    const r = omReconcile({ contractual: 10, received: 20, issued: 25, returned: 30, installed: 15, consumed: 0, damaged: 0, surplus: 5 });
    expect(r.flags).toEqual(expect.arrayContaining([
      'received_over_contractual', 'issued_over_received', 'returned_over_issued',
      'negative_remaining', 'installed_over_contractual',
    ]));
    expect(omReconcile({ contractual: 0, received: 0, issued: 0, returned: 0, installed: 0, consumed: 0, damaged: 0, surplus: 1 }).flags)
      .toContain('surplus_without_return');
  });
});

describe('BOM and min/max/reorder', () => {
  it('explodes a BOM with scrap and merges duplicate items in the requirement', () => {
    expect(omBomRequirements([{ item_id: 'a', qty_per: 2, scrap_pct: 10 }, { item_id: 'b', qty_per: 1, mandatory: false }], 10))
      .toEqual([{ item_id: 'a', required_qty: 22, mandatory: true }, { item_id: 'b', required_qty: 10, mandatory: false }]);
    expect(omBomRequirements([{ item_id: 'a', qty_per: 1 }], 0)).toEqual([]);
  });
  it('negative: empty BOM, duplicate item, non-positive qty_per, scrap out of range', () => {
    expect(omBomErrors([])).toContain('bom_lines_required');
    expect(omBomErrors([{ item_id: 'a', qty_per: 1 }, { item_id: 'a', qty_per: 0, scrap_pct: 101 }]))
      .toEqual(expect.arrayContaining(['bom_item_duplicate', 'bom_qty_per_must_be_positive', 'bom_scrap_pct_invalid']));
  });
  it('suggests topping up to max, capped by max, and nothing when healthy or over max', () => {
    expect(omReorderVerdict({ available: 3, reserved: 1, min_qty: 5, max_qty: 20, reorder_level: 5 }))
      .toMatchObject({ effective: 2, below_min: true, below_reorder: true, suggested_qty: 18, needs_reorder: true });
    expect(omReorderVerdict({ available: 50, min_qty: 5, max_qty: 20 })).toMatchObject({ over_max: true, suggested_qty: 0, needs_reorder: false });
    expect(omReorderVerdict({ available: 2, reorder_level: 5, reorder_qty: 12 }).suggested_qty).toBe(12);
  });
  it('negative: min above max and reorder level above max are refused', () => {
    expect(omStockPolicyErrors({ available: 0, min_qty: 10, max_qty: 5 })).toContain('min_over_max');
    expect(omStockPolicyErrors({ available: 0, reorder_level: 30, max_qty: 20 })).toContain('reorder_level_over_max');
    expect(omStockPolicyErrors({ available: 0, min_qty: -1 })).toContain('min_qty_invalid');
  });
});

describe('999729 wiring (no parallel spare-parts surface)', () => {
  const migration = read('apps/api/prisma/migrations/202701021348_om_operations_warehouse/migration.sql');
  it('migration and mirror are byte-identical and no om_spare_parts table exists', () => {
    expect(read('db/sql/202701021348_om_operations_warehouse.sql')).toBe(migration);
    expect(migration).not.toMatch(/CREATE TABLE[^;]*om_spare_parts/i);
    expect(migration).toContain('is_spare boolean');
    expect(migration).not.toContain('is_spare_part boolean');
    expect(migration).toContain('wh_boms');
    expect(migration).toContain('work_order_entity_id');
    expect(migration).toContain('FORCE ROW LEVEL SECURITY');
  });
  it('the API is registered and the contract names every O&M route', () => {
    const app = read('apps/api/src/app.module.ts');
    expect(app).toContain('OmWarehouseOperationsController');
    expect(app).toContain('OmReadinessController');
    expect(app).toContain('OmWarehouseOperationsService');
    expect(app).toContain('OmReadinessService');
    const contract = read('contracts/openapi.yaml');
    for (const route of ['/warehouse/om/dispatch-board', '/warehouse/om/spare-parts',
      '/warehouse/om/material-reconciliation', '/warehouse/om/boms', '/warehouse/om/reorder-candidates', '/om/readiness/assessments']) {
      expect(contract).toContain(route);
    }
  });
});
