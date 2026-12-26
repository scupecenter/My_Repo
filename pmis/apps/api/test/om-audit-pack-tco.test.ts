import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  OM_AUDIT_CAN_EXECUTE, buildAuditPack, omAuditPackSchema, omTcoSchema,
  redactRow,
} from "../src/om/om-audit-pack";

const sql753 = readFileSync(
  resolve(__dirname, "../prisma/migrations/999753_om_audit_tco/migration.sql"), "utf8");
const mirror753 = readFileSync(
  resolve(__dirname, "../../../db/sql/999753_om_audit_tco.sql"), "utf8");

/** Items 36/40/46 acceptance (pure layer; DB door tests run in CI exact-head). */
describe("om audit pack + tco items 36/40/46", () => {
  it("can_execute is hard false", () => {
    expect(OM_AUDIT_CAN_EXECUTE).toBe(false);
  });

  it("46: customer/regulator redaction hides price/contact/internal/costs", () => {
    expect(redactRow(
      { name: "A", price: 9, contact: "x", internal_note: "y",
        fuel_cost: 3, tco_total: 12, monthly_amount: 5 }, "customer"))
      .toEqual({ name: "A" });
    expect(redactRow({ name: "A", price: 9 }, "internal")).toEqual({ name: "A", price: 9 });
  });

  it("46: pack is PDF + Excel + CSV from system rows; manifest hashes all", () => {
    const pack = buildAuditPack({
      audience: "regulator", projectId: "p1",
      rows: [{ dataset: "om_kpi", metric: "uptime_pct", value: 99.5,
               price: 9, contact: "x", tco_total: 12 }],
      datasets: ["om_kpi"], periodFrom: "2026-12-01", periodTo: "2026-12-26",
      generatedAt: "2026-12-26T00:00:00Z",
    });
    const files = pack.manifest.files as { name: string; sha256: string }[];
    expect(files.map((f) => f.name)).toEqual(["summary.pdf", "data.xlsx", "data.csv"]);
    expect(pack.manifest.pack_sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(pack.manifest.source).toBe("system_data");
    expect(pack.pdf.subarray(0, 5).toString()).toBe("%PDF-");
    expect(pack.xlsx.subarray(0, 2).toString()).toBe("PK");
    expect(pack.zip.subarray(0, 2).toString()).toBe("PK");
    expect(pack.csvText).not.toContain("price");
    expect(pack.csvText).not.toContain("tco_total");
    expect(pack.manifest.signature).toBeUndefined();
  });

  it("46: signing only through the injected KMS/HSM door, never fake", () => {
    const pack = buildAuditPack({
      audience: "internal", projectId: null, rows: [],
      generatedAt: "2026-12-26T00:00:00Z", sign: (sha) => `sig:${sha.slice(0, 8)}`,
    });
    expect(String(pack.manifest.signature)).toMatch(/^sig:[0-9a-f]{8}$/);
  });

  it("body is strict, closed audience, and caller-sent rows are refused", () => {
    expect(() => omAuditPackSchema.parse({
      region_id: 1, audience: "public",
    })).toThrow();
    expect(() => omAuditPackSchema.parse({
      region_id: 1, audience: "customer", rows: [{ metric: "forged" }],
    })).toThrow();
    expect(omAuditPackSchema.parse({ region_id: 1, audience: "customer" }).audience)
      .toBe("customer");
    expect(() => omAuditPackSchema.parse({
      region_id: 1, audience: "internal",
      period_from: "2026-12-26", period_to: "2026-12-01",
    })).toThrow();
  });

  it("36/40: TCO query carries period + region; SQL names currency/missing", () => {
    expect(omTcoSchema.parse({ from: "2026-12-01", to: "2026-12-26", region_id: "3" }))
      .toMatchObject({ region_id: 3 });
    expect(() => omTcoSchema.parse({ from: "2026-12-26", to: "2026-12-01" })).toThrow();
    expect(mirror753).toBe(sql753);
    expect(sql753).toContain("caller-sent rows are refused");
    expect(sql753).toContain("om_audit_pack_source");
    expect(sql753).toContain("pdf_base64");
    expect(sql753).toContain("xlsx_base64");
    expect(sql753).toContain("'currency', v_currency");
    expect(sql753).toContain("fuel_price_per_litre");
    expect(sql753).toContain("tco_complete");
    expect(sql753).toContain("'telemetry', telemetry");
    expect(sql753).toContain("energy/TCO report is switched off");
    // Bound to source + actor/region + signing; TCO no double count.
    expect(sql753).toContain("source_sha256");
    expect(sql753).toContain("om_audit_guard");
    expect(sql753).toContain("empty region scope is closed");
    expect(sql753).toContain("signing is required");
    expect(sql753).toContain("downloaded_by");
    expect(sql753).toContain("double_count_guard");
    expect(sql753).toContain("fuel-counted energy is not priced again");
  });
});
