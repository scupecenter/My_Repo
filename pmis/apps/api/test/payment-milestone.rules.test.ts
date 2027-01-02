import { describe, expect, it } from "vitest";
import {
  cumulativePctError,
  isPaymentMilestone,
  paymentMilestoneLink,
  paymentMilestoneSettings,
  paymentMilestoneShapeErrors,
  milestoneAutoDate,
  paymentMilestoneMissing,
  summarizePaymentMilestones,
  weightedProgress,
} from "../src/finance-hub/payment-milestone.rules";

/**
 * Payment Milestone linked to contract/PO/IPC (migration 999997): pure rules.
 * The link is validated from Settings (default ON since SEC-VIDEO14-P4); an IPC is an
 * Invoices record with invoice_kind IPC over the existing register and Outbox.
 */
describe("payment milestone settings (999997)", () => {
  it("defaults ON since SEC-VIDEO14-P4: tranches validated, weight stays display only", () => {
    expect(paymentMilestoneSettings(null)).toEqual({ enabled: true, weightComputational: false });
    expect(paymentMilestoneSettings({})).toEqual({ enabled: true, weightComputational: false });
    expect(paymentMilestoneSettings({ payment_milestones: false })).toEqual({ enabled: false, weightComputational: false });
    expect(paymentMilestoneSettings({ payment_milestones: true })).toEqual({ enabled: true, weightComputational: false });
    expect(paymentMilestoneSettings({ payment_milestones: true, payment_milestone_weight_computational: true }))
      .toEqual({ enabled: true, weightComputational: true });
  });
});

describe("payment milestone link shape (999997)", () => {
  it("a plain invoice is not a payment milestone and has no errors", () => {
    const link = paymentMilestoneLink({ invoice_kind: "Supplier", amount: 100 });
    expect(isPaymentMilestone(link)).toBe(false);
    expect(paymentMilestoneShapeErrors(link)).toEqual([]);
  });

  it("accepts a tranche linked to a milestone and an existing order (PO)", () => {
    const link = paymentMilestoneLink({
      milestone_code: "MS4", procurement_record_id: "po-1", payment_milestone_pct: 30, invoice_kind: "IPC", ipc_no: "IPC-1",
    });
    expect(link.isIpc).toBe(true);
    expect(paymentMilestoneShapeErrors(link)).toEqual([]);
  });

  it("accepts a contract link instead of an order", () => {
    const link = paymentMilestoneLink({ milestone_code: "MS4", contract_id: "c-1", payment_milestone_pct: "25" });
    expect(paymentMilestoneShapeErrors(link)).toEqual([]);
  });

  it("negative: an IPC without milestone, order/contract and percent is refused", () => {
    const errors = paymentMilestoneShapeErrors(paymentMilestoneLink({ invoice_kind: "IPC" }));
    expect(errors.map((e) => e.path)).toEqual([
      "/data/milestone_code", "/data/procurement_record_id", "/data/payment_milestone_pct",
    ]);
  });

  it("negative: percent outside (0,100] is refused", () => {
    for (const pct of [0, -5, 100.5, "x"]) {
      const errors = paymentMilestoneShapeErrors(paymentMilestoneLink({
        milestone_code: "MS4", procurement_record_id: "po-1", payment_milestone_pct: pct,
      }));
      expect(errors.map((e) => e.code)).toContain("payment_milestone_pct");
    }
  });

  it("negative: cumulative tranches over 100% for the milestone on the order are refused", () => {
    const link = paymentMilestoneLink({ milestone_code: "MS4", procurement_record_id: "po-1", payment_milestone_pct: 30 });
    expect(cumulativePctError(link, 70)).toBeNull();
    const over = cumulativePctError(link, 80);
    expect(over?.code).toBe("payment_milestone_over_100");
    // A cancelled tranche frees its percent.
    const cancelled = paymentMilestoneLink({
      milestone_code: "MS4", procurement_record_id: "po-1", payment_milestone_pct: 30, invoice_state: "Cancelled",
    });
    expect(cumulativePctError(cancelled, 80)).toBeNull();
  });
});

describe("payment milestone summary and computational weight (999997)", () => {
  const tranches = [
    { milestone_code: "MS4", pct: 30, amount: 300, approved: true, is_ipc: true, weight_value: 20 },
    { milestone_code: "MS4", pct: 30, amount: 300, approved: false, is_ipc: true, weight_value: 20 },
    { milestone_code: "MS5", pct: 50, amount: 500, approved: true, is_ipc: false, weight_value: null },
  ];

  it("weight is display only while the computational switch is OFF", () => {
    const rows = summarizePaymentMilestones(tranches, { enabled: true, weightComputational: false });
    expect(rows[0]).toMatchObject({
      milestone_code: "MS4", tranches: 2, ipc_tranches: 2, total_pct: 60, approved_pct: 30,
      amount: 600, approved_amount: 300, milestone_weight_value: 20,
      computational_weight_pct: null, earned_weight_pct: null,
    });
  });

  it("weight counts computationally only while the switch is ON", () => {
    const rows = summarizePaymentMilestones(tranches, { enabled: true, weightComputational: true });
    // Half the tranche percent is approved, so half the milestone weight is earned.
    expect(rows[0]).toMatchObject({ computational_weight_pct: 20, earned_weight_pct: 10 });
    // No counting weight on the milestone: nothing computational is invented.
    expect(rows[1]).toMatchObject({ milestone_code: "MS5", computational_weight_pct: null, earned_weight_pct: null });
  });
});

describe("folded #4451 WBS payment leg (999997)", () => {
  it("refuses payment without PO, approved IPC or independent approval", () => {
    expect(paymentMilestoneMissing({
      paymentMilestone: true, poValid: false, ipcApproved: false,
      ipcNamesPo: false, ipcCoversAmount: false,
      approvedBy: null, createdBy: "u1",
    })).toEqual(["valid_po", "approved_ipc", "approval"]);
    expect(paymentMilestoneMissing({
      paymentMilestone: true, poValid: true, ipcApproved: true,
      ipcNamesPo: true, ipcCoversAmount: true,
      approvedBy: "u1", createdBy: "u1",
    })).toEqual(["independent_approval"]);
    expect(paymentMilestoneMissing({
      paymentMilestone: true, poValid: true, ipcApproved: true,
      ipcNamesPo: true, ipcCoversAmount: true,
      approvedBy: "u2", createdBy: "u1",
    })).toEqual([]);
  });

  it("gives no progress while the weight is not computational; auto-dates from the latest source", () => {
    expect(weightedProgress([
      { weight: 20, computational: false, countsInWeight: true, completion: 1 },
    ])).toBeNull();
    expect(weightedProgress([
      { weight: 20, computational: true, countsInWeight: true, completion: 0.5 },
      { weight: 30, computational: true, countsInWeight: true, completion: 1 },
    ])).toBe(80);
    expect(milestoneAutoDate({ cpm: "2027-01-10", predecessor: "2027-01-12", task: null }))
      .toEqual({ date: "2027-01-12", source: "predecessor" });
    expect(milestoneAutoDate({ cpm: null, predecessor: null, task: null }))
      .toEqual({ date: null, source: null });
  });
});
