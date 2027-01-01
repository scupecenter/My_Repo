import { describe, expect, it } from "vitest";
import {
  PAYMENT_GUARD_DEFAULTS, combinedPayableVerdict, milestonePayable, payableVerdict,
  paymentGuardSettings, paymentGuardSettingsErrors,
} from "../src/finance-hub/payment-guard.rules";

/** SEC-VIDEO14-P4: pure payment-guard rules (server recalculation, secure defaults). */
describe("payment guard settings (SEC-VIDEO14-P4)", () => {
  it("defaults are secure: block on, order/contract required, receipt required, milestones on, dual approval", () => {
    expect(PAYMENT_GUARD_DEFAULTS.block_payment).toBe(true);
    expect(PAYMENT_GUARD_DEFAULTS.require_order_or_contract).toBe(true);
    expect(PAYMENT_GUARD_DEFAULTS.require_receipt).toBe(true);
    expect(PAYMENT_GUARD_DEFAULTS.payment_milestones).toBe(true);
    expect(PAYMENT_GUARD_DEFAULTS.exception_required_approvals).toBe(2);
    expect(paymentGuardSettings(null)).toEqual(PAYMENT_GUARD_DEFAULTS);
    expect(paymentGuardSettings({ block_payment: "yes", exception_required_approvals: 1 }))
      .toMatchObject({ block_payment: true, exception_required_approvals: 2 });
  });

  it("validation refuses unknown keys, single approval and bad currency", () => {
    const bad = paymentGuardSettingsErrors({ ...PAYMENT_GUARD_DEFAULTS, exception_required_approvals: 1, default_currency: "lyd", nope: 1 });
    expect(bad.map((e) => e.path)).toEqual(expect.arrayContaining(["/exception_required_approvals", "/default_currency", "/nope"]));
    expect(paymentGuardSettingsErrors(PAYMENT_GUARD_DEFAULTS)).toEqual([]);
  });

  it("approver module is restricted to the valid list and advance/retention are validated", () => {
    expect(PAYMENT_GUARD_DEFAULTS.deduct_advance).toBe(true);
    expect(PAYMENT_GUARD_DEFAULTS.retention_pct).toBe(0);
    const bad = paymentGuardSettingsErrors({
      ...PAYMENT_GUARD_DEFAULTS, exception_approver_module: "invoices",
      deduct_advance: "yes", retention_pct: 101,
    });
    expect(bad.map((e) => e.path)).toEqual(expect.arrayContaining([
      "/exception_approver_module", "/deduct_advance", "/retention_pct",
    ]));
    expect(paymentGuardSettings({ exception_approver_module: "invoices", retention_pct: 500 }))
      .toMatchObject({ exception_approver_module: "admin.settings", retention_pct: 0 });
  });
});

describe("server-recalculated payable (SEC-VIDEO14-P4)", () => {
  const cfg = PAYMENT_GUARD_DEFAULTS;
  it("a claimed amount within the received value passes; a tampered amount is blocked", () => {
    const canonical = { ordered_value: 1000, received_value: 800, already_paid: 300, currency: "LYD" };
    expect(payableVerdict(cfg, 500, "LYD", canonical)).toMatchObject({ ok: true, payable: 500, ceiling: 800 });
    expect(payableVerdict(cfg, 500.02, "LYD", canonical)).toMatchObject({ ok: false, code: "amount_over_payable" });
    expect(payableVerdict(cfg, 900, "LYD", canonical).ok).toBe(false);
  });

  it("no canonical record, no receipt and currency mismatch never pass", () => {
    expect(payableVerdict(cfg, 10, "LYD", { ordered_value: null, received_value: null, already_paid: 0, currency: null }).code)
      .toBe("no_canonical_record");
    expect(payableVerdict(cfg, 10, "LYD", { ordered_value: 100, received_value: null, already_paid: 0, currency: "LYD" }).code)
      .toBe("no_receipt");
    expect(payableVerdict(cfg, 10, "USD", { ordered_value: 100, received_value: 100, already_paid: 0, currency: "LYD" }).code)
      .toBe("currency_mismatch");
    expect(payableVerdict(cfg, null, "LYD", { ordered_value: 100, received_value: 100, already_paid: 0, currency: "LYD" }).code)
      .toBe("amount_missing");
  });

  it("tolerance and rounding come only from Settings", () => {
    const canonical = { ordered_value: 100, received_value: 100, already_paid: 0, currency: "LYD" };
    expect(payableVerdict(cfg, 100.01, "LYD", canonical).ok).toBe(true);
    expect(payableVerdict({ ...cfg, tolerance_pct: 10 }, 110, "LYD", canonical).ok).toBe(true);
    expect(payableVerdict({ ...cfg, tolerance_amount: 5 }, 105, "LYD", canonical).ok).toBe(true);
  });

  it("milestone tranche payable is the percent of the canonical value less paid tranches", () => {
    expect(milestonePayable(cfg, 250, 30, 1000, 50)).toMatchObject({ ok: true, payable: 250, ceiling: 300 });
    expect(milestonePayable(cfg, 251, 30, 1000, 50).ok).toBe(false);
    expect(milestonePayable(cfg, 10, 30, null, 0).code).toBe("no_canonical_record");
  });
  it("one combined main+milestone verdict: the lower ceiling wins, a single exception covers it", () => {
    const canonical = { ordered_value: 1000, received_value: 1000, already_paid: 0, currency: "LYD" };
    expect(combinedPayableVerdict(cfg, 500, "LYD", canonical, 50))
      .toMatchObject({ ok: true, payable: 500, ceiling: 500 });
    expect(combinedPayableVerdict(cfg, 800, "LYD", canonical, 50))
      .toMatchObject({ ok: false, payable: 500, code: "amount_over_payable" });
    expect(combinedPayableVerdict(cfg, 800, "LYD", canonical, null))
      .toMatchObject({ ok: true, payable: 1000 });
  });

  it("currency falls back to the configured default on both sides (PO-only path)", () => {
    const canonical = { ordered_value: 100, received_value: 100, already_paid: 0, currency: null };
    expect(payableVerdict(cfg, 10, "USD", canonical).code).toBe("currency_mismatch");
    expect(payableVerdict(cfg, 10, null, canonical).ok).toBe(true);
    expect(payableVerdict({ ...cfg, default_currency: "USD" }, 10, "USD", canonical).ok).toBe(true);
  });
});
