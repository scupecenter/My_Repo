import { describe, expect, it } from "vitest";
import {
  bondFinalAccountErrors,
  cumulativeRetentionError,
  deliveryCloseErrors,
  dlpRoutingErrors,
  effectiveCostClass,
  facContractErrors,
  facReleaseLink,
  facReleaseShapeErrors,
  isFacRelease,
  omFacSettings,
  retentionHeld,
  roleCostClass,
  facSequenceErrors,
  materialReconciliation,
  serialLifecycleErrors,
  spareCustodyErrors,
  summarizeOmFac,
  facMissing,
  omFacRetentionSettings,
  retentionAmount,
  warrantyFaultRoute,
} from "../src/finance-hub/om-fac-retention.rules";
import type { FacContract } from "../src/finance-hub/om-fac-retention.rules";

/**
 * O&M 7/8 (migration 999726): FAC-linked retention release over
 * pmo_contracts contract_role, DLP routing to the executing contractor,
 * CAPEX/OPEX, final account, bonds and warehouse_serials lifecycle.
 * Pure rules; optional from Settings (default OFF, fields inert), no
 * parallel table/register/engine.
 */
const delivery: FacContract = {
  omRecommendationRef: "OM-REC-1", omRecommendationDate: "2026-11-28",
  deliveryFinancialApprovedAt: "2026-12-03T00:00:00Z",
  contractorAccessWithdrawnAt: "2026-12-06T00:00:00Z",
  role: "delivery", costClass: null, contractValue: 1_000_000, retentionPct: 10,
  facRef: "FAC-1", facDate: "2026-12-01", bondAmount: 50_000,
  bondReleasedDate: "2026-12-05", finalAccountAmount: 990_000, finalAccountDate: null,
};
const release = (over: Record<string, unknown> = {}) => facReleaseLink({
  invoice_kind: "RetentionRelease", contract_id: "c-delivery", fac_ref: "FAC-1",
  fac_date: "2026-12-01", cost_class: "capex", amount: 40_000, ...over,
});

describe("om fac settings (999726)", () => {
  it("defaults OFF: fields inert, nothing validated or emitted", () => {
    expect(omFacSettings(null)).toEqual({ enabled: false });
    expect(omFacSettings({})).toEqual({ enabled: false });
    expect(omFacSettings({ om_fac_retention: true })).toEqual({ enabled: true });
    expect(omFacSettings({ om_fac_retention: "yes" })).toEqual({ enabled: false });
  });
});

describe("capex/opex by contract_role (999726)", () => {
  it("delivery/supply are CAPEX, om is OPEX, explicit class wins", () => {
    expect(roleCostClass("delivery")).toBe("capex");
    expect(roleCostClass("supply")).toBe("capex");
    expect(roleCostClass("om")).toBe("opex");
    expect(roleCostClass("other")).toBeNull();
    expect(effectiveCostClass("om", "capex")).toBe("capex");
    expect(effectiveCostClass("delivery", null)).toBe("capex");
    expect(effectiveCostClass("delivery", "bogus")).toBe("capex");
  });

  it("retention held is retention_pct of contract value", () => {
    expect(retentionHeld(1_000_000, 10)).toBe(100_000);
    expect(retentionHeld(1_000_000, null)).toBeNull();
    expect(retentionHeld(1_000_000, 0)).toBeNull();
    expect(retentionHeld(1_000_000, 101)).toBeNull();
  });
});

describe("fac retention release shape (999726)", () => {
  it("a plain invoice is not a FAC release and has no errors", () => {
    const link = facReleaseLink({ invoice_kind: "Supplier", amount: 100 });
    expect(isFacRelease(link)).toBe(false);
    expect(facReleaseShapeErrors(link)).toEqual([]);
    expect(facContractErrors(link, delivery)).toEqual([]);
  });

  it("accepts a release naming the delivery contract FAC", () => {
    expect(facReleaseShapeErrors(release())).toEqual([]);
    expect(facContractErrors(release(), delivery)).toEqual([]);
  });

  it("negative: a release without contract, FAC and amount is refused", () => {
    const errors = facReleaseShapeErrors(facReleaseLink({ invoice_kind: "RetentionRelease" }));
    expect(errors.map((e) => e.path)).toEqual([
      "/data/contract_id", "/data/fac_ref", "/data/fac_date", "/data/amount",
    ]);
  });

  it("negative: O&M alone cannot release retention or a final account", () => {
    for (const kind of ["RetentionRelease", "FinalAccount"]) {
      const errors = facContractErrors(release({ invoice_kind: kind }),
        { ...delivery, role: "om", costClass: "opex" });
      expect(errors.map((e) => e.code)).toEqual(["om_cannot_release_alone"]);
    }
  });

  it("negative: a supply/other contract cannot release retention", () => {
    const errors = facContractErrors(release(), { ...delivery, role: "supply" });
    expect(errors.map((e) => e.code)).toEqual(["fac_delivery_contract_required"]);
  });

  it("negative: release before FAC is recorded on the contract is refused", () => {
    const errors = facContractErrors(release(), { ...delivery, facRef: null, facDate: null });
    expect(errors.map((e) => e.code)).toEqual(["fac_not_recorded"]);
  });

  it("negative: FAC ref/date mismatch with the contract is refused", () => {
    expect(facContractErrors(release({ fac_ref: "FAC-9" }), delivery).map((e) => e.code))
      .toEqual(["fac_mismatch"]);
    expect(facContractErrors(release({ fac_date: "2026-11-01" }), delivery).map((e) => e.code))
      .toEqual(["fac_mismatch"]);
  });

  it("negative: OPEX release on a CAPEX delivery contract is refused", () => {
    const errors = facContractErrors(release({ cost_class: "opex" }), delivery);
    expect(errors.map((e) => e.code)).toEqual(["cost_class_mismatch"]);
  });

  it("negative: release with no retention configured is refused", () => {
    const errors = facContractErrors(release(), { ...delivery, retentionPct: null });
    expect(errors.map((e) => e.code)).toEqual(["retention_not_configured"]);
  });

  it("negative: cumulative releases above the retention held are refused", () => {
    expect(cumulativeRetentionError(release(), 60_000, 100_000)).toBeNull();
    expect(cumulativeRetentionError(release({ amount: 40_001 }), 60_000, 100_000)?.code)
      .toBe("retention_over_released");
    expect(cumulativeRetentionError(release({ invoice_state: "Cancelled" }), 100_000, 100_000))
      .toBeNull();
  });
});

describe("final account and bonds (999726)", () => {
  it("accepts a final account after FAC with the bond released", () => {
    const link = release({ invoice_kind: "FinalAccount", amount: 990_000 });
    expect(facContractErrors(link, delivery)).toEqual([]);
  });

  it("negative: final account while the bond is still held is refused", () => {
    const link = release({ invoice_kind: "FinalAccount", amount: 10_000 });
    const errors = facContractErrors(link, { ...delivery, bondReleasedDate: null });
    expect(errors.map((e) => e.code)).toEqual(["bond_not_released"]);
  });

  it("negative: final account above the recorded final account is refused", () => {
    const link = release({ invoice_kind: "FinalAccount", amount: 990_001 });
    expect(facContractErrors(link, delivery).map((e) => e.code)).toEqual(["final_account_over"]);
  });

  it("negative: bond release before FAC, and O&M bond release alone, are refused", () => {
    expect(bondFinalAccountErrors({
      role: "delivery", facDate: null, bondAmount: 50_000,
      bondReleasedDate: "2026-12-05", finalAccountDate: null,
    }).map((e) => e.code)).toEqual(["bond_release_before_fac"]);
    expect(bondFinalAccountErrors({
      role: "delivery", facDate: "2026-12-10", bondAmount: 50_000,
      bondReleasedDate: "2026-12-05", finalAccountDate: null,
    }).map((e) => e.code)).toEqual(["bond_release_before_fac"]);
    expect(bondFinalAccountErrors({
      role: "om", facDate: "2026-12-01", bondAmount: 50_000,
      bondReleasedDate: "2026-12-05", finalAccountDate: null,
    }).map((e) => e.code)).toEqual(["om_cannot_release_alone"]);
    expect(bondFinalAccountErrors({
      role: "delivery", facDate: "2026-12-01", bondAmount: 50_000,
      bondReleasedDate: null, finalAccountDate: "2026-12-20",
    }).map((e) => e.code)).toEqual(["bond_not_released"]);
    expect(bondFinalAccountErrors({
      role: "delivery", facDate: "2026-12-01", bondAmount: 50_000,
      bondReleasedDate: "2026-12-05", finalAccountDate: "2026-12-20",
    })).toEqual([]);
  });
});

describe("dlp fault routing to the executing contractor (999726)", () => {
  const routed = {
    claimStatus: "Raised", contractorRecordId: "exec-1",
    contractRole: "delivery", executingContractorId: "exec-1", hasContract: true,
  };
  it("accepts a fault routed to the executing contractor; no claim, no rule", () => {
    expect(dlpRoutingErrors(routed)).toEqual([]);
    expect(dlpRoutingErrors({ ...routed, claimStatus: "None", hasContract: false })).toEqual([]);
    expect(dlpRoutingErrors({ ...routed, claimStatus: "Resolved", contractorRecordId: "om-1" })).toEqual([]);
  });

  it("negative: a fault routed to O&M or another contractor is refused", () => {
    expect(dlpRoutingErrors({ ...routed, contractorRecordId: "om-1" }).map((e) => e.code))
      .toEqual(["dlp_route_executing_contractor"]);
    expect(dlpRoutingErrors({ ...routed, contractorRecordId: null }).map((e) => e.code))
      .toEqual(["dlp_route_executing_contractor"]);
  });

  it("negative: a fault over the O&M contract, or with no contract, is refused", () => {
    expect(dlpRoutingErrors({ ...routed, contractRole: "om" }).map((e) => e.code))
      .toEqual(["dlp_not_om_contract"]);
    expect(dlpRoutingErrors({ ...routed, hasContract: false }).map((e) => e.code))
      .toEqual(["dlp_contract_required"]);
    expect(dlpRoutingErrors({ ...routed, executingContractorId: null }).map((e) => e.code))
      .toEqual(["dlp_executing_contractor_missing"]);
  });
});

describe("delivery closing without O&M (999726)", () => {
  it("accepts closing with an O&M contract; termination and O&M closing are free", () => {
    expect(deliveryCloseErrors({ role: "delivery", toState: "closed", hasOmContract: true })).toEqual([]);
    expect(deliveryCloseErrors({ role: "delivery", toState: "terminated", hasOmContract: false })).toEqual([]);
    expect(deliveryCloseErrors({ role: "om", toState: "closed", hasOmContract: false })).toEqual([]);
  });

  it("negative: delivery closing without O&M is refused", () => {
    expect(deliveryCloseErrors({ role: "delivery", toState: "closed", hasOmContract: false })
      .map((e) => e.code)).toEqual(["delivery_close_without_om"]);
  });
});

describe("warehouse_serials lifecycle and capitalization (999726)", () => {
  const serial = {
    id: "s1", lifecycleState: "in_service", replacedBySerialId: null,
    replacementSameItem: null, capitalizedAt: "2026-12-02",
    capitalizedValue: 12_000, costClass: "capex",
  };
  it("accepts a capitalized in-service CAPEX serial and a replaced serial", () => {
    expect(serialLifecycleErrors(serial)).toEqual([]);
    expect(serialLifecycleErrors({
      ...serial, lifecycleState: "replaced", replacedBySerialId: "s2",
      replacementSameItem: true, capitalizedAt: null, capitalizedValue: null,
    })).toEqual([]);
  });

  it("negative: replaced without replaced_by, self-replacement, wrong item", () => {
    expect(serialLifecycleErrors({
      ...serial, lifecycleState: "replaced", capitalizedAt: null,
    }).map((e) => e.code)).toEqual(["serial_replaced_by_required"]);
    expect(serialLifecycleErrors({
      ...serial, lifecycleState: "replaced", replacedBySerialId: "s1",
      replacementSameItem: true, capitalizedAt: null,
    }).map((e) => e.code)).toEqual(["serial_replaced_by_self"]);
    expect(serialLifecycleErrors({
      ...serial, lifecycleState: "replaced", replacedBySerialId: "s2",
      replacementSameItem: false, capitalizedAt: null,
    }).map((e) => e.code)).toEqual(["serial_replacement_item_mismatch"]);
    expect(serialLifecycleErrors({
      ...serial, lifecycleState: "in_stock", replacedBySerialId: "s2",
      replacementSameItem: true, capitalizedAt: null,
    }).map((e) => e.code)).toEqual(["serial_replaced_lifecycle"]);
  });

  it("negative: OPEX capitalization and capitalizing stock are refused", () => {
    expect(serialLifecycleErrors({ ...serial, costClass: "opex" }).map((e) => e.code))
      .toEqual(["serial_capitalize_capex"]);
    expect(serialLifecycleErrors({ ...serial, lifecycleState: "in_stock" }).map((e) => e.code))
      .toEqual(["serial_capitalize_lifecycle"]);
    expect(serialLifecycleErrors({ ...serial, capitalizedValue: null }).map((e) => e.code))
      .toEqual(["serial_capitalize_value"]);
    expect(serialLifecycleErrors({ ...serial, lifecycleState: "bogus", capitalizedAt: null })
      .map((e) => e.code)).toEqual(["serial_lifecycle_invalid"]);
  });
});

describe("om fac summary (999726)", () => {
  it("totals CAPEX/OPEX, retention, bonds, final accounts and assets", () => {
    const summary = summarizeOmFac({
      contracts: [
        { role: "delivery", cost_class: null, contract_value: 1_000_000, retention_pct: 10, bond_amount: 50_000, bond_released: true, fac_recorded: true, final_account_amount: 990_000 },
        { role: "om", cost_class: null, contract_value: 200_000, retention_pct: null, bond_amount: 10_000, bond_released: false, fac_recorded: false, final_account_amount: null },
      ],
      retentionReleased: 40_000, capitalizedAssets: 3, capitalizedValue: 36_000,
      dlpOpenFaults: 2, dlpRoutedToExecuting: 2,
    });
    expect(summary).toEqual({
      contracts: 2, delivery_contracts: 1, om_contracts: 1,
      capex_value: 1_000_000, opex_value: 200_000,
      retention_held: 100_000, retention_released: 40_000, retention_remaining: 60_000,
      bonds_held: 10_000, bonds_released: 50_000,
      final_accounts: 1, final_account_value: 990_000,
      capitalized_assets: 3, capitalized_value: 36_000,
      dlp_open_faults: 2, dlp_routed_to_executing: 2,
    });
  });
});

describe("fac sequence, spare custody and reconciliation (999726)", () => {
  it("negative financial: no release without O&M recommendation or Delivery financial approval", () => {
    expect(facContractErrors(release(), { ...delivery, omRecommendationRef: null })
      .map((e) => e.code)).toContain("fac_om_recommendation_required");
    expect(facContractErrors(release(), { ...delivery, omRecommendationDate: "2026-12-02" })
      .map((e) => e.code)).toContain("fac_before_om_recommendation");
    expect(facContractErrors(release(), { ...delivery, deliveryFinancialApprovedAt: null })
      .map((e) => e.code)).toContain("delivery_financial_approval_required");
    expect(facSequenceErrors({
      facRef: "FAC-1", facDate: "2026-12-01", omRecommendationRef: null,
      omRecommendationDate: null, deliveryFinancialApprovedAt: null,
      contractorAccessWithdrawnAt: null,
    }).map((e) => e.code)).toEqual(["fac_om_recommendation_required"]);
    expect(facSequenceErrors({
      facRef: null, facDate: null, omRecommendationRef: "OM-REC-1",
      omRecommendationDate: "2026-11-28",
      deliveryFinancialApprovedAt: "2026-12-03T00:00:00Z",
      contractorAccessWithdrawnAt: "2026-12-06T00:00:00Z",
    }).map((e) => e.code)).toEqual([
      "financial_approval_before_fac", "access_withdrawal_before_fac",
    ]);
    expect(deliveryCloseErrors({
      role: "delivery", toState: "closed", hasOmContract: true,
      contractorAccessWithdrawn: false,
    }).map((e) => e.code)).toEqual(["contractor_access_not_withdrawn"]);
  });

  it("dlp fault keeps origin_project_id and asset_id to warehouse_serials", () => {
    const routed = {
      claimStatus: "Raised", contractorRecordId: "exec-1", contractRole: "delivery",
      executingContractorId: "exec-1", hasContract: true,
      originProjectId: "proj-1", contractOriginProjectId: "proj-1",
      assetId: "serial-1", assetExists: true,
    };
    expect(dlpRoutingErrors(routed)).toEqual([]);
    expect(dlpRoutingErrors({ ...routed, originProjectId: "proj-2" }).map((e) => e.code))
      .toContain("dlp_origin_project_mismatch");
    expect(dlpRoutingErrors({ ...routed, assetId: null }).map((e) => e.code))
      .toContain("dlp_asset_required");
    expect(dlpRoutingErrors({ ...routed, assetExists: false }).map((e) => e.code))
      .toContain("dlp_asset_unknown");
  });

  it("rejected or pending spare never takes custody; accepted tagged spare does", () => {
    const spare = {
      isSpare: true, contractId: "c-1", siteId: "s-1", qty: 2,
      serialNo: "SN-1", lotNo: "LOT-1", acceptanceState: "accepted",
      custodyHolderId: "holder-1", previousCustodyHolderId: null,
    };
    expect(spareCustodyErrors(spare)).toEqual([]);
    expect(spareCustodyErrors({ ...spare, acceptanceState: "rejected" }).map((e) => e.code))
      .toEqual(["spare_custody_accepted_only"]);
    expect(spareCustodyErrors({ ...spare, acceptanceState: "pending" }).map((e) => e.code))
      .toEqual(["spare_custody_accepted_only"]);
    expect(spareCustodyErrors({ ...spare, contractId: null, serialNo: null, lotNo: null })
      .map((e) => e.code)).toEqual(["spare_contract_required", "spare_serial_or_lot_required"]);
  });

  it("material reconciliation: contractual/received/installed/consumed/remaining/surplus/damaged", () => {
    expect(materialReconciliation({
      contractual: 100, received: 110, installed: 80, consumed: 10, damaged: 5,
    })).toEqual({
      contractual: 100, received: 110, installed: 80, consumed: 10,
      remaining: 15, surplus: 10, damaged: 5, flags: ["received_over_contractual"],
    });
    expect(materialReconciliation({
      contractual: 100, received: 50, installed: 45, consumed: 10, damaged: 60,
    }).flags).toEqual([
      "negative_remaining", "damaged_over_received", "installed_consumed_over_received",
    ]);
  });
});

// Folded from #4471 (999726) into #4482.
describe('O&M FAC retention settings (999726)', () => {
  it('defaults OFF with zero-critical and contractor routing guards on', () => {
    expect(omFacRetentionSettings(null)).toEqual({
      enabled: false,
      requireZeroCriticalSnags: true,
      autoRouteDlpFaultToContractor: true,
      defaultRetentionPct: 0,
      costClassRules: { warranty: 'OPEX', postWarranty: 'OPEX', capitalReplacement: 'CAPEX' },
    });
  });

  it('computes retention from contract value and percent only', () => {
    expect(retentionAmount(1_000_000, 5)).toBe(50_000);
    expect(retentionAmount(1_000_000, 0)).toBe(0);
    expect(retentionAmount(1_000_000, 150)).toBe(1_000_000);
  });
});

describe('O&M FAC gate (999726)', () => {
  const ready = {
    enabled: true,
    recommendedBy: 'om-user',
    approvedBy: 'delivery-user',
    criticalSnagsOpen: 0,
    exceptionRef: null,
    requireZeroCriticalSnags: true,
  };

  it('is ready only after O&M recommendation and independent Delivery approval', () => {
    expect(facMissing(ready)).toEqual([]);
    expect(facMissing({ ...ready, recommendedBy: null })).toContain('om_recommendation');
    expect(facMissing({ ...ready, approvedBy: null })).toContain('delivery_approval');
  });

  it('negative: recommender cannot approve and critical snags block without exception', () => {
    expect(facMissing({ ...ready, approvedBy: 'om-user' })).toContain('independent_approval');
    expect(facMissing({ ...ready, criticalSnagsOpen: 2 })).toContain('zero_critical_snags');
    expect(facMissing({ ...ready, criticalSnagsOpen: 2, exceptionRef: 'STEERING-1' }))
      .not.toContain('zero_critical_snags');
  });
});

describe('warranty fault routing (999726)', () => {
  const settings = omFacRetentionSettings({ enabled: true });

  it('routes inside DLP to the executing contractor as OPEX', () => {
    expect(warrantyFaultRoute({
      faultDate: '2026-12-26', dlpStartDate: '2026-01-01', dlpEndDate: '2027-01-01',
      facDate: null, capitalReplacement: false,
    }, settings)).toEqual({
      insideDlp: true, routeTo: 'EXECUTING_CONTRACTOR', owningUnit: 'DELIVERY',
      costClass: 'OPEX', canExecute: false,
    });
  });

  it('routes after DLP or FAC to O&M; capital replacement is CAPEX', () => {
    expect(warrantyFaultRoute({
      faultDate: '2027-02-01', dlpStartDate: '2026-01-01', dlpEndDate: '2027-01-01',
      facDate: null, capitalReplacement: false,
    }, settings).routeTo).toBe('OM');
    expect(warrantyFaultRoute({
      faultDate: '2026-12-26', dlpStartDate: '2026-01-01', dlpEndDate: '2027-01-01',
      facDate: '2026-12-20', capitalReplacement: true,
    }, settings)).toMatchObject({ insideDlp: false, routeTo: 'OM', costClass: 'CAPEX' });
  });
});
