import { describe, expect, it } from "vitest";
import { invoicesSummary, staleSummary, warehousePending } from "../src/dashboard/dashboard-ops.rules";

describe("L4 dashboard rules", () => {
  it("invoices: late, due soon, no due date and ages", () => {
    const r = invoicesSummary([
      { days_to_due: -3, age_days: 40 },
      { days_to_due: -40, age_days: 80 },
      { days_to_due: 0, age_days: 5 },
      { days_to_due: 7, age_days: 1 },
      { days_to_due: 20, age_days: 2 },
      { days_to_due: null, age_days: null },
    ]);
    expect(r).toMatchObject({ open: 6, overdue: 2, due_soon: 2, no_due_date: 1 });
    expect(r.overdue_aging.oldest_days).toBe(40);
    expect(r.age_aging.total).toBe(5);
  });
  it("warehouse: only entry, review and approval, in flow order", () => {
    const r = warehousePending([
      { state: "in_review", days: 3 },
      { state: "entry", days: 10 },
      { state: "entry", days: null },
      { state: "approved", days: 90 },
    ]);
    expect(r.pending).toBe(3);
    expect(r.by_state).toEqual([{ state: "entry", count: 2 }, { state: "in_review", count: 1 }]);
    expect(r.aging.oldest_days).toBe(10);
  });
  it("stale: 30 days or more, per register", () => {
    const r = staleSummary([
      { register_key: "risks", days_idle: 30 },
      { register_key: "risks", days_idle: 29 },
      { register_key: "issues", days_idle: 100 },
      { register_key: "issues", days_idle: null },
      { register_key: "other", days_idle: 500 },
    ]);
    expect(r.risks).toEqual({ open: 2, stale: 1 });
    expect(r.issues).toEqual({ open: 2, stale: 1 });
    expect(r.idle_aging.total).toBe(2);
  });
});

import { registersOpenSummary } from "../src/dashboard/dashboard-ops.rules";

describe("L4 open registers card rules", () => {
  const row = (k: string, state: string, days: number | null, o: { due?: string | null; overdue?: boolean; idle?: boolean } = {}) =>
    ({ register_key: k, name_en: k, name_ar: null, state, days, due_field: o.due === undefined ? null : o.due, overdue: o.overdue ?? false, idle: o.idle ?? false });
  it("counts waiting records per register, most waiting first, the oldest age, and leaves approved or voided ones out", () => {
    const r = registersOpenSummary([row("b", "entry", 3), row("a", "in_review", 10), row("a", "in_approval", 4), row("a", "approved", 99), row("c", "voided", 5), row("b", "entry", null)]);
    expect(r.total).toBe(4);
    expect(r.registers.map((x) => [x.register_key, x.waiting])).toEqual([["a", 2], ["b", 2]]);
    expect(r.registers[0]).toMatchObject({ in_review: 1, in_approval: 1, entry: 0, oldest_days: 10 });
    expect(r.registers[1]).toMatchObject({ entry: 2, oldest_days: 3 });
  });
  it("counts idle ones, and overdue only where the register has a due date field", () => {
    const r = registersOpenSummary([
      row("a", "entry", 40, { due: "due_date", overdue: true, idle: true }),
      row("a", "in_review", 2, { due: "due_date" }),
      row("b", "entry", 50, { idle: true, overdue: true }),
    ]);
    expect(r.registers.find((x) => x.register_key === "a")).toMatchObject({ overdue: 1, idle: 1, due_field: "due_date" });
    expect(r.registers.find((x) => x.register_key === "b")).toMatchObject({ overdue: null, idle: 1, due_field: null });
    expect(r.overdue).toBe(1);
    expect(r.idle).toBe(2);
  });
  it("is empty when nothing waits", () => {
    expect(registersOpenSummary([])).toEqual({ total: 0, overdue: 0, idle: 0, registers: [] });
  });
});
