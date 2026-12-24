import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  AUTHORITY_DECISION_KINDS, DEFAULT_AUTHORITY_MATRIX, authorityMatrixErrors,
  mergeAuthorityMatrix, resolveAuthority,
} from "../src/pmo-governance/authority-matrix.rules";
import { delegationCalc, resolveSteeringSettings } from "../src/steering-committee/steering-committee.rules";

const enabled = () => mergeAuthorityMatrix({
  enabled: true,
  rows: DEFAULT_AUTHORITY_MATRIX.rows.map((r) => r.kind === "change"
    ? { ...r, max_amount: 1000, currency: "LYD", max_schedule_days: 14, tolerance_pct: 10,
        approver_roles: ["pmo_manager"], recommender_roles: ["project_manager"], notify_roles: ["sponsor"] }
    : r),
});

describe("Authority & Tolerance Matrix (12705)", () => {
  it("defaults off, complete per kind, gates always committee", () => {
    expect(DEFAULT_AUTHORITY_MATRIX.enabled).toBe(false);
    expect(DEFAULT_AUTHORITY_MATRIX.rows.map((r) => r.kind)).toEqual([...AUTHORITY_DECISION_KINDS]);
    expect(authorityMatrixErrors(DEFAULT_AUTHORITY_MATRIX)).toEqual([]);
    expect(resolveAuthority(DEFAULT_AUTHORITY_MATRIX, { kind: "change", amount: 10 ** 9 }).route).toBe("pmo");
  });
  it("routes inside financial and time tolerance to PMO with named roles", () => {
    const a = resolveAuthority(enabled(), { kind: "change", amount: 1100, currency: "LYD", schedule_delta_days: 15 });
    expect(a).toMatchObject({ route: "pmo", within_tolerance: true, approver_roles: ["pmo_manager"],
      recommender_roles: ["project_manager"], notify_roles: ["sponsor"] });
  });
  it("escalates over tolerance, currency mismatch and gates to steering", () => {
    expect(resolveAuthority(enabled(), { kind: "change", amount: 1101, currency: "LYD" }))
      .toMatchObject({ route: "steering_committee", reasons: ["amount_over_tolerance"], amount_over: 101 });
    expect(resolveAuthority(enabled(), { kind: "change", schedule_delta_days: 16 }).reasons)
      .toEqual(["schedule_over_tolerance"]);
    expect(resolveAuthority(enabled(), { kind: "change", amount: 1, currency: "USD" }).reasons)
      .toEqual(["currency_mismatch"]);
    expect(resolveAuthority(enabled(), { kind: "gate_pmbok" }).reasons).toContain("kind_always_committee");
    expect(resolveAuthority(enabled(), { kind: "investment", amount: 1 }).reasons)
      .toEqual(["no_pmo_financial_tolerance"]);
  });
  it("validates duplicates, missing kinds and currency pairing", () => {
    const bad = mergeAuthorityMatrix({ enabled: true, rows: [
      { ...DEFAULT_AUTHORITY_MATRIX.rows[0]!, max_amount: 5, currency: null },
      { ...DEFAULT_AUTHORITY_MATRIX.rows[0]! }] });
    expect(authorityMatrixErrors(bad)).toContain("currency_required:business_case");
    const dup = { enabled: true, rows: [...DEFAULT_AUTHORITY_MATRIX.rows, DEFAULT_AUTHORITY_MATRIX.rows[0]!] };
    expect(authorityMatrixErrors(dup)).toContain("duplicate_kind:business_case");
  });
  it("steering delegation routing follows the matrix when enabled, global limits otherwise", () => {
    const cfg = resolveSteeringSettings([]);
    expect(delegationCalc(cfg, { kind: "change", amount: 5000 }, enabled()).exceeds_pmo_delegation).toBe(true);
    expect(delegationCalc(cfg, { kind: "change", amount: 500 }, enabled()).exceeds_pmo_delegation).toBe(false);
    expect(delegationCalc(cfg, { kind: "change", schedule_delta_days: 30 }).exceeds_pmo_delegation).toBe(true);
  });
  it("migration declares the settings-engine key with screen and mirror", () => {
    const mig = readFileSync(join(__dirname, "..", "prisma", "migrations",
      "12705_authority_tolerance_matrix", "migration.sql"), "utf8");
    const mirror = readFileSync(join(__dirname, "..", "..", "..", "db", "sql",
      "12705_authority_tolerance_matrix.sql"), "utf8");
    expect(mirror).toBe(mig);
    expect(mig).toContain("'governance.authority_matrix'");
    expect(mig).toContain("'admin_save_setting'");
    expect(mig).toContain("'/settings/approval-limits'");
    const guard = readFileSync(join(__dirname, "..", "prisma", "migrations",
      "99964_authority_matrix_registry_guard", "migration.sql"), "utf8");
    const guardMirror = readFileSync(join(__dirname, "..", "..", "..", "db", "sql",
      "99964_authority_matrix_registry_guard.sql"), "utf8");
    expect(guardMirror).toBe(guard);
    expect(guard).toContain("'governance.authority_matrix'");
    expect(guard).toContain("settings_registry");
  });
});
