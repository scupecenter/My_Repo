import type { ReactNode } from 'react';
import type { RegisterField, RegisterRecord } from '@/api/types';
import type { RegisterLink } from '@/api/p4c';
import { VehiclePicker } from './AssignmentPanels';
import { IssueRiskSelect, DismantleOrderSelect, DismantleRnSelect, RecordLinkSelect, SupplierSelect } from './P4cPanels';
import { SiteCodeField } from './RegisterFields';
import { SiteTaskField } from './SiteTaskField';
import { SiteGateField } from './SiteGateField';

/**
 * SL-3 (form kit, the E1 library reused): the per-register pickers of the record drawer, one ordered map instead of a ternary chain in the
 * drawer. `drawerFieldOverride` returns the picker of the field, or undefined when the field takes the kit's default (the `FieldInput` of its
 * type) or the read-only value. The rules run in the order the drawer had them and the first hit wins; every picker gets exactly the props it
 * had. A new special field is one rule here, not another branch in the drawer.
 */
export type DrawerFieldArgs = {
  f: RegisterField;
  registerKey: string;
  data: Record<string, unknown>;
  rtype: string;
  site: { id?: string; code?: string; region_id?: number } | null;
  record: RegisterRecord | null | undefined;
  editable: boolean;
  invalid: boolean;
  set: (code: string, v: unknown) => void;
  declaredLinks: RegisterLink[] | undefined;
};

type Rule = (a: DrawerFieldArgs) => ReactNode | undefined;

const rules: Rule[] = [
  (a) => a.registerKey === 'car_dispatcher' && a.f.code === 'vehicle_id'
    ? <VehiclePicker value={a.data.vehicle_id} onChange={(v) => a.set('vehicle_id', v)} from={a.data.from_date as string} to={a.data.to_date as string} vehicleType={a.data.required_type as string} bookingId={a.record?.id} disabled={!a.editable} invalid={a.invalid} />
    : undefined,
  (a) => (a.registerKey === 'rf_design' && (a.f.code === 'mw_far_end_site' || a.f.code === 'backup_site')) || (a.registerKey === 'risks' && a.f.code === 'affected_site_ids')
    ? <SiteCodeField id={`reg-field-${a.f.code}`} value={a.data[a.f.code]} onChange={(v) => a.set(a.f.code, v)} multi={a.f.code === 'affected_site_ids'} naOption={a.f.code === 'mw_far_end_site'} selfCode={a.site?.code} disabled={!a.editable} invalid={a.invalid} />
    : undefined,
  (a) => a.registerKey === 'issues' && a.f.code === 'risk_entity_id'
    ? <IssueRiskSelect value={a.data[a.f.code]} onChange={(v) => a.set(a.f.code, v)} editable={a.editable} invalid={a.invalid} />
    : undefined,
  (a) => a.registerKey === 'dismantle' && a.f.code === 'procurement_order_id'
    ? <DismantleOrderSelect siteId={a.site?.id} part={a.rtype} value={a.data[a.f.code]} onChange={(v) => a.set(a.f.code, v)} editable={a.editable} invalid={a.invalid} />
    : undefined,
  (a) => a.registerKey === 'dismantle' && a.f.code === 'closing_rn_id'
    ? <DismantleRnSelect siteId={a.site?.id} part={a.rtype} value={a.data[a.f.code]} onChange={(v) => a.set(a.f.code, v)} editable={a.editable} invalid={a.invalid} />
    : undefined,
  (a) => (a.registerKey === 'issues' && a.f.code === 'blocked_gate_or_task') || (a.registerKey === 'change_control' && a.f.code === 'affected_task_code') || (a.registerKey === 'deliverables' && a.f.code === 'task_code')
    ? <SiteTaskField id={`reg-field-${a.f.code}`} siteId={a.site?.id} value={a.data[a.f.code]} onChange={(v) => a.set(a.f.code, v)} disabled={!a.editable} invalid={a.invalid} />
    : undefined,
  (a) => a.registerKey === 'deliverables' && a.f.code === 'gate_code'
    ? <SiteGateField id={`reg-field-${a.f.code}`} siteId={a.site?.id} value={a.data[a.f.code]} onChange={(v) => a.set(a.f.code, v)} disabled={!a.editable} invalid={a.invalid} />
    : undefined,
  (a) => a.registerKey === 'invoices' && a.f.code === 'supplier_party_id'
    ? <SupplierSelect value={a.data[a.f.code]} onChange={(v) => a.set(a.f.code, v)} editable={a.editable} invalid={a.invalid} />
    : undefined,
  (a) => a.registerKey !== 'hlc' && a.declaredLinks?.some((l) => l.field === a.f.code)
    ? <RecordLinkSelect registerKey={a.registerKey} field={a.f.code} siteId={a.site?.id} value={a.data[a.f.code]} onChange={(v) => a.set(a.f.code, v)} editable={a.editable} invalid={a.invalid} targetLabel={a.declaredLinks?.find((l) => l.field === a.f.code)?.target_register} />
    : undefined,
];

export function drawerFieldOverride(a: DrawerFieldArgs): ReactNode | undefined {
  for (const r of rules) {
    const o = r(a);
    if (o !== undefined) return o;
  }
  return undefined;
}
