import type { NestExpressApplication } from "@nestjs/platform-express";
import { randomBytes } from "node:crypto";
import type { Client as PgClient } from "pg";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from "vitest";
import { loggedIn, makeAdmin, startApp, superDb } from "./helpers";
import {
  G,
  approveFlex,
  createRec,
  otherSite,
  recPath,
  team,
  type Team,
} from "./reg-helpers";
import { actor } from "./wf-helpers";

/**
 * Migration 9612 (PMO-11): Benefits Realization Management. Two registers on the generic framework (contractors/quality pattern of
 * registers-catalog.test.ts): benefits_realization (owner, baseline, target, plan, status, portfolio code, closure follow-up) and
 * benefit_reviews (post-closure follow-up reviews linked to a benefit). The dependency map is three declared register_links; the PMO
 * type is the pmo.type system value (enum, default Controlling). Region 2, same advisory lock as the catalog suite.
 */
let app: NestExpressApplication;
let db: PgClient;
const R = 2;
const R2 = 3;
const U = randomBytes(3).toString("hex");

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
beforeEach(async () => {
  await db.query("SELECT pg_advisory_lock(770101)");
});
afterEach(async () => {
  await db.query("SELECT pg_advisory_unlock(770101)");
});
afterAll(async () => {
  await db.end();
  await app.close();
});

const benefitData = (t: Team, extra: Record<string, unknown> = {}) => ({
  benefit_code: `BEN-${U}`,
  title: `Faster handover ${U}`,
  category: "Operational",
  business_owner: t.entry.user.id,
  baseline_value: 0,
  baseline_date: "2026-01-01",
  target_value: 100000,
  target_date: "2027-06-30",
  status: "Planned",
  portfolio_code: "PF-01",
  ...extra,
});

describe("benefits_realization register", () => {
  it("is enabled with the spec fields and the right scope, and a caller without the module is refused", async () => {
    const t = await team(app, db, "benefits_realization", "benefits_realization", R);
    const list = await t.entry.api.call("get", "/registers");
    expect(list.status).toBe(200);
    const def = list.body.items.find(
      (i: { register_key: string }) => i.register_key === "benefits_realization",
    );
    expect(def).toMatchObject({
      register_key: "benefits_realization",
      module_key: "benefits_realization",
      site_scoped: true,
      multiple_per_site: true,
      approval_levels: 2,
    });
    expect(def.fields.map((f: { code: string }) => f.code)).toEqual(
      expect.arrayContaining([
        "benefit_code",
        "business_owner",
        "baseline_value",
        "target_value",
        "realization_plan",
        "status",
        "portfolio_code",
        "depends_on_benefit_id",
        "deliverable_id",
        "post_closure_followup",
        "next_review_date",
      ]),
    );
    const denied = await actor(app, db, {
      grants: G("gecol", "view"),
      regions: [R],
      modules: null,
    });
    const res = await denied.api.call("get", recPath("benefits_realization"));
    expect(res.status).toBe(403);
    expect(res.body.code).toBe("module_forbidden");
  });

  it("creates, submits, reviews and approves one benefit, linked to a deliverable and to another benefit", async () => {
    const t = await team(app, db, "benefits_realization", "benefits_realization", R);
    const d = await team(app, db, "deliverables", "deliverables", R);
    const del = await createRec(d, {
      deliverable_no: `D-${U}`,
      deliverable_kind: "DOC",
      title: "Handover pack",
      acceptance_ref: "ACC-1",
    }, { site_id: t.site.id });
    // the link rule needs a *current* deliverable, and only an approved row is
    // current — approve it first, as the test already does for the benefit below
    const delDone = await approveFlex(d, del.id, del.version);
    expect(delDone).toMatchObject({ state: "approved", is_current: true });
    const first = await createRec(t, benefitData(t));
    const done = await approveFlex(t, first.id, first.version);
    expect(done).toMatchObject({ state: "approved", is_current: true });
    const second = await t.entry.api.call("post", recPath("benefits_realization"), {
      site_id: t.site.id,
      data: benefitData(t, {
        benefit_code: `BEN-2-${U}`,
        depends_on_benefit_id: done.entity_id,
        deliverable_id: delDone.entity_id,
      }),
    });
    expect(second.status, JSON.stringify(second.body)).toBe(201);
    const done2 = await approveFlex(t, second.body.id, second.body.version);
    expect(done2.data).toMatchObject({
      depends_on_benefit_id: done.entity_id,
      deliverable_id: delDone.entity_id,
    });
  });

  it("refuses a target before the baseline, a negative value, a bad portfolio code and a bad link, with the field path", async () => {
    const t = await team(app, db, "benefits_realization", "benefits_realization", R);
    const bad = async (data: Record<string, unknown>) =>
      t.entry.api.call("post", recPath("benefits_realization"), {
        site_id: t.site.id,
        data: benefitData(t, data),
      });
    const dates = await bad({ target_date: "2025-01-01" });
    expect(dates.status).toBe(422);
    expect(dates.body.errors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ path: "/data/target_date", code: "date_error" }),
      ]),
    );
    const neg = await bad({ target_value: -5 });
    expect(neg.status).toBe(422);
    expect(neg.body.errors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ path: "/data/target_value", code: "out_of_range" }),
      ]),
    );
    const code = await bad({ portfolio_code: "BAD CODE!" });
    expect(code.status).toBe(422);
    expect(code.body.errors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ path: "/data/portfolio_code", code: "invalid" }),
      ]),
    );
    const shape = await bad({ deliverable_id: "not-an-id" });
    expect(shape.status).toBe(422);
    expect(shape.body.errors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ path: "/data/deliverable_id", code: "invalid" }),
      ]),
    );
    const missing = await bad({ deliverable_id: "11111111-2222-3333-4444-555555555555" });
    expect(missing.status).toBe(422);
    expect(missing.body.errors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ path: "/data/deliverable_id", code: "link_not_found" }),
      ]),
    );
    const dep = await bad({ depends_on_benefit_id: "11111111-2222-3333-4444-555555555555" });
    expect(dep.status).toBe(422);
    expect(dep.body.errors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ path: "/data/depends_on_benefit_id", code: "link_not_found" }),
      ]),
    );
  });

  it("scopes by region: a caller of another region sees no site record", async () => {
    const t = await team(app, db, "benefits_realization", "benefits_realization", R);
    const c = await createRec(t, benefitData(t));
    const away = await actor(app, db, {
      level: "entry",
      grants: G("benefits_realization", "view", "create", "edit"),
      regions: [R2],
      modules: null,
    });
    const got = await away.api.call("get", recPath("benefits_realization", c.id));
    expect(got.status).toBe(404);
    const listed = await away.api.call("get", recPath("benefits_realization"));
    expect(listed.body.items.map((i: { id: string }) => i.id)).not.toContain(c.id);
  });

  it("declares the dependency map links", async () => {
    const t = await team(app, db, "benefits_realization", "benefits_realization", R);
    const links = await t.entry.api.call("get", "/registers/benefits_realization/links");
    expect(links.status).toBe(200);
    expect(JSON.stringify(links.body)).toContain("depends_on_benefit_id");
    expect(JSON.stringify(links.body)).toContain("deliverable_id");
    const rev = await team(app, db, "benefit_reviews", "benefit_reviews", R);
    const rlinks = await rev.entry.api.call("get", "/registers/benefit_reviews/links");
    expect(rlinks.status).toBe(200);
    expect(JSON.stringify(rlinks.body)).toContain("benefit_id");
  });
});

describe("benefit_reviews register (post-closure follow-up)", () => {
  it("creates and approves a review of an approved benefit, and refuses a bad review date or a benefit of another site", async () => {
    const t = await team(app, db, "benefits_realization", "benefits_realization", R);
    const r = await team(app, db, "benefit_reviews", "benefit_reviews", R);
    const b = await createRec(t, benefitData(t));
    const done = await approveFlex(t, b.id, b.version);
    const review = await r.entry.api.call("post", recPath("benefit_reviews"), {
      site_id: t.site.id,
      data: {
        benefit_id: done.entity_id,
        review_date: "2026-12-11",
        reviewer: r.entry.user.id,
        review_outcome: "OnTrack",
        realized_value: 40000,
        next_review_date: "2027-03-11",
      },
    });
    expect(review.status, JSON.stringify(review.body)).toBe(201);
    const rdone = await approveFlex(r, review.body.id, review.body.version);
    expect(rdone).toMatchObject({ state: "approved", is_current: true });

    const early = await r.entry.api.call("post", recPath("benefit_reviews"), {
      site_id: t.site.id,
      data: {
        benefit_id: done.entity_id,
        review_date: "2026-12-11",
        review_outcome: "OnTrack",
        realized_value: 100,
        next_review_date: "2026-01-01",
      },
    });
    expect(early.status).toBe(422);
    expect(early.body.errors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ path: "/data/next_review_date", code: "date_error" }),
      ]),
    );
    const awaySite = await otherSite(db, t);
    const other = await createRec(t, benefitData(t, { benefit_code: `BEN-X-${U}` }), { site_id: awaySite.site.id });
    // approve it first: an entry-state row is not current, so the rule would
    // answer link_not_found before it ever reaches the same-site check
    const otherDone = await approveFlex(t, other.id, other.version);
    expect(otherDone).toMatchObject({ state: "approved", is_current: true });
    const cross = await r.entry.api.call("post", recPath("benefit_reviews"), {
      site_id: t.site.id,
      data: {
        benefit_id: otherDone.entity_id,
        review_date: "2026-12-11",
        review_outcome: "OnTrack",
        realized_value: 100,
      },
    });
    expect(cross.status).toBe(422);
    expect(cross.body.errors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ path: "/data/benefit_id", code: "link_other_site" }),
      ]),
    );
  });
});

describe("pmo.type system value", () => {
  it("defaults to Controlling, saves Strategic, and refuses an unknown value", async () => {
    const admin = await loggedIn(app, await makeAdmin(db));
    const cur = await admin.call("get", "/settings/system-values/pmo");
    expect(cur.status).toBe(200);
    expect(cur.body.items.find((i: { key: string }) => i.key === "pmo.type")).toMatchObject({
      value: "Controlling",
      is_set: false,
    });
    const saved = await admin.call(
      "put",
      "/settings/system-values/pmo",
      { values: { "pmo.type": "Strategic" }, reason: "Strategic PMO" },
      { "If-Match": `"${cur.body.version}"` },
    );
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    expect(saved.body.items.find((i: { key: string }) => i.key === "pmo.type")).toMatchObject({
      value: "Strategic",
      is_set: true,
    });
    const bad = await admin.call(
      "put",
      "/settings/system-values/pmo",
      { values: { "pmo.type": "Bogus" }, reason: "bad type" },
      { "If-Match": `"${saved.body.version}"` },
    );
    expect(bad.status).toBe(422);
    expect(JSON.stringify(bad.body)).toContain("pmo.type");
    expect((await admin.call("get", "/settings/system-values/nope")).status).toBe(404);
  });
});
