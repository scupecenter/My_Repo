// O&M 7/8 (migration 999727): FAC-linked retention release, DLP fault routing,
// CAPEX/OPEX, final account, bonds and asset capitalization. Pure rules.
//
// Built only over the existing tables/registers, no parallel table, register
// or engine, following the #4452 payment-milestone pattern (999997):
//   * pmo_contracts gains contract_role ('delivery' | 'om' | 'supply' |
//     'other'), cost_class (capex/opex), retention_pct, fac_ref/fac_date,
//     bond fields, final-account fields and om_contract_id (the O&M contract
//     a delivery contract hands over to).
//   * A retention release / final account is an existing Invoices register
//     record (invoice_kind RetentionRelease / FinalAccount) carrying the
//     existing contract_id link plus fac_ref/fac_date/cost_class; a valid one
//     emits deduped through the one automation_emit_event Outbox.
//   * A DLP fault is a warranty_dlp claim (claim_status Raised/Accepted)
//     routed to the executing (delivery) contractor of its delivery
//     contract, never to the O&M contractor; the corrective work order the
//     999999 register effect opens inherits that contractor.
//   * warehouse_serials gains lifecycle_state, replaced_by_serial_id and
//     capitalization fields (capitalized_at/value, cost_class capex).
// Optional from Settings: finance_hub.om_fac_retention (default OFF, fields
// inert, nothing validated or emitted). When ON the guards below refuse
// (422, save rolls back): an O&M contract releasing retention/bond alone, a
// delivery contract closing without an O&M contract, a release before FAC
// or above the retention held, a DLP fault routed away from the executing
// contractor, a final account before FAC/bond settlement, and a replaced /
// capitalized serial that breaks its lifecycle. can_execute stays hard
// false: AI/Ask proposes, a human approves and executes (HITL).

export type ContractRole = 'delivery' | 'om' | 'supply' | 'other';
export type CostClass = 'capex' | 'opex';

export interface OmFacSettings { enabled: boolean }

export function omFacSettings(section: unknown): OmFacSettings {
  const s = (section ?? {}) as Record<string, unknown>;
  return { enabled: s.om_fac_retention === true };
}

/** Default CAPEX/OPEX class of a contract role; an explicit cost_class wins. */
export function roleCostClass(role: string | null | undefined): CostClass | null {
  if (role === 'delivery' || role === 'supply') return 'capex';
  if (role === 'om') return 'opex';
  return null;
}

export function effectiveCostClass(
  role: string | null | undefined,
  explicit: string | null | undefined,
): CostClass | null {
  if (explicit === 'capex' || explicit === 'opex') return explicit;
  return roleCostClass(role);
}

const round2 = (v: number): number => Math.round(v * 100) / 100;

/** Retention held on a contract: retention_pct of the contract value. */
export function retentionHeld(contractValue: number, retentionPct: number | null): number | null {
  if (retentionPct === null || !(retentionPct > 0) || retentionPct > 100) return null;
  if (!(contractValue >= 0)) return null;
  return round2((contractValue * retentionPct) / 100);
}

export interface LinkError { path: string; code: string; message: string }

const text = (v: unknown): string | null =>
  typeof v === 'string' && v.trim() !== '' ? v.trim() : null;
const num = (v: unknown): number | null =>
  typeof v === 'number' && Number.isFinite(v) ? v
    : typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)) ? Number(v)
    : null;
const dateOk = (v: string | null): boolean =>
  v !== null && /^\d{4}-\d{2}-\d{2}$/.test(v)
  && !Number.isNaN(Date.parse(`${v}T00:00:00Z`));

export interface FacReleaseLink {
  kind: 'RetentionRelease' | 'FinalAccount' | null;
  contractId: string | null;
  facRef: string | null;
  facDate: string | null;
  costClass: string | null;
  amount: number | null;
  cancelled: boolean;
}

export function facReleaseLink(data: Record<string, unknown>): FacReleaseLink {
  const kind = data.invoice_kind === 'RetentionRelease' || data.invoice_kind === 'FinalAccount'
    ? data.invoice_kind : null;
  return {
    kind,
    contractId: text(data.contract_id),
    facRef: text(data.fac_ref),
    facDate: text(data.fac_date),
    costClass: text(data.cost_class),
    amount: num(data.amount),
    cancelled: data.invoice_state === 'Cancelled',
  };
}

/** True when the record claims to be a FAC retention release / final account. */
export function isFacRelease(link: FacReleaseLink): boolean {
  return link.kind !== null;
}

/** Shape rules that need no database; contract/FAC/cumulative checks are the service's. */
export function facReleaseShapeErrors(link: FacReleaseLink): LinkError[] {
  const errors: LinkError[] = [];
  if (!isFacRelease(link)) return errors;
  if (link.contractId === null) {
    errors.push({ path: '/data/contract_id', code: 'fac_contract_required', message: 'A retention release / final account links to its delivery contract (contract_id).' });
  }
  if (link.facRef === null) {
    errors.push({ path: '/data/fac_ref', code: 'fac_ref_required', message: 'A retention release / final account names its FAC (fac_ref); retention is released against FAC, never before it.' });
  }
  if (!dateOk(link.facDate)) {
    errors.push({ path: '/data/fac_date', code: 'fac_date_required', message: 'A retention release / final account carries a real FAC date (fac_date, YYYY-MM-DD).' });
  }
  if (link.amount === null || !(link.amount > 0)) {
    errors.push({ path: '/data/amount', code: 'fac_amount', message: 'A retention release / final account amount is above 0.' });
  }
  if (link.costClass !== null && link.costClass !== 'capex' && link.costClass !== 'opex') {
    errors.push({ path: '/data/cost_class', code: 'cost_class_invalid', message: 'cost_class is capex or opex.' });
  }
  return errors;
}

export interface FacContract {
  role: string | null;
  costClass: string | null;
  contractValue: number;
  retentionPct: number | null;
  facRef: string | null;
  facDate: string | null;
  bondAmount: number | null;
  bondReleasedDate: string | null;
  finalAccountAmount: number | null;
  finalAccountDate: string | null;
}

/**
 * Contract-side rules: O&M alone never releases (only the delivery contract
 * releases its own retention/bond against its FAC), the FAC on the record is
 * the contract FAC, CAPEX/OPEX follows the contract, and a final account
 * settles only after FAC with the bond released (or no bond held).
 */
export function facContractErrors(link: FacReleaseLink, contract: FacContract): LinkError[] {
  const errors: LinkError[] = [];
  if (!isFacRelease(link)) return errors;
  if (contract.role === 'om') {
    errors.push({ path: '/data/contract_id', code: 'om_cannot_release_alone', message: 'An O&M contract cannot release retention or a final account alone; the release rides the delivery contract and its FAC.' });
    return errors;
  }
  if (contract.role !== 'delivery') {
    errors.push({ path: '/data/contract_id', code: 'fac_delivery_contract_required', message: 'A retention release / final account links to a delivery contract (contract_role delivery).' });
    return errors;
  }
  if (!dateOk(contract.facDate) || contract.facRef === null) {
    errors.push({ path: '/data/fac_ref', code: 'fac_not_recorded', message: 'The delivery contract has no FAC recorded (fac_ref/fac_date); record FAC before releasing retention.' });
  } else {
    if (link.facRef !== null && link.facRef !== contract.facRef) {
      errors.push({ path: '/data/fac_ref', code: 'fac_mismatch', message: 'fac_ref does not match the FAC recorded on the delivery contract.' });
    }
    if (dateOk(link.facDate) && link.facDate !== contract.facDate) {
      errors.push({ path: '/data/fac_date', code: 'fac_mismatch', message: 'fac_date does not match the FAC date recorded on the delivery contract.' });
    }
  }
  const cls = effectiveCostClass(contract.role, contract.costClass);
  if (link.costClass !== null && cls !== null && link.costClass !== cls) {
    errors.push({ path: '/data/cost_class', code: 'cost_class_mismatch', message: `cost_class follows the contract (${cls} for a ${contract.role} contract).` });
  }
  if (link.kind === 'RetentionRelease' && retentionHeld(contract.contractValue, contract.retentionPct) === null) {
    errors.push({ path: '/data/amount', code: 'retention_not_configured', message: 'The delivery contract holds no retention (retention_pct in (0,100] is required before a release).' });
  }
  if (link.kind === 'FinalAccount') {
    if ((contract.bondAmount ?? 0) > 0 && !dateOk(contract.bondReleasedDate)) {
      errors.push({ path: '/data/contract_id', code: 'bond_not_released', message: 'The final account settles only after the bond is released (bond_released_date) or no bond is held.' });
    }
    if (contract.finalAccountAmount !== null && link.amount !== null
      && link.amount > contract.finalAccountAmount + 0.005) {
      errors.push({ path: '/data/amount', code: 'final_account_over', message: 'The final account amount exceeds the final account recorded on the contract.' });
    }
  }
  return errors;
}

/** Cumulative rule: releases against one FAC never exceed the retention held. */
export function cumulativeRetentionError(
  link: FacReleaseLink,
  otherReleased: number,
  held: number | null,
): LinkError | null {
  if (link.kind !== 'RetentionRelease' || link.cancelled || link.amount === null || held === null) return null;
  if (otherReleased + link.amount <= held + 0.005) return null;
  return {
    path: '/data/amount',
    code: 'retention_over_released',
    message: `Retention already released ${round2(otherReleased)} of ${round2(held)} held; releasing ${round2(link.amount)} exceeds the retention held against FAC.`,
  };
}

/**
 * DLP fault routing: a raised/accepted warranty_dlp claim is executed by the
 * executing (delivery) contractor of its delivery contract, never routed to
 * the O&M contractor. Returns the contractor the fault must carry.
 */
export function dlpRoutingErrors(input: {
  claimStatus: string | null;
  contractorRecordId: string | null;
  contractRole: string | null;
  executingContractorId: string | null;
  hasContract: boolean;
}): LinkError[] {
  const errors: LinkError[] = [];
  if (input.claimStatus !== 'Raised' && input.claimStatus !== 'Accepted') return errors;
  if (!input.hasContract) {
    errors.push({ path: '/data/contract_id', code: 'dlp_contract_required', message: 'A DLP fault links to its delivery contract (contract_id) so it routes to the executing contractor.' });
    return errors;
  }
  if (input.contractRole === 'om') {
    errors.push({ path: '/data/contract_id', code: 'dlp_not_om_contract', message: 'A DLP fault routes over the delivery contract, not the O&M contract.' });
    return errors;
  }
  if (input.contractRole !== 'delivery') {
    errors.push({ path: '/data/contract_id', code: 'dlp_delivery_contract_required', message: 'A DLP fault links to a delivery contract (contract_role delivery).' });
    return errors;
  }
  if (input.executingContractorId === null) {
    errors.push({ path: '/data/contractor_record_id', code: 'dlp_executing_contractor_missing', message: 'The delivery contract names no executing contractor to route the DLP fault to.' });
  } else if (input.contractorRecordId !== input.executingContractorId) {
    errors.push({ path: '/data/contractor_record_id', code: 'dlp_route_executing_contractor', message: 'A DLP fault is routed to the executing contractor of the delivery contract, not to O&M or another contractor.' });
  }
  return errors;
}

/** Delivery closing: a delivery contract never closes without its O&M contract. */
export function deliveryCloseErrors(input: {
  role: string | null;
  toState: string;
  hasOmContract: boolean;
}): LinkError[] {
  if (input.role !== 'delivery' || input.toState !== 'closed') return [];
  if (input.hasOmContract) return [];
  return [{
    path: '/to_state',
    code: 'delivery_close_without_om',
    message: 'A delivery contract cannot close without an O&M contract (om_contract_id, or an O&M contract for the same site/project) to hand over to.',
  }];
}

/** Bond / final-account settlement on the contract itself (mirror of the DB guard). */
export function bondFinalAccountErrors(input: {
  role: string | null;
  facDate: string | null;
  bondAmount: number | null;
  bondReleasedDate: string | null;
  finalAccountDate: string | null;
}): LinkError[] {
  const errors: LinkError[] = [];
  if (input.bondReleasedDate !== null) {
    if (input.role === 'om') {
      errors.push({ path: '/bond_released_date', code: 'om_cannot_release_alone', message: 'An O&M contract cannot release a bond alone; the bond releases on the delivery contract against FAC.' });
    } else if (!dateOk(input.facDate)) {
      errors.push({ path: '/bond_released_date', code: 'bond_release_before_fac', message: 'A bond is released only after FAC is recorded (fac_date).' });
    } else if (dateOk(input.bondReleasedDate) && (input.bondReleasedDate as string) < (input.facDate as string)) {
      errors.push({ path: '/bond_released_date', code: 'bond_release_before_fac', message: 'bond_released_date is before the FAC date.' });
    }
  }
  if (input.finalAccountDate !== null) {
    if (!dateOk(input.facDate)) {
      errors.push({ path: '/final_account_date', code: 'final_account_before_fac', message: 'The final account settles only after FAC is recorded (fac_date).' });
    } else if ((input.bondAmount ?? 0) > 0 && !dateOk(input.bondReleasedDate)) {
      errors.push({ path: '/final_account_date', code: 'bond_not_released', message: 'The final account settles only after the bond is released or no bond is held.' });
    }
  }
  return errors;
}

export const SERIAL_LIFECYCLES = [
  'in_stock', 'dispatched', 'installed', 'in_service', 'replaced', 'retired', 'disposed',
] as const;

/**
 * warehouse_serials lifecycle: a replaced serial names its replacement
 * (replaced_by_serial_id, same item, never itself); capitalization is a
 * CAPEX act on an installed/in-service serial with a value.
 */
export function serialLifecycleErrors(input: {
  id: string | null;
  lifecycleState: string | null;
  replacedBySerialId: string | null;
  replacementSameItem: boolean | null;
  capitalizedAt: string | null;
  capitalizedValue: number | null;
  costClass: string | null;
}): LinkError[] {
  const errors: LinkError[] = [];
  if (input.lifecycleState !== null
    && !(SERIAL_LIFECYCLES as readonly string[]).includes(input.lifecycleState)) {
    errors.push({ path: '/lifecycle_state', code: 'serial_lifecycle_invalid', message: `lifecycle_state is one of ${SERIAL_LIFECYCLES.join(', ')}.` });
  }
  if (input.lifecycleState === 'replaced' && input.replacedBySerialId === null) {
    errors.push({ path: '/replaced_by_serial_id', code: 'serial_replaced_by_required', message: 'A replaced serial names its replacement (replaced_by_serial_id).' });
  }
  if (input.replacedBySerialId !== null) {
    if (input.id !== null && input.replacedBySerialId === input.id) {
      errors.push({ path: '/replaced_by_serial_id', code: 'serial_replaced_by_self', message: 'A serial cannot be replaced by itself.' });
    }
    if (input.lifecycleState !== 'replaced' && input.lifecycleState !== 'retired') {
      errors.push({ path: '/lifecycle_state', code: 'serial_replaced_lifecycle', message: 'A serial with replaced_by_serial_id is lifecycle_state replaced (or retired).' });
    }
    if (input.replacementSameItem === false) {
      errors.push({ path: '/replaced_by_serial_id', code: 'serial_replacement_item_mismatch', message: 'The replacement serial is the same warehouse item.' });
    }
  }
  if (input.capitalizedAt !== null) {
    if (input.lifecycleState !== 'installed' && input.lifecycleState !== 'in_service') {
      errors.push({ path: '/capitalized_at', code: 'serial_capitalize_lifecycle', message: 'Only an installed / in-service serial is capitalized as an asset.' });
    }
    if (input.costClass !== null && input.costClass !== 'capex') {
      errors.push({ path: '/cost_class', code: 'serial_capitalize_capex', message: 'Asset capitalization is CAPEX; an OPEX serial is expensed, never capitalized.' });
    }
    if (input.capitalizedValue === null || !(input.capitalizedValue >= 0)) {
      errors.push({ path: '/capitalized_value', code: 'serial_capitalize_value', message: 'A capitalized serial carries capitalized_value (0 or more).' });
    }
  }
  return errors;
}

export interface OmFacContractRow {
  role: string | null;
  cost_class: string | null;
  contract_value: number;
  retention_pct: number | null;
  bond_amount: number | null;
  bond_released: boolean;
  fac_recorded: boolean;
  final_account_amount: number | null;
}

export interface OmFacSummary {
  contracts: number;
  delivery_contracts: number;
  om_contracts: number;
  capex_value: number;
  opex_value: number;
  retention_held: number;
  retention_released: number;
  retention_remaining: number;
  bonds_held: number;
  bonds_released: number;
  final_accounts: number;
  final_account_value: number;
  capitalized_assets: number;
  capitalized_value: number;
  dlp_open_faults: number;
  dlp_routed_to_executing: number;
}

/** Derived summary over contracts + releases + serials + DLP claims. Read only. */
export function summarizeOmFac(input: {
  contracts: OmFacContractRow[];
  retentionReleased: number;
  capitalizedAssets: number;
  capitalizedValue: number;
  dlpOpenFaults: number;
  dlpRoutedToExecuting: number;
}): OmFacSummary {
  let capex = 0; let opex = 0; let held = 0;
  let bondsHeld = 0; let bondsReleased = 0;
  let finals = 0; let finalValue = 0;
  for (const c of input.contracts) {
    const cls = effectiveCostClass(c.role, c.cost_class);
    if (cls === 'capex') capex += c.contract_value;
    if (cls === 'opex') opex += c.contract_value;
    if (c.role === 'delivery') held += retentionHeld(c.contract_value, c.retention_pct) ?? 0;
    if ((c.bond_amount ?? 0) > 0) {
      if (c.bond_released) bondsReleased += c.bond_amount as number;
      else bondsHeld += c.bond_amount as number;
    }
    if (c.final_account_amount !== null) { finals += 1; finalValue += c.final_account_amount; }
  }
  const released = round2(input.retentionReleased);
  return {
    contracts: input.contracts.length,
    delivery_contracts: input.contracts.filter((c) => c.role === 'delivery').length,
    om_contracts: input.contracts.filter((c) => c.role === 'om').length,
    capex_value: round2(capex),
    opex_value: round2(opex),
    retention_held: round2(held),
    retention_released: released,
    retention_remaining: round2(Math.max(0, held - released)),
    bonds_held: round2(bondsHeld),
    bonds_released: round2(bondsReleased),
    final_accounts: finals,
    final_account_value: round2(finalValue),
    capitalized_assets: input.capitalizedAssets,
    capitalized_value: round2(input.capitalizedValue),
    dlp_open_faults: input.dlpOpenFaults,
    dlp_routed_to_executing: input.dlpRoutedToExecuting,
  };
}
