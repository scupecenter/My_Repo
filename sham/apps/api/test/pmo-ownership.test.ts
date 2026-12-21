import { describe, expect, it } from "vitest";
import { mayWrite, ownershipErrors, resolveOwner } from "../src/pmo-governance/ownership.rules";

describe("single-owner registry (PMO8-20261214-05)", () => {
  it("names one owner for business case, governance and reprioritization", () => {
    expect(resolveOwner("business_case")).toBe("pmo-benefits");
    expect(resolveOwner("governance_routing")).toBe("pmo-governance");
    expect(resolveOwner("reprioritization")).toBe("pmo-allocation");
    expect(mayWrite("business_case", "pmo-benefits")).toBe(true);
    expect(mayWrite("business_case", "pmo-governance")).toBe(false);
  });
  it("accepts the owner writing and others reading", () => {
    expect(ownershipErrors([
      { concern: "business_case", module: "pmo-benefits", access: "write" },
      { concern: "business_case", module: "pmo-governance", access: "read" },
      { concern: "reprioritization", module: "pmo-allocation", access: "write" },
      { concern: "reprioritization", module: "pmo-governance", access: "read" },
    ])).toEqual([]);
  });
  it("rejects a second writer and unknown concerns", () => {
    const errors = ownershipErrors([
      { concern: "business_case", module: "pmo-benefits", access: "write" },
      { concern: "business_case", module: "pmo-governance", access: "write" },
      { concern: "mystery", module: "pmo-governance", access: "write" },
    ]);
    expect(errors).toContain("not_single_owner:business_case:pmo-governance");
    expect(errors).toContain("duplicate_writers:business_case");
    expect(errors).toContain("unknown_concern:mystery");
  });
});
