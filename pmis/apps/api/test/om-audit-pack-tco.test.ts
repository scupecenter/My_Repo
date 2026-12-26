import { describe, expect, it } from "vitest";
import {
  OM_AUDIT_CAN_EXECUTE, buildAuditPack, omAuditPackSchema, redactRow,
} from "../src/om/om-audit-pack";

/** Items 36/40/46 acceptance (pure layer; DB door tests run in CI exact-head). */
describe("om audit pack + tco items 36/40/46", () => {
  it("can_execute is hard false", () => {
    expect(OM_AUDIT_CAN_EXECUTE).toBe(false);
  });

  it("46: customer/regulator redaction hides price/contact/internal", () => {
    expect(redactRow({ name: "A", price: 9, contact: "x", internal_note: "y" }, "customer"))
      .toEqual({ name: "A" });
    expect(redactRow({ name: "A", price: 9 }, "internal")).toEqual({ name: "A", price: 9 });
  });

  it("46: pack manifest hashes every file and the pack; ZIP is real", () => {
    const pack = buildAuditPack({
      audience: "regulator", projectId: "p1",
      rows: [{ name: "A", price: 9, contact: "x" }],
      generatedAt: "2026-12-26T00:00:00Z",
    });
    expect((pack.manifest.files as unknown[]).length).toBe(3);
    expect(pack.manifest.pack_sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(pack.zip.subarray(0, 2).toString()).toBe("PK");
    expect(pack.csvText).not.toContain("price");
    expect(pack.manifest.signature).toBeUndefined();
  });

  it("46: signing only through the injected KMS/HSM door, never fake", () => {
    const pack = buildAuditPack({
      audience: "internal", projectId: null, rows: [],
      generatedAt: "2026-12-26T00:00:00Z", sign: (sha) => `sig:${sha.slice(0, 8)}`,
    });
    expect(String(pack.manifest.signature)).toMatch(/^sig:[0-9a-f]{8}$/);
  });

  it("body is strict with closed audience", () => {
    expect(() => omAuditPackSchema.parse({
      region_id: 1, audience: "public", rows: [],
    })).toThrow();
    expect(omAuditPackSchema.parse({ region_id: 1, audience: "customer", rows: [] }).audience)
      .toBe("customer");
  });
});
