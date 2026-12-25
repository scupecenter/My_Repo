// O&M 7/8 (migration 999726): FAC-linked retention release, DLP fault routing,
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
  omRecommendationRef?: string | null;
  omRecommendationDate?: string | null;
  deliveryFinancialApprovedAt?: string | null;
  contractorAccessWithdrawnAt?: string | null;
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
  // 999726 sequence: FAC is linked to the O&M recommendation first, then
  // Delivery financial approval; only then may retention be released.
  if (!contract.omRecommendationRef || !dateOk(contract.omRecommendationDate ?? null)) {
    errors.push({ path: '/data/fac_ref', code: 'fac_om_recommendation_required', message: 'FAC is linked to an O&M recommendation (om_recommendation_ref/om_recommendation_date) before any retention release.' });
  } else if (dateOk(contract.facDate) && (contract.omRecommendationDate as string) > (contract.facDate as string)) {
    errors.push({ path: '/data/fac_date', code: 'fac_before_om_recommendation', message: 'The O&M recommendation date is on or before the FAC date.' });
  }
  if (!contract.deliveryFinancialApprovedAt) {
    errors.push({ path: '/data/amount', code: 'delivery_financial_approval_required', message: 'Delivery financial approval (delivery_financial_approved_at) is required before releasing retention or settling the final account.' });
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
  originProjectId?: string | null;
  contractOriginProjectId?: string | null;
  assetId?: string | null;
  assetExists?: boolean | null;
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
  // 999726: the fault keeps its origin project and its asset
  // (asset_id -> warehouse_serials); neither may point elsewhere.
  if (input.originProjectId !== undefined) {
    if (!input.originProjectId) {
      errors.push({ path: '/data/origin_project_id', code: 'dlp_origin_project_required', message: 'A DLP fault carries origin_project_id (the project it originated from).' });
    } else if (input.contractOriginProjectId && input.originProjectId !== input.contractOriginProjectId) {
      errors.push({ path: '/data/origin_project_id', code: 'dlp_origin_project_mismatch', message: 'origin_project_id matches the delivery contract origin project.' });
    }
  }
  if (input.assetId !== undefined) {
    if (!input.assetId) {
      errors.push({ path: '/data/asset_id', code: 'dlp_asset_required', message: 'A DLP fault names its asset (asset_id -> warehouse_serials).' });
    } else if (input.assetExists === false) {
      errors.push({ path: '/data/asset_id', code: 'dlp_asset_unknown', message: 'asset_id does not exist in warehouse_serials.' });
    }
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
  contractorAccessWithdrawn?: boolean;
}): LinkError[] {
  if (input.role !== 'delivery' || input.toState !== 'closed') return [];
  const errors: LinkError[] = [];
  if (!input.hasOmContract) {
    errors.push({
      path: '/to_state',
      code: 'delivery_close_without_om',
      message: 'A delivery contract cannot close without an O&M contract (om_contract_id, or an O&M contract for the same site/project) to hand over to.',
    });
  }
  // 999726: contractor access is withdrawn before the delivery contract closes.
  if (input.contractorAccessWithdrawn === false) {
    errors.push({
      path: '/to_state',
      code: 'contractor_access_not_withdrawn',
      message: 'Contractor access is withdrawn (contractor_access_withdrawn_at) before the delivery contract closes; DLP obligation stays with the executing contractor.',
    });
  }
  return errors;
}

/**
 * 999726 FAC sequence on the contract itself: O&M recommendation -> FAC ->
 * Delivery financial approval -> retention release / contractor access
 * withdrawal. Each step refuses to jump the one before it.
 */
export function facSequenceErrors(input: {
  facRef: string | null;
  facDate: string | null;
  omRecommendationRef: string | null;
  omRecommendationDate: string | null;
  deliveryFinancialApprovedAt: string | null;
  contractorAccessWithdrawnAt: string | null;
}): LinkError[] {
  const errors: LinkError[] = [];
  const hasFac = input.facRef !== null || input.facDate !== null;
  if (hasFac && (!input.omRecommendationRef || !dateOk(input.omRecommendationDate))) {
    errors.push({ path: '/fac_ref', code: 'fac_om_recommendation_required', message: 'FAC is linked to an O&M recommendation (om_recommendation_ref/om_recommendation_date) first.' });
  }
  if (dateOk(input.facDate) && dateOk(input.omRecommendationDate)
    && (input.omRecommendationDate as string) > (input.facDate as string)) {
    errors.push({ path: '/fac_date', code: 'fac_before_om_recommendation', message: 'The O&M recommendation date is on or before the FAC date.' });
  }
  if (input.deliveryFinancialApprovedAt !== null && !hasFac) {
    errors.push({ path: '/delivery_financial_approved_at', code: 'financial_approval_before_fac', message: 'Delivery financial approval follows FAC and its O&M recommendation.' });
  }
  if (input.contractorAccessWithdrawnAt !== null && !hasFac) {
    errors.push({ path: '/contractor_access_withdrawn_at', code: 'access_withdrawal_before_fac', message: 'Contractor access is withdrawn after FAC, never before it.' });
  }
  return errors;
}

/**
 * 999726 spare tag inside the one Warehouse: a spare serial/lot is tagged
 * contract_id (pmo_contracts) + site + qty + serial/lot, and custody moves
 * only for an accepted spare; a rejected spare never takes custody.
 */
export function spareCustodyErrors(input: {
  isSpare: boolean;
  contractId: string | null;
  siteId: string | null;
  qty: number | null;
  serialNo: string | null;
  lotNo: string | null;
  acceptanceState: string | null;
  custodyHolderId: string | null;
  previousCustodyHolderId: string | null;
}): LinkError[] {
  const errors: LinkError[] = [];
  if (!input.isSpare) return errors;
  if (!input.contractId) errors.push({ path: '/contract_id', code: 'spare_contract_required', message: 'A spare part is tagged with its contract (contract_id -> pmo_contracts).' });
  if (!input.siteId) errors.push({ path: '/site_id', code: 'spare_site_required', message: 'A spare part is tagged with its site.' });
  if (input.qty === null || !(input.qty > 0)) errors.push({ path: '/qty', code: 'spare_qty_required', message: 'A spare part carries a quantity above 0.' });
  if (!input.serialNo && !input.lotNo) errors.push({ path: '/serial_no', code: 'spare_serial_or_lot_required', message: 'A spare part is tagged by serial_no or lot_no.' });
  if (input.acceptanceState !== null && !['pending', 'accepted', 'rejected'].includes(input.acceptanceState)) {
    errors.push({ path: '/spare_acceptance_state', code: 'spare_acceptance_invalid', message: 'spare_acceptance_state is pending, accepted or rejected.' });
  }
  const custodyMoves = input.custodyHolderId !== null
    && input.custodyHolderId !== input.previousCustodyHolderId;
  if (custodyMoves && input.acceptanceState !== 'accepted') {
    errors.push({ path: '/custody_holder_id', code: 'spare_custody_accepted_only', message: 'Custody transfers only for an accepted spare; a pending or rejected spare never takes custody.' });
  }
  return errors;
}

export interface MaterialReconciliation {
  contractual: number; received: number; installed: number; consumed: number;
  remaining: number; surplus: number; damaged: number; flags: string[];
}

/**
 * 999726 material reconciliation over the existing Warehouse/BOQ figures:
 * contractual / received / installed / consumed / remaining / surplus /
 * damaged, derived, never stored twice.
 */
export function materialReconciliation(input: {
  contractual: number; received: number; installed: number;
  consumed: number; damaged: number; returned?: number;
}): MaterialReconciliation {
  const returned = input.returned ?? 0;
  const remaining = round2(input.received - input.installed - input.consumed - input.damaged - returned);
  const surplus = round2(Math.max(0, input.received - input.contractual));
  const flags: string[] = [];
  if (input.contractual > 0 && input.received > input.contractual) flags.push('received_over_contractual');
  if (remaining < 0) flags.push('negative_remaining');
  if (input.damaged > input.received) flags.push('damaged_over_received');
  if (input.installed + input.consumed > input.received) flags.push('installed_consumed_over_received');
  return {
    contractual: round2(input.contractual), received: round2(input.received),
    installed: round2(input.installed), consumed: round2(input.consumed),
    remaining, surplus, damaged: round2(input.damaged), flags,
  };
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

// ---------------------------------------------------------------------------
// Folded from #4471 (999726) into #4482: FAC gate, retention amount and
// warranty fault routing mirrors. Export names are disjoint from the
// 999726 rules above; SQL doors in migration 999726 stay authoritative.

export interface OmFacRetentionSettings {
  enabled: boolean;
  requireZeroCriticalSnags: boolean;
  autoRouteDlpFaultToContractor: boolean;
  defaultRetentionPct: number;
  costClassRules: { warranty: string; postWarranty: string; capitalReplacement: string };
}

export function omFacRetentionSettings(value: unknown): OmFacRetentionSettings {
  const s = (value ?? {}) as Record<string, unknown>;
  const rules = (s.cost_class_rules ?? {}) as Record<string, unknown>;
  const pct = typeof s.default_retention_pct === 'number' ? s.default_retention_pct : 0;
  return {
    enabled: s.enabled === true,
    requireZeroCriticalSnags: s.require_zero_critical_snags !== false,
    autoRouteDlpFaultToContractor: s.auto_route_dlp_fault_to_contractor !== false,
    defaultRetentionPct: Math.min(100, Math.max(0, pct)),
    costClassRules: {
      warranty: typeof rules.warranty === 'string' ? rules.warranty : 'OPEX',
      postWarranty: typeof rules.post_warranty === 'string' ? rules.post_warranty : 'OPEX',
      capitalReplacement:
        typeof rules.capital_replacement === 'string' ? rules.capital_replacement : 'CAPEX',
    },
  };
}

export function retentionAmount(contractValue: number, retentionPct: number): number {
  if (!Number.isFinite(contractValue) || !Number.isFinite(retentionPct)) return 0;
  const pct = Math.min(100, Math.max(0, retentionPct));
  return Math.round(contractValue * pct) / 100;
}

export interface FacInput {
  enabled: boolean;
  recommendedBy: string | null;
  approvedBy: string | null;
  criticalSnagsOpen: number;
  exceptionRef: string | null;
  requireZeroCriticalSnags: boolean;
}

export function facMissing(input: FacInput): string[] {
  const missing: string[] = [];
  if (!input.enabled) missing.push('disabled');
  if (!input.recommendedBy) missing.push('om_recommendation');
  if (!input.approvedBy) missing.push('delivery_approval');
  if (input.recommendedBy && input.approvedBy && input.recommendedBy === input.approvedBy) {
    missing.push('independent_approval');
  }
  if (
    input.requireZeroCriticalSnags &&
    input.criticalSnagsOpen > 0 &&
    !input.exceptionRef?.trim()
  ) {
    missing.push('zero_critical_snags');
  }
  return missing;
}

export interface WarrantyFaultInput {
  faultDate: string;
  dlpStartDate: string | null;
  dlpEndDate: string | null;
  facDate: string | null;
  capitalReplacement: boolean;
}

export interface WarrantyFaultRoute {
  insideDlp: boolean;
  routeTo: 'EXECUTING_CONTRACTOR' | 'OM';
  owningUnit: 'DELIVERY' | 'OM';
  costClass: string;
  canExecute: false;
}

export function warrantyFaultRoute(
  input: WarrantyFaultInput,
  settings: OmFacRetentionSettings,
): WarrantyFaultRoute {
  const insideDlp = Boolean(
    input.dlpEndDate && input.faultDate <= input.dlpEndDate && !input.facDate,
  );
  return {
    insideDlp,
    routeTo: insideDlp ? 'EXECUTING_CONTRACTOR' : 'OM',
    owningUnit: insideDlp ? 'DELIVERY' : 'OM',
    costClass: input.capitalReplacement
      ? settings.costClassRules.capitalReplacement
      : insideDlp
        ? settings.costClassRules.warranty
        : settings.costClassRules.postWarranty,
    canExecute: false,
  };
}
