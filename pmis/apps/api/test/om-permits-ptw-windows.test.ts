import { describe, expect, it } from "vitest";
import {
  OM_PERMITS_CAN_EXECUTE, omFreezeGate, omPermitGate, omPermitObligationSchema,
  omPtwGate, omWindowSchema,
} from "../src/om/om-permits.schema";
import { OmPermitsService } from "../src/om/om-permits.service";

/** Items 43/49/50 acceptance (pure layer; DB door tests run in CI exact-head). */
describe("om permits/ptw/windows items 43/49/50", () => {
  it("can_execute is hard false", () => {
    expect(OM_PERMITS_CAN_EXECUTE).toBe(false);
  });

  it("43: expired mandatory permit blocks, EM/P1 exception is recorded", () => {
    expect(omPermitGate({ mandatory: true, validTo: "2026-01-01", today: "2026-12-26", emergency: false }))
      .toEqual({ allowed: false, exception: false });
    expect(omPermitGate({ mandatory: true, validTo: "2026-01-01", today: "2026-12-26", emergency: true }))
      .toEqual({ allowed: true, exception: true });
    expect(omPermitGate({ mandatory: false, validTo: "2026-01-01", today: "2026-12-26", emergency: false }).allowed)
      .toBe(true);
  });

  it("49: expired PTW, unreleased LOTO and break-glass without reason block", () => {
    const base = { requiresLoto: true, lockOwnerId: "a", lockReleasedBy: null, ttlExpiresAt: null, now: "2026-12-26T00:00:00Z" };
    expect(omPtwGate({ ...base, status: "in_progress", ttlExpiresAt: "2026-01-01T00:00:00Z" }).allowed).toBe(false);
    expect(omPtwGate({ ...base, status: "closed" }).allowed).toBe(false);
    expect(omPtwGate({ ...base, status: "closed", lockReleasedBy: "b" }).allowed).toBe(false);
    expect(omPtwGate({ ...base, status: "closed", lockReleasedBy: "b", breakGlassReason: "owner unreachable" }).allowed).toBe(true);
    expect(omPtwGate({ ...base, status: "closed", lockReleasedBy: "a" }).allowed).toBe(true);
  });

  it("50: freeze blocks scheduled change unless EM/P1 or approved", () => {
    expect(omFreezeGate({ freeze: true, emergency: false, approved: false }).allowed).toBe(false);
    expect(omFreezeGate({ freeze: true, emergency: true, approved: false }))
      .toEqual({ allowed: true, exception: true });
    expect(omFreezeGate({ freeze: false, emergency: false, approved: false }).allowed).toBe(true);
  });

  it("bodies are strict and scope-checked", () => {
    const site = "00000000-0000-4000-8000-000000000001";
    expect(omPermitObligationSchema.parse({ region_id: 1, site_id: site, kind: "lease" }).mandatory).toBe(true);
    expect(() => omPermitObligationSchema.parse({ region_id: 1, site_id: site, kind: "lease", tenant_id: "x" })).toThrow();
    expect(() => omWindowSchema.parse({
      region_id: 1, scope_kind: "site", starts_at: "2026-12-26T00:00:00Z", ends_at: "2026-12-27T00:00:00Z",
    })).toThrow();
    expect(() => omWindowSchema.parse({
      region_id: 1, scope_kind: "system", starts_at: "2026-12-27T00:00:00Z", ends_at: "2026-12-26T00:00:00Z",
    })).toThrow();
  });
  it("REL-03: savePtw parses with omPtwSchema and reaches the om_ptw_save door", async () => {
    const seen: string[] = [];
    const db = { tx: { $queryRaw: async (strings: TemplateStringsArray) => {
      seen.push(strings.join("?"));
      return [{ j: { status: "requested" } }];
    } } };
    const access = { hasGrant: async () => true };
    const svc = new OmPermitsService(db as never, access as never);
    const site = "00000000-0000-4000-8000-000000000001";
    const out = await svc.savePtw({} as never, { region_id: 1, site_id: site });
    expect(out).toEqual({ status: "requested" });
    expect(seen.join(" ")).toContain("om_ptw_save");
  });
});
