import { describe, expect, it } from "vitest";
import {
  KNOWLEDGE_GOVERNANCE_SETTINGS,
  evaluateSource,
  evaluateSources,
  type GovernedSource,
} from "../src/knowledge-base/knowledge-governance.rules";

const NOW = Date.parse("2026-12-14T00:00:00Z");
const ON = { ...KNOWLEDGE_GOVERNANCE_SETTINGS, enabled: true };
const src = (patch: Partial<GovernedSource> = {}): GovernedSource => ({
  id: "kb-1", owner_id: "u1", approved_by: "u2", approved_at: "2026-12-01T00:00:00Z",
  expires_at: "2027-06-01T00:00:00Z", updated_at: "2026-12-10T00:00:00Z", conflicts_with: [], ...patch,
});

describe("knowledge governance for AI sources (platform review point 4)", () => {
  it("is off by default: nothing is citable while disabled", () => {
    expect(KNOWLEDGE_GOVERNANCE_SETTINGS.enabled).toBe(false);
    expect(evaluateSource(src(), KNOWLEDGE_GOVERNANCE_SETTINGS, NOW).citation_allowed).toBe(false);
  });

  it("a fresh, owned, approved source is citable with its age named", () => {
    const v = evaluateSource(src(), ON, NOW);
    expect(v).toMatchObject({ status: "fresh", citation_allowed: true, age_days: 4 });
  });

  it("no owner or no approval blocks citation", () => {
    expect(evaluateSource(src({ owner_id: null }), ON, NOW)).toMatchObject({ status: "no_owner", citation_allowed: false });
    expect(evaluateSource(src({ approved_by: null }), ON, NOW)).toMatchObject({ status: "unapproved", citation_allowed: false });
  });

  it("expired and conflicted sources are blocked; stale is flagged", () => {
    expect(evaluateSource(src({ expires_at: "2026-12-01T00:00:00Z" }), ON, NOW))
      .toMatchObject({ status: "expired", citation_allowed: false });
    expect(evaluateSource(src({ conflicts_with: ["kb-2"] }), ON, NOW))
      .toMatchObject({ status: "conflicted", citation_allowed: false });
    const stale = evaluateSource(src({ updated_at: "2026-01-01T00:00:00Z" }), ON, NOW);
    expect(stale.status).toBe("stale");
    expect(stale.citation_allowed).toBe(true);
    expect(evaluateSource(src({ updated_at: "2026-01-01T00:00:00Z" }), { ...ON, block_stale_citation: true }, NOW).citation_allowed).toBe(false);
  });

  it("revoked, unpublished, review-overdue and stale-approval sources are not citable", () => {
    expect(evaluateSource(src({ revoked_at: "2026-12-13T00:00:00Z" }), ON, NOW)).toMatchObject({ status: "revoked", citation_allowed: false, citation: null });
    expect(evaluateSource(src({ status: "draft" }), ON, NOW)).toMatchObject({ status: "unpublished", citation_allowed: false });
    expect(evaluateSource(src({ review_at: "2026-12-01T00:00:00Z" }), ON, NOW).status).toBe("review_due");
    expect(evaluateSource(src({ approved_version: 3, version: 4 }), ON, NOW)).toMatchObject({ status: "unapproved", citation_allowed: false });
    expect(evaluateSource(src({ approved_version: 4, version: 4, slug: "sop-x" }), ON, NOW).citation)
      .toMatchObject({ slug: "sop-x", version: 4, freshness: "fresh" });
  });

  it("expiry warning window and batch citable subset", () => {
    expect(evaluateSource(src({ expires_at: "2026-12-20T00:00:00Z" }), ON, NOW).status).toBe("expiring");
    const batch = evaluateSources([src(), src({ id: "kb-2", owner_id: null })], ON, NOW);
    expect(batch.citable_ids).toEqual(["kb-1"]);
    expect(batch.deindex_ids).toEqual(["kb-2"]);
  });
});
