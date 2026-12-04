import { describe, expect, it } from 'vitest';
import type { ReactElement } from 'react';
import type { RegisterField } from '@/api/types';
import type { RegisterLink } from '@/api/p4c';
import { VehiclePicker } from './AssignmentPanels';
import { IssueRiskSelect, DismantleOrderSelect, DismantleRnSelect, RecordLinkSelect, SupplierSelect } from './P4cPanels';
import { SiteCodeField } from './RegisterFields';
import { SiteTaskField } from './SiteTaskField';
import { SiteGateField } from './SiteGateField';
import { drawerFieldOverride } from './registerFieldOverrides';

/** SL-3: the override map still hands every per-register field to its picker (the elements are compared by component, nothing is rendered). */
const link = (field: string): RegisterLink => ({ field, target_register: 'procurement', same_site: false, enforce: false });
const el = (registerKey: string, code: string, declaredLinks?: RegisterLink[]) =>
  drawerFieldOverride({ f: { code } as unknown as RegisterField, registerKey, data: {}, rtype: '', site: null, record: null, editable: true, invalid: false, set: () => undefined, declaredLinks }) as ReactElement | undefined;

describe('register field overrides (SL-3)', () => {
  it('every per-register picker still wins its field', () => {
    expect(el('car_dispatcher', 'vehicle_id')?.type).toBe(VehiclePicker);
    expect(el('rf_design', 'mw_far_end_site')?.type).toBe(SiteCodeField);
    expect(el('rf_design', 'backup_site')?.type).toBe(SiteCodeField);
    expect(el('risks', 'affected_site_ids')?.type).toBe(SiteCodeField);
    expect(el('issues', 'risk_entity_id')?.type).toBe(IssueRiskSelect);
    expect(el('dismantle', 'procurement_order_id')?.type).toBe(DismantleOrderSelect);
    expect(el('dismantle', 'closing_rn_id')?.type).toBe(DismantleRnSelect);
    expect(el('issues', 'blocked_gate_or_task')?.type).toBe(SiteTaskField);
    expect(el('change_control', 'affected_task_code')?.type).toBe(SiteTaskField);
    expect(el('deliverables', 'task_code')?.type).toBe(SiteTaskField);
    expect(el('deliverables', 'gate_code')?.type).toBe(SiteGateField);
    expect(el('invoices', 'supplier_party_id')?.type).toBe(SupplierSelect);
    expect(el('warehouse', 'procurement_order_id', [link('procurement_order_id')])?.type).toBe(RecordLinkSelect);
  });

  it('the kit default keeps every other field, hlc never takes the record-link picker, and a named rule beats the declared-link rule', () => {
    expect(el('issues', 'title')).toBeUndefined();
    expect(el('warehouse', 'remarks', [link('remarks')])?.type).toBe(RecordLinkSelect);
    expect(el('hlc', 'procurement_record_id', [link('procurement_record_id')])).toBeUndefined();
    expect(el('issues', 'risk_entity_id', [link('risk_entity_id')])?.type).toBe(IssueRiskSelect);
    expect(el('dismantle', 'procurement_order_id', [link('procurement_order_id')])?.type).toBe(DismantleOrderSelect);
  });
});
