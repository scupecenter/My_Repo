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
  post,
  recPath,
  team,
  type Team,
} from "./reg-helpers";
import { actor } from "./wf-helpers";

/**
 * Migration 9628 (PMO-11): Benefits Realization Management. Two registers on the generic framework (contractors/quality pattern of
 * registers-catalog.test.ts): benefits_realization (owner, baseline, target, plan, status, portfolio code, closure follow-up) and
 * benefit_reviews (post-closure follow-up reviews linked to a benefit). The dependency map is three declared register_links; the PMO
 * PMO type is owned by #3865; BRM is a consumer with no type copy. Region 2, same advisory lock as the catalog suite.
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

type BenefitTeam = Team & { projectId: string };
/** Membership alone grants nothing (12312): the assignment must also name the
 * project, or create/read on its site answers 404. Project isolation may also
 * be on in a parallel suite, which needs the membership row itself. */
const joinProject = async (projectId: string, actors: { user: { id: string } }[]): Promise<void> => {
  for (const a of actors) {
    await db.query(`INSERT INTO project_members (project_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`, [projectId, a.user.id]);
    await db.query(
      `INSERT INTO user_role_assignment_projects (assignment_id, project_id)
       SELECT id, $2 FROM user_role_assignments WHERE user_id = $1 ON CONFLICT DO NOTHING`,
      [a.user.id, projectId]);
  }
};
/** A benefits record leaves entry only on a site of a real project (99872):
 * give the team's site its own project and link directly to it, no text ref. */
const benefitTeam = async (key: string, module: string): Promise<BenefitTeam> => {
  const t = await team(app, db, key, module, R) as BenefitTeam;
  t.projectId = (await db.query(
    `INSERT INTO projects (code, name_en) VALUES ($1, 'benefits test') RETURNING id`,
    [`BEN${U}${randomBytes(2).toString("hex")}`])).rows[0].id as string;
  await db.query(`UPDATE sites SET project_id = $2 WHERE id = $1`, [t.site.id, t.projectId]);
  await joinProject(t.projectId, [t.entry, t.review, t.approve]);
  return t;
};
const benefitData = (t: BenefitTeam, extra: Record<string, unknown> = {}) => ({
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
  linkage_source: "direct",
  project_ref: t.projectId,
  responsible_user: t.entry.user.id,
  due_date: "2027-01-31",
  ...extra,
});

describe("benefits_realization register", () => {
  it("is enabled with the spec fields and the right scope, and a caller without the module is refused", async () => {
    const t = await benefitTeam("benefits_realization", "benefits_realization");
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
        "plan_milestones",
        "review_cadence_months",
        "status",
        "portfolio_code",
        "depends_on_benefit_id",
        "deliverable_id",
        "post_closure_followup",
        "next_review_date",
      ]),
    );
    const denied = await actor(app, db, {
      grants: G("procurement", "view"),
      regions: [R],
      modules: null,
    });
    const res = await denied.api.call("get", recPath("benefits_realization"));
    expect(res.status).toBe(403);
    expect(res.body.code).toBe("module_forbidden");
  });

  it("creates, submits, reviews and approves one benefit, linked to a deliverable and to another benefit", async () => {
    const t = await benefitTeam("benefits_realization", "benefits_realization");
    const d = await team(app, db, "deliverables", "deliverables", R);
    await joinProject(t.projectId, [d.entry, d.review, d.approve]);
    const del = await createRec(d, {
      deliverable_no: `D-${U}`,
      deliverable_kind: "DOC",
      title: "Handover pack",
      acceptance_ref: "ACC-1",
    }, { site_id: t.site.id });
    // the link rule needs a *current* deliverable, and only an approved row is
    // current — approve it first, as the test already does for the benefit below.
    // A deliverable needs its document before it goes to review (Q71), so the
    // document is planted the way deliverables.test.ts does it.
    const docType = (await db.query(`INSERT INTO document_types (code, name_en, updated_at) VALUES ($1, 'Deliverable', now()) RETURNING id`, [`DLV${U}`])).rows[0].id as string;
    const regionId = (await db.query(`SELECT region_id FROM sites WHERE id = $1`, [t.site.id])).rows[0].region_id as number;
    const slot = (await db.query(`INSERT INTO document_slots (site_id, region_id, doc_type_id, status, register_entity_id, register_key) VALUES ($1, $2, $3, 'uploaded', $4, 'deliverables') RETURNING id`, [t.site.id, regionId, docType, del.entity_id])).rows[0].id as string;
    const file = (await db.query(`INSERT INTO document_files (slot_id, file_group_id, original_name, stored_name, storage_key, mime_type, size_bytes, sha256, uploaded_by) VALUES ($1, gen_random_uuid(), 'deliverable.pdf', 'deliverable.pdf', $2, 'application/pdf', 10, 'x', $3) RETURNING id`, [slot, `dlv/${U}`, d.entry.user.id])).rows[0].id as string;
    await db.query(`UPDATE register_records SET data = data || jsonb_build_object('deliverable_file', $2::text) WHERE id = $1`, [del.id, file]);
    const delCur = await d.entry.api.call('get', recPath('deliverables', del.id));
    const delDone = await approveFlex(d, del.id, delCur.body.version ?? del.version);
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
    const t = await benefitTeam("benefits_realization", "benefits_realization");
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


  it("refuses a duplicate benefit code on the same site and a dependency cycle", async () => {
    const t = await benefitTeam("benefits_realization", "benefits_realization");
    const first = await createRec(t, benefitData(t, { benefit_code: `BEN-CYC-A-${U}` }));
    const firstDone = await approveFlex(t, first.id, first.version);
    const dup = await t.entry.api.call("post", recPath("benefits_realization"), {
      site_id: t.site.id,
      data: benefitData(t, { benefit_code: `BEN-CYC-A-${U}` }),
    });
    expect(dup.status, JSON.stringify(dup.body)).toBe(422);
    expect(dup.body.errors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ path: "/data/benefit_code", code: "duplicate" }),
      ]),
    );
    const second = await createRec(t, benefitData(t, {
      benefit_code: `BEN-CYC-B-${U}`,
      depends_on_benefit_id: firstDone.entity_id,
    }));
    const secondDone = await approveFlex(t, second.id, second.version);
    // closing the loop A -> B -> A is refused when A is edited to depend on B
    const cycle = await t.entry.api.call("post", recPath("benefits_realization"), {
      site_id: t.site.id,
      data: benefitData(t, {
        benefit_code: `BEN-CYC-C-${U}`,
        depends_on_benefit_id: secondDone.entity_id,
      }),
    });
    expect(cycle.status, JSON.stringify(cycle.body)).toBe(201);
    const cycleDone = await approveFlex(t, cycle.body.id, cycle.body.version);
    // a fresh benefit depending on C is fine; making the chain reach back to
    // itself is not: point a new version of the first benefit at C (C -> B -> A)
    const ver = await post(t.entry.api, "benefits_realization", firstDone.id, "versions", firstDone.version);
    expect(ver.status, JSON.stringify(ver.body)).toBe(201);
    const patched = await t.entry.api.call(
      "patch",
      recPath("benefits_realization", ver.body.id),
      { data: { ...benefitData(t, { benefit_code: `BEN-CYC-A-${U}` }), depends_on_benefit_id: cycleDone.entity_id } },
      { "If-Match": `"${ver.body.version}"` },
    );
    expect(patched.status, JSON.stringify(patched.body)).toBe(422);
    expect(patched.body.errors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ path: "/data/depends_on_benefit_id", code: "link_cycle" }),
      ]),
    );
  });

  it("enforces closure coherence and the review cadence", async () => {
    const t = await benefitTeam("benefits_realization", "benefits_realization");
    const bad = async (data: Record<string, unknown>) =>
      t.entry.api.call("post", recPath("benefits_realization"), {
        site_id: t.site.id,
        data: benefitData(t, data),
      });
    const earlyClosure = await bad({ benefit_code: `BEN-CL1-${U}`, closure_date: "2025-06-01" });
    expect(earlyClosure.status).toBe(422);
    expect(earlyClosure.body.errors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ path: "/data/closure_date", code: "date_error" }),
      ]),
    );
    const reviewBeforeClosure = await bad({
      benefit_code: `BEN-CL2-${U}`,
      closure_date: "2026-06-01",
      post_closure_followup: true,
      next_review_date: "2026-05-01",
    });
    expect(reviewBeforeClosure.status).toBe(422);
    expect(reviewBeforeClosure.body.errors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ path: "/data/next_review_date", code: "date_error" }),
      ]),
    );
    // more than one default cadence (3 months) after the closure
    const tooFar = await bad({
      benefit_code: `BEN-CL3-${U}`,
      closure_date: "2026-06-01",
      post_closure_followup: true,
      next_review_date: "2027-06-01",
    });
    expect(tooFar.status).toBe(422);
    expect(tooFar.body.errors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ path: "/data/next_review_date", code: "date_error" }),
      ]),
    );
    // the benefit's own cadence overrides the setting
    const ownCadence = await bad({
      benefit_code: `BEN-CL4-${U}`,
      closure_date: "2026-06-01",
      post_closure_followup: true,
      review_cadence_months: 12,
      next_review_date: "2027-06-01",
    });
    expect(ownCadence.status, JSON.stringify(ownCadence.body)).toBe(201);
    const badCadence = await bad({ benefit_code: `BEN-CL5-${U}`, review_cadence_months: 0 });
    expect(badCadence.status).toBe(422);
    expect(badCadence.body.errors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ path: "/data/review_cadence_months", code: "out_of_range" }),
      ]),
    );
    // follow-up without a closure date may be drafted, but cannot leave entry
    const draft = await createRec(t, benefitData(t, {
      benefit_code: `BEN-CL6-${U}`,
      post_closure_followup: true,
      next_review_date: "2027-01-01",
    }));
    const submitted = await post(t.entry.api, "benefits_realization", draft.id, "submit", draft.version);
    expect(submitted.status, JSON.stringify(submitted.body)).toBe(422);
    expect(submitted.body.errors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ path: "/data/closure_date", code: "required" }),
      ]),
    );
  });

  it("scopes by region: a caller of another region sees no site record", async () => {
    const t = await benefitTeam("benefits_realization", "benefits_realization");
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
    const t = await benefitTeam("benefits_realization", "benefits_realization");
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
    const t = await benefitTeam("benefits_realization", "benefits_realization");
    const r = await team(app, db, "benefit_reviews", "benefit_reviews", R);
    await joinProject(t.projectId, [r.entry, r.review, r.approve]);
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
        linkage_source: "direct", project_ref: t.projectId,
        responsible_user: r.entry.user.id, due_date: "2027-01-31",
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
        linkage_source: "direct", project_ref: t.projectId, responsible_user: r.entry.user.id, due_date: "2027-01-31",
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
    await db.query(`UPDATE sites SET project_id = $2 WHERE id = $1`, [awaySite.site.id, t.projectId]);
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
        linkage_source: "direct", project_ref: t.projectId, responsible_user: r.entry.user.id, due_date: "2027-01-31",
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


describe("benefit review uniqueness and the seeded link trigger", () => {
  it("refuses a second current review of the same benefit on the same date, and the next_review_date link trigger is seeded disabled", async () => {
    const t = await benefitTeam("benefits_realization", "benefits_realization");
    const r = await team(app, db, "benefit_reviews", "benefit_reviews", R);
    await joinProject(t.projectId, [r.entry, r.review, r.approve]);
    const b = await createRec(t, benefitData(t, { benefit_code: `BEN-REV-${U}`, closure_date: "2026-06-01", post_closure_followup: true, next_review_date: "2026-09-01" }));
    const done = await approveFlex(t, b.id, b.version);
    const reviewData = {
      benefit_id: done.entity_id,
      review_date: "2026-09-01",
      review_outcome: "OnTrack",
      realized_value: 10000,
      next_review_date: "2026-12-01",
      linkage_source: "direct", project_ref: t.projectId, responsible_user: r.entry.user.id, due_date: "2027-01-31",
    };
    const review = await r.entry.api.call("post", recPath("benefit_reviews"), { site_id: t.site.id, data: reviewData });
    expect(review.status, JSON.stringify(review.body)).toBe(201);
    const rdone = await approveFlex(r, review.body.id, review.body.version);
    expect(rdone).toMatchObject({ state: "approved", is_current: true });
    const dup = await r.entry.api.call("post", recPath("benefit_reviews"), { site_id: t.site.id, data: reviewData });
    expect(dup.status, JSON.stringify(dup.body)).toBe(422);
    expect(dup.body.errors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ path: "/data/review_date", code: "duplicate" }),
      ]),
    );
    const beforeClosure = await r.entry.api.call("post", recPath("benefit_reviews"), {
      site_id: t.site.id,
      data: { ...reviewData, review_date: "2026-05-01", next_review_date: "2026-08-01" },
    });
    expect(beforeClosure.status, JSON.stringify(beforeClosure.body)).toBe(422);
    expect(beforeClosure.body.errors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ path: "/data/review_date", code: "date_error" }),
      ]),
    );
    const seeded = await db.query(
      `SELECT enabled FROM link_triggers WHERE register_key = 'benefit_reviews' AND field_code = 'benefit_id' AND source_field = 'next_review_date' AND target_field = 'next_review_date'`,
    );
    expect(seeded.rows).toEqual([{ enabled: false }]);
  });
});

describe("pmo settings (type owned by #3865)", () => {
  it("does not expose a writable PMO type copy", async () => {
    const admin = await loggedIn(app, await makeAdmin(db));
    const cur = await admin.call("get", "/settings/system-values/pmo");
    expect(cur.status).toBe(200);
    expect(cur.body.items.find((i: { key: string }) => i.key === "pmo.type")).toBeUndefined();
    expect((await admin.call("get", "/settings/system-values/nope")).status).toBe(404);
  });

  it("carries the consumed BRM plan settings, and the plan setting gates leaving entry when on", async () => {
    const admin = await loggedIn(app, await makeAdmin(db));
    const cur = await admin.call("get", "/settings/system-values/pmo");
    expect(cur.status).toBe(200);
    expect(cur.body.items.find((i: { key: string }) => i.key === "pmo.benefit_review_cadence_months")).toMatchObject({
      kind: "int",
      value: 3,
      is_set: false,
    });
    expect(cur.body.items.find((i: { key: string }) => i.key === "pmo.benefit_plan_required")).toMatchObject({
      kind: "bool",
      value: false,
      is_set: false,
    });
    const on = await admin.call(
      "put",
      "/settings/system-values/pmo",
      { values: { "pmo.benefit_plan_required": true }, reason: "Require benefit plans" },
      { "If-Match": `"${cur.body.version}"` },
    );
    expect(on.status, JSON.stringify(on.body)).toBe(200);
    try {
      const t = await benefitTeam("benefits_realization", "benefits_realization");
      const draft = await createRec(t, benefitData(t, { benefit_code: `BEN-PLAN-${U}` }));
      const submitted = await post(t.entry.api, "benefits_realization", draft.id, "submit", draft.version);
      expect(submitted.status, JSON.stringify(submitted.body)).toBe(422);
      expect(submitted.body.errors).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ path: "/data/realization_plan", code: "required" }),
          expect.objectContaining({ path: "/data/plan_milestones", code: "required" }),
        ]),
      );
      const planned = await createRec(t, benefitData(t, {
        benefit_code: `BEN-PLAN2-${U}`,
        realization_plan: "Quarterly realization reviews with the business owner.",
        plan_milestones: "2026-09-01 first review; 2027-06-30 target reached.",
      }));
      const ok = await post(t.entry.api, "benefits_realization", planned.id, "submit", planned.version);
      expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    } finally {
      const back = await admin.call("get", "/settings/system-values/pmo");
      const off = await admin.call(
        "put",
        "/settings/system-values/pmo",
        { values: { "pmo.benefit_plan_required": false }, reason: "Restore the default" },
        { "If-Match": `"${back.body.version}"` },
      );
      expect(off.status, JSON.stringify(off.body)).toBe(200);
    }
  });
});
