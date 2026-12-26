import { describe, expect, it } from "vitest";
import { OM_GOVERNANCE_SEED, canDecideOm, resolveOmAuthority } from "../src/om/om-governance.rules";
describe("O&M steering/authority (999720)", () => {
  it("is off by default and decides nothing while off", () => {
    expect(OM_GOVERNANCE_SEED.enabled).toBe(false);
    expect(resolveOmAuthority(OM_GOVERNANCE_SEED, "waiver", 1)).toBeNull();
  });
  it("routes customer, steering and PMO kinds by tolerance", () => {
    const s = { ...OM_GOVERNANCE_SEED, enabled: true, pmo_max_amount: 1000 };
    expect(resolveOmAuthority(s, "pac", 1)).toBe("customer");
    expect(resolveOmAuthority(s, "retention_release", 1)).toBe("steering");
    expect(resolveOmAuthority(s, "waiver", 500)).toBe("pmo");
    expect(resolveOmAuthority(s, "waiver", 5000)).toBe("steering");
    expect(resolveOmAuthority(s, "waiver", null)).toBe("steering");
  });
  it("never lets the requester decide", () => {
    expect(canDecideOm("u1", "u1")).toBe(false);
    expect(canDecideOm("u1", "u2")).toBe(true);
    expect(canDecideOm("u1", null)).toBe(false);
  });
});
