import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Client as PgClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { beginAs, grantProfile, makeAdmin, makeUser, superDb } from "./helpers";
import { addAssignment } from "./wf-helpers";

/** Migration 99872 (Master decision 397, item 20): benefits is one central PMO register, two
 * perspectives, mandatory project/plan/request/responsible/due linkage (required=true, refused by
 * the database when incomplete), project-filtered rows/search/totals with no cross-project leak. */
const TAG = randomBytes(3).toString("hex").toUpperCase();
let db: PgClient;
let lockDb: PgClient;
let memberA: string;
let memberB: string;
let adminId: string;
let projectA: string;
let projectB: string;
let siteA: string;
let siteB: string;
let before: { value: unknown; had: boolean };

// Direct source: no plan item and no formal request are invented.
const linkage = (project: string, responsible: string) => ({
  linkage_source: "direct",
  project_ref: project,
  responsible_user: responsible,
  due_date: "2027-01-31",
});

// PLAN14-06: a benefit leaving entry also needs its real owner, baseline and
// target (guard 99872); acceptance data carries them, never a fake link.
const benefitCore = (owner: string) => ({
  business_owner: owner,
  baseline_value: 10,
  target_value: 100,
});

const writeConfig = async (v: Record<string, unknown> | null) => {
  if (v === null) {
    await db.query(`DELETE FROM settings WHERE key = 'multi_project.config'`);
    return;
  }
  await db.query(
    `INSERT INTO settings (key, value, description, updated_at) VALUES ('multi_project.config', $1::jsonb, 'test', now())
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
    [JSON.stringify(v)],
  );
};

/** Runs one statement as sham_app for a person, in a transaction that is always rolled back. */
const asUser = async <T,>(userId: string, fn: () => Promise<T>): Promise<T> => {
  await db.query("BEGIN");
  try {
    await beginAs(db, userId);
    await db.query("SET LOCAL ROLE sham_app");
    return await fn();
  } finally {
    await db.query("ROLLBACK");
  }
};

const register = (userId: string, perspective: string, project: string | null, search: string | null = null) =>
  asUser(userId, async () => {
    const r = await db.query(`SELECT public.pmo_benefits_register($1, $2, $3) AS r`, [perspective, project, search]);
    return r.rows[0].r as { rows: { data: Record<string, unknown> }[]; total: number; totals: { target_value: string; realized_value: string; variance_value: string; due_measurements: number } };
  });

beforeAll(async () => {
  lockDb = await superDb();
  await lockDb.query("SELECT pg_advisory_lock(770601)"); // multi_project.config serialisation (project-isolation suite)
  db = await superDb();
  memberA = (await makeUser(db)).id;
  memberB = (await makeUser(db)).id;
  await addAssignment(db, memberA, { grants: [["benefits_realization", "view"]] });
  await addAssignment(db, memberB, { grants: [["benefits_realization", "view"]] });
  adminId = (await makeAdmin(db)).id;
  projectA = (await db.query(`INSERT INTO projects (code, name_en) VALUES ($1, 'benefits A') RETURNING id`, [`BA${TAG}`])).rows[0].id;
  projectB = (await db.query(`INSERT INTO projects (code, name_en) VALUES ($1, 'benefits B') RETURNING id`, [`BB${TAG}`])).rows[0].id;
  await db.query(`INSERT INTO project_members (project_id, user_id) VALUES ($1, $2), ($3, $4)`, [projectA, memberA, projectB, memberB]);
  const mkSite = async (code: string, project: string) =>
    (await db.query(
      `INSERT INTO sites (site_code, name, region_id, workflow_version_id, project_id, updated_at)
       SELECT $1, $1, 1, id, $2, now() FROM workflow_definitions WHERE version = 1 RETURNING id`,
      [`ZZ-BEN-${TAG}-${code}`, project],
    )).rows[0].id as string;
  siteA = await mkSite("A", projectA);
  siteB = await mkSite("B", projectB);
  const mkBenefit = async (site: string, project: string, code: string, target: number, realized = 0, nextReview = "2999-01-01") => {
    await db.query(
      `INSERT INTO register_records (entity_id, register_key, site_id, region_id, is_global, is_current, state, data)
       VALUES (gen_random_uuid(), 'benefits_realization', $1, 1, false, true, 'approved', $2::jsonb)`,
      [site, JSON.stringify({
        benefit_code: code, title: `Benefit ${code}`, category: "Operational",
        business_owner: memberA, baseline_value: 10, target_value: target, realized_value: realized, target_date: "2027-06-30", status: "Planned", next_review_date: nextReview,
        ...(nextReview < "2027-01-01" ? { closure_date: "2019-06-01", post_closure_followup: true } : {}),
        ...linkage(project, memberA),
      })],
    );
  };
  await mkBenefit(siteA, projectA, `BEN-A-${TAG}`, 100, 40, "2020-01-01"); // measurement due
  await mkBenefit(siteB, projectB, `BEN-B-${TAG}`, 700, 700);
  const prev = await db.query(`SELECT value FROM settings WHERE key = 'multi_project.config'`);
  before = { value: prev.rows[0]?.value ?? null, had: prev.rowCount === 1 };
});

afterAll(async () => {
  await db.query(`DELETE FROM register_records WHERE register_key IN ('benefits_realization','benefit_reviews') AND site_id = ANY($1::uuid[])`, [[siteA, siteB]]);
  await db.query(`DELETE FROM sites WHERE id = ANY($1::uuid[])`, [[siteA, siteB]]);
  await db.query(`DELETE FROM project_members WHERE project_id = ANY($1::uuid[])`, [[projectA, projectB]]);
  await db.query(`DELETE FROM projects WHERE id = ANY($1::uuid[])`, [[projectA, projectB]]);
  await writeConfig(before.had ? (before.value as Record<string, unknown>) : null);
  await db.end();
  await lockDb.query("SELECT pg_advisory_unlock(770601)");
  await lockDb.end();
});

describe("PMO unification benefits (99872)", () => {
  it("marks the register PMO-owned, one register, two perspectives", async () => {
    const d = await db.query(
      `SELECT register_key, rules->>'owner_unit' AS owner_unit,
              rules->'pmo_unification'->>'one_register' AS one_register,
              rules->'pmo_unification'->>'project_filtered_view' AS filtered
       FROM register_definitions WHERE register_key IN ('benefits_realization','benefit_reviews') ORDER BY register_key`,
    );
    expect(d.rows).toHaveLength(2);
    for (const r of d.rows) {
      expect(r.owner_unit).toBe("PMO");
      expect(r.one_register).toBe("true");
      expect(r.filtered).toBe("true");
    }
  });

  it("seeds the linkage fields in list; plan/request required only by their source", async () => {
    const f = await db.query(
      `SELECT register_key, code, required, in_list FROM register_fields
       WHERE register_key IN ('benefits_realization','benefit_reviews')
         AND code IN ('linkage_source','project_ref','plan_item_ref','pmo_request_ref','responsible_user','due_date')`,
    );
    expect(f.rows).toHaveLength(12);
    for (const r of f.rows) {
      expect(r.in_list).toBe(true);
      expect(r.required).toBe(!['plan_item_ref','pmo_request_ref'].includes(r.code));
    }
  });

  it("refuses incomplete linkage leaving entry, accepts the full linkage", async () => {
    const draft = (await db.query(
      `INSERT INTO register_records (entity_id, register_key, site_id, region_id, is_global, is_current, state, data)
       VALUES (gen_random_uuid(), 'benefits_realization', $1, 1, false, false, 'entry', $2::jsonb) RETURNING id`,
      [siteA, JSON.stringify({ benefit_code: `BEN-D-${TAG}`, title: "Draft", project_ref: projectA })],
    )).rows[0].id as string;
    await expect(db.query(`UPDATE register_records SET state = 'in_review' WHERE id = $1`, [draft])).rejects.toThrow();
    await db.query(`UPDATE register_records SET data = data || $2::jsonb WHERE id = $1`,
      [draft, JSON.stringify({ ...benefitCore(memberA), ...linkage(projectA, memberA) })]);
    await db.query(`UPDATE register_records SET state = 'in_review' WHERE id = $1`, [draft]);
    await db.query(`DELETE FROM register_records WHERE id = $1`, [draft]);
  });

it("conditional source: direct with a formal request and fake plan item are refused", async () => {
    const mk = (data: Record<string, unknown>) => db.query(
      `INSERT INTO register_records (entity_id, register_key, site_id, region_id, is_global, is_current, state, data)
       VALUES (gen_random_uuid(), 'benefits_realization', $1, 1, false, false, 'in_review', $2::jsonb)`,
      [siteA, JSON.stringify({ benefit_code: `BEN-X-${TAG}`, title: "X", ...data })]);
    await expect(mk({ ...benefitCore(memberA), ...linkage(projectA, memberA), pmo_request_ref: "11111111-1111-4111-8111-111111111111" })).rejects.toThrow();
    await expect(mk({ ...benefitCore(memberA), ...linkage(projectA, memberA), linkage_source: "plan", plan_item_ref: "11111111-1111-4111-8111-111111111111" })).rejects.toThrow();
    await expect(mk({ ...benefitCore(memberA), ...linkage(projectA, memberA), linkage_source: "pmo_request",
      plan_item_ref: "11111111-1111-4111-8111-111111111111", pmo_request_ref: "22222222-2222-4222-8222-222222222222" })).rejects.toThrow();
    await expect(mk({ ...benefitCore(memberA), ...linkage(projectB, memberA) })).rejects.toThrow(); // project must match the site project
  });

  it("project perspective sees only its own rows, search and totals; PMO admin sees both", async () => {
    const a = await register(memberA, "project", projectA);
    expect(a.rows.map((r) => r.data.benefit_code)).toEqual([`BEN-A-${TAG}`]);
    expect(Number(a.totals.target_value)).toBe(100);
    expect(Number(a.totals.realized_value)).toBe(40);
    expect(Number(a.totals.variance_value)).toBe(-60);
    expect(a.totals.due_measurements).toBe(1);
    const searchB = await register(memberA, "project", projectA, `BEN-B-${TAG}`);
    expect(searchB.total).toBe(0);
    await expect(register(memberA, "project", projectB)).rejects.toThrow();
    const pmo = await register(adminId, "pmo", null, TAG);
    expect(pmo.rows.map((r) => r.data.benefit_code).sort()).toEqual([`BEN-A-${TAG}`, `BEN-B-${TAG}`]);
    expect(Number(pmo.totals.target_value)).toBe(800);
    expect(Number(pmo.totals.realized_value)).toBe(740);
    expect(Number(pmo.totals.variance_value)).toBe(-60);
    expect(pmo.totals.due_measurements).toBe(1);
    const pmoA = await register(memberA, "pmo", null, TAG);
    expect(pmoA.rows.map((r) => r.data.benefit_code)).toEqual([`BEN-A-${TAG}`]);
  });

  it("RLS: with isolation on, a member cannot read the other project's rows directly", async () => {
    await writeConfig({ enabled: true, isolation: true });
    try {
      const seen = await asUser(memberA, async () => {
        const r = await db.query(
          `SELECT data->>'benefit_code' AS code FROM register_records
           WHERE register_key = 'benefits_realization' AND data->>'benefit_code' LIKE $1 ORDER BY 1`,
          [`BEN-%-${TAG}`],
        );
        return r.rows.map((x) => x.code as string);
      });
      expect(seen).toEqual([`BEN-A-${TAG}`]);
    } finally {
      await writeConfig(before.had ? (before.value as Record<string, unknown>) : null);
    }
  });

  it("a review row never double-counts realized value in the totals", async () => {
    const ben = (await db.query(
      `SELECT entity_id FROM register_records WHERE register_key = 'benefits_realization'
        AND data->>'benefit_code' = $1`, [`BEN-A-${TAG}`])).rows[0].entity_id as string;
    const rev = (await db.query(
      `INSERT INTO register_records (entity_id, register_key, site_id, region_id, is_global, is_current, state, data)
       VALUES (gen_random_uuid(), 'benefit_reviews', $1, 1, false, true, 'approved', $2::jsonb) RETURNING id`,
      [siteA, JSON.stringify({
        benefit_id: ben, review_date: "2026-12-01", reviewer: memberA, review_outcome: "OnTrack",
        realized_value: 999, next_review_date: "2999-01-01", ...linkage(projectA, memberA),
      })])).rows[0].id as string;
    try {
      const a = await register(memberA, "project", projectA);
      expect(Number(a.totals.realized_value)).toBe(40);
      expect(Number(a.totals.variance_value)).toBe(-60);
      expect(a.totals.due_measurements).toBe(1);
    } finally {
      await db.query(`DELETE FROM register_records WHERE id = $1`, [rev]);
    }
  });

  it("plan source: a real plan row of this project is accepted, another project's row refused", async () => {
    const plan = (await db.query(
      `INSERT INTO daily_plans (region_id, plan_date) VALUES (1, '2099-01-01')
       ON CONFLICT (region_id, plan_date) DO UPDATE SET updated_at = now() RETURNING id`)).rows[0].id as string;
    const mkRow = async (site: string) => (await db.query(
      `INSERT INTO daily_plan_rows (plan_id, region_id, site_id, origin) VALUES ($1, 1, $2, 'added')
       ON CONFLICT (plan_id, site_id) DO UPDATE SET removed = false RETURNING id`, [plan, site])).rows[0].id as string;
    const rowA = await mkRow(siteA); const rowB = await mkRow(siteB);
    const mk = (row: string, code: string) => db.query(
      `INSERT INTO register_records (entity_id, register_key, site_id, region_id, is_global, is_current, state, data)
       VALUES (gen_random_uuid(), 'benefits_realization', $1, 1, false, false, 'in_review', $2::jsonb) RETURNING id`,
      [siteA, JSON.stringify({ benefit_code: code, title: "Plan benefit",
        ...benefitCore(memberA), ...linkage(projectA, memberA), linkage_source: "plan", plan_item_ref: row })]);
    const okId = (await mk(rowA, `BEN-PLAN-${TAG}`)).rows[0].id as string;
    await expect(mk(rowB, `BEN-PLANX-${TAG}`)).rejects.toThrow();
    await db.query(`DELETE FROM register_records WHERE id = $1`, [okId]);
    await db.query(`DELETE FROM daily_plan_rows WHERE plan_id = $1 AND site_id = ANY($2::uuid[])`, [plan, [siteA, siteB]]);
  });

  it("legacy record: no invented link, PMO admin sees it flagged, project/member never do", async () => {
    const legacyId = await (async () => {
      await db.query(`SET session_replication_role = replica`);
      try {
        return (await db.query(
          `INSERT INTO register_records (entity_id, register_key, site_id, region_id, is_global, is_current, state, data)
           VALUES (gen_random_uuid(), 'benefits_realization', NULL, NULL, true, true, 'approved', $1::jsonb) RETURNING id`,
          [JSON.stringify({ benefit_code: `BEN-LEG-${TAG}`, title: "Legacy", target_value: 5, realized_value: 5 })])).rows[0].id as string;
      } finally { await db.query(`SET session_replication_role = origin`); }
    })();
    try {
      const pmo = await register(adminId, "pmo", null, `BEN-LEG-${TAG}`) as unknown as { rows: { legacy_linkage: boolean; project_id: string | null }[]; total: number };
      expect(pmo.total).toBe(1);
      expect(pmo.rows[0]!.legacy_linkage).toBe(true);
      expect(pmo.rows[0]!.project_id).toBeNull();
      expect((await register(memberA, "pmo", null, `BEN-LEG-${TAG}`)).total).toBe(0);
      expect((await register(memberA, "project", projectA, `BEN-LEG-${TAG}`)).total).toBe(0);
    } finally { await db.query(`DELETE FROM register_records WHERE id = $1`, [legacyId]); }
  });


  it("PLAN14-06: owner, baseline and target are enforced leaving entry on every write path", async () => {
    const base = { benefit_code: `BEN-OWN-${TAG}`, title: "Owned", category: "Operational",
      business_owner: memberA, baseline_value: 10, target_value: 100, target_date: "2027-06-30",
      status: "Planned", ...linkage(projectA, memberA) };
    const mk = (data: Record<string, unknown>) => db.query(
      `INSERT INTO register_records (entity_id, register_key, site_id, region_id, is_global, is_current, state, data)
       VALUES (gen_random_uuid(), 'benefits_realization', $1, 1, false, false, 'in_review', $2::jsonb) RETURNING id`,
      [siteA, JSON.stringify(data)]);
    const noBaseline: Record<string, unknown> = { ...base }; delete noBaseline.baseline_value;
    const noOwner: Record<string, unknown> = { ...base }; delete noOwner.business_owner;
    const noTarget: Record<string, unknown> = { ...base }; delete noTarget.target_value;
    await expect(mk(noBaseline)).rejects.toThrow();
    await expect(mk(noOwner)).rejects.toThrow();
    await expect(mk(noTarget)).rejects.toThrow();
    await expect(mk({ ...base, baseline_value: -1 })).rejects.toThrow();
    // Post-closure follow-up without a review date on/after closure is refused.
    await expect(mk({ ...base, post_closure_followup: true, closure_date: "2026-06-01",
      next_review_date: "2026-01-01" })).rejects.toThrow();
    const okId = (await mk({ ...base, post_closure_followup: true, closure_date: "2026-06-01",
      next_review_date: "2026-09-01" })).rows[0].id as string;
    await db.query(`DELETE FROM register_records WHERE id = $1`, [okId]);
    const f = await db.query(
      `SELECT code, required, in_list FROM register_fields
       WHERE register_key = 'benefits_realization' AND code IN ('business_owner','baseline_value','target_value')`);
    expect(f.rows).toHaveLength(3);
    for (const r of f.rows) { expect(r.required).toBe(true); expect(r.in_list).toBe(true); }
  });

  it("PLAN14-14 journey: two projects, one initiation card each, activation of the same project, benefit with no cross leak", async () => {
    await db.query("BEGIN");
    try {
      const mkTeam = async () => {
        const sponsor = await makeUser(db, { status: "active" });
        const pm = await makeUser(db, { status: "active" });
        for (const person of [sponsor, pm]) {
          await grantProfile(db, person.id, [["deliverables", "view"], ["deliverables", "edit"],
            ["deliverables", "approve"], ["approvals", "approve"], ["dashboard", "view"],
            ["benefits_realization", "view"]]);
        }
        return { sponsor, pm };
      };
      const journey = async (team: { sponsor: { id: string }; pm: { id: string } }, suffix: string) => {
        const code = `JRN${TAG}${suffix}`;
        const payload = {
          identity: { code, nameEn: `Journey ${suffix}`, type: "delivery", size: "small", risk: "low" },
          businessCase: { problem: "gap", options: ["build"], benefits: ["coverage"], ownerId: team.sponsor.id },
          charter: { purpose: "deliver", signedBySponsorId: team.sponsor.id, delegatedPmId: team.pm.id },
          governance: { pmoMode: "controlling", steeringRequired: false },
          assignments: [
            { userId: team.sponsor.id, roleCode: "executive_sponsor", isPrimary: true },
            { userId: team.pm.id, roleCode: "project_manager", isPrimary: true },
          ],
          steering: { required: false, members: [] },
        };
        await beginAs(db, team.pm.id);
        const saved = (await db.query("SELECT plc22_initiation_save(NULL,$1::jsonb,$2::jsonb,$3,$4) AS j",
          [JSON.stringify(payload), "[]", "a".repeat(64), `idem-${code}`])).rows[0].j;
        expect(saved.status).toBe("draft");
        // Same card resumed by idempotency; a second card for the same code is refused.
        const again = (await db.query("SELECT plc22_initiation_save(NULL,$1::jsonb,$2::jsonb,$3,$4) AS j",
          [JSON.stringify(payload), "[]", "a".repeat(64), `idem-${code}`])).rows[0].j;
        expect(again.id).toBe(saved.id);
        await db.query("SAVEPOINT dup_card");
        await expect(db.query("SELECT plc22_initiation_save(NULL,$1::jsonb,$2::jsonb,$3,$4) AS j",
          [JSON.stringify(payload), "[]", "b".repeat(64), `other-${code}`]))
          .rejects.toThrow(/already has an initiation package/);
        await db.query("ROLLBACK TO SAVEPOINT dup_card");
        await db.query("SELECT plc22_initiation_submit($1) AS j", [saved.id]);
        // Live decision-pack evidence record for this package (never a fabricated ref).
        const evidence = (await db.query(
          `INSERT INTO plc22_records (item_code, kind, owner_id, project_code, title, payload)
           VALUES ('PLC-061','evidence',$1,$2,'Mandate evidence','{}'::jsonb) RETURNING id`,
          [team.sponsor.id, code])).rows[0];
        await beginAs(db, team.sponsor.id);
        const approved = (await db.query(
          "SELECT plc22_initiation_decide($1,$2,$3,$4::jsonb,$5::jsonb,$6) AS j",
          [saved.id, "approved", "Sponsor approves the initiation card",
           JSON.stringify([{ kind: "evidence", ref: evidence.id }, { kind: "business_case", ref: saved.id }, { kind: "charter", ref: saved.id }]),
           JSON.stringify([{ title: "Confirm benefit owner", ownerId: team.pm.id,
             dueAt: new Date(Date.now() + 7 * 86400000).toISOString() }]),
           `decide-${code}`])).rows[0].j;
        expect(approved.status).toBe("approved_inactive");
        expect(approved.project_id).toBeTruthy();
        const draftProject = await db.query("SELECT status FROM projects WHERE code = $1", [code]);
        expect(draftProject.rows).toHaveLength(1); // exactly one project, still draft
        expect(draftProject.rows[0].status).toBe("draft");
        const active = (await db.query("SELECT plc22_initiation_activate($1,$2) AS j",
          [saved.id, "Sponsor activates the same project"])).rows[0].j;
        expect(active.status).toBe("active");
        expect(active.project_id).toBe(approved.project_id); // same project, never a second one
        const projects = await db.query("SELECT id, status FROM projects WHERE code = $1", [code]);
        expect(projects.rows).toHaveLength(1);
        expect(projects.rows[0].status).toBe("active");
        const members = await db.query(
          "SELECT user_id FROM project_members WHERE project_id = $1", [approved.project_id]);
        expect(members.rows.map((r: { user_id: string }) => r.user_id).sort())
          .toEqual([team.sponsor.id, team.pm.id].sort()); // roles prepared as members
        // Benefit on this project's site: direct source, owner/baseline/target/due after closure.
        const site = (await db.query(
          `INSERT INTO sites (site_code, name, region_id, workflow_version_id, project_id, updated_at)
           SELECT $1, $1, 1, id, $2, now() FROM workflow_definitions WHERE version = 1 RETURNING id`,
          [`ZZ-JRN-${TAG}-${suffix}`, approved.project_id])).rows[0].id as string;
        await db.query(
          `INSERT INTO register_records (entity_id, register_key, site_id, region_id, is_global, is_current, state, data)
           VALUES (gen_random_uuid(), 'benefits_realization', $1, 1, false, true, 'approved', $2::jsonb)`,
          [site, JSON.stringify({ benefit_code: `BEN-JRN-${TAG}-${suffix}`, title: `Journey benefit ${suffix}`,
            category: "Operational", business_owner: team.sponsor.id, baseline_value: 10,
            target_value: 100, realized_value: 40, target_date: "2027-06-30", status: "Planned",
            closure_date: "2019-06-01", post_closure_followup: true, next_review_date: "2020-01-01",
            linkage_source: "direct", project_ref: approved.project_id,
            responsible_user: team.pm.id, due_date: "2027-01-31" })]);
        return { packageId: saved.id as string, projectId: approved.project_id as string };
      };
      const teamA = await mkTeam(); const teamB = await mkTeam();
      const a = await journey(teamA, "A");
      const b = await journey(teamB, "B");
      // Cross permissions: B's PM cannot open A's card nor read A's benefit perspective.
      await beginAs(db, teamB.pm.id);
      await db.query("SAVEPOINT cross_card");
      await expect(db.query("SELECT plc22_initiation_get($1) AS j", [a.packageId]))
        .rejects.toThrow(/outside your scope/);
      await db.query("ROLLBACK TO SAVEPOINT cross_card");
      await db.query("SAVEPOINT cross_benefit");
      await expect(db.query("SELECT public.pmo_benefits_register('project', $1, NULL) AS r", [a.projectId]))
        .rejects.toThrow();
      await db.query("ROLLBACK TO SAVEPOINT cross_benefit");
      const ownB = (await db.query("SELECT public.pmo_benefits_register('project', $1, NULL) AS r",
        [b.projectId])).rows[0].r;
      expect(ownB.rows.map((r: { data: { benefit_code: string } }) => r.data.benefit_code))
        .toEqual([`BEN-JRN-${TAG}-B`]);
      expect(Number(ownB.totals.variance_value)).toBe(-60);
      expect(ownB.totals.due_measurements).toBe(1);
      await beginAs(db, teamA.pm.id);
      const ownA = (await db.query("SELECT public.pmo_benefits_register('project', $1, $2) AS r",
        [a.projectId, `BEN-JRN-${TAG}-B`])).rows[0].r;
      expect(ownA.total).toBe(0); // search cannot leak the other project
    } finally {
      await db.query("ROLLBACK");
    }
  });

  it("pmo_request source: the unified request of that plan item is accepted, another item's or project's request refused", async () => {
    // Positive path needs the #1399 tables (pmo_requests/daily_plan_row_needs). In this
    // carrier's own tree they are absent and the guard is fail-closed (fake refs refused
    // above); where both carriers meet (integration candidate / merged tree) this test
    // exercises the real positive path and the belonging negatives.
    const present = (await db.query(
      `SELECT to_regclass('public.pmo_requests') IS NOT NULL
          AND to_regclass('public.daily_plan_row_needs') IS NOT NULL AS ok`)).rows[0].ok as boolean;
    if (!present) return;
    const mkPlan = async (date: string) => (await db.query(
      `INSERT INTO daily_plans (region_id, plan_date) VALUES (1, $1::date)
       ON CONFLICT (region_id, plan_date) DO UPDATE SET updated_at = now() RETURNING id`, [date])).rows[0].id as string;
    const plan1 = await mkPlan("2099-02-01");
    const plan2 = await mkPlan("2099-02-02");
    const mkLeg = async (plan: string, site: string, project: string, key: string) => {
      const row = (await db.query(
        `INSERT INTO daily_plan_rows (plan_id, region_id, site_id, origin, project_id) VALUES ($1, 1, $2, 'added', $3)
         ON CONFLICT (plan_id, site_id) DO UPDATE SET removed = false, project_id = EXCLUDED.project_id RETURNING id`,
        [plan, site, project])).rows[0].id as string;
      const need = (await db.query(
        `INSERT INTO daily_plan_row_needs (plan_id, plan_row_id, region_id, site_id, project_id, need_vehicle, status)
         VALUES ($1, $2, 1, $3, $4, true, 'generated')
         ON CONFLICT (plan_id, site_id) DO UPDATE SET plan_row_id = EXCLUDED.plan_row_id, project_id = EXCLUDED.project_id RETURNING id`,
        [plan, row, site, project])).rows[0].id as string;
      const req = (await db.query(
        `INSERT INTO pmo_requests (need_id, plan_id, region_id, site_id, project_id, kind, state, reason, source_key)
         VALUES ($1, $2, 1, $3, $4, 'vehicle', 'in_preparation', 'Plan need: vehicle', $5)
         ON CONFLICT (source_key) DO UPDATE SET need_id = EXCLUDED.need_id, project_id = EXCLUDED.project_id RETURNING id`,
        [need, plan, site, project, `benefits-test:${TAG}:${key}`])).rows[0].id as string;
      return { row, need, req };
    };
    const legA = await mkLeg(plan1, siteA, projectA, "a");
    const legA2 = await mkLeg(plan2, siteA, projectA, "a2"); // same project, different plan item
    const legB = await mkLeg(plan1, siteB, projectB, "b"); // other project
    const mk = (row: string, req: string, code: string) => db.query(
      `INSERT INTO register_records (entity_id, register_key, site_id, region_id, is_global, is_current, state, data)
       VALUES (gen_random_uuid(), 'benefits_realization', $1, 1, false, false, 'in_review', $2::jsonb) RETURNING id`,
      [siteA, JSON.stringify({ benefit_code: code, title: "Request benefit",
        ...benefitCore(memberA), ...linkage(projectA, memberA), linkage_source: "pmo_request",
        plan_item_ref: row, pmo_request_ref: req })]);
    try {
      const okId = (await mk(legA.row, legA.req, `BEN-REQ-${TAG}`)).rows[0].id as string;
      await expect(mk(legA.row, legA2.req, `BEN-REQX1-${TAG}`)).rejects.toThrow(); // same project, wrong item
      await expect(mk(legA.row, legB.req, `BEN-REQX2-${TAG}`)).rejects.toThrow(); // other project's request
      await expect(mk(legB.row, legA.req, `BEN-REQX3-${TAG}`)).rejects.toThrow(); // other project's plan item
      await db.query(`DELETE FROM register_records WHERE id = $1`, [okId]);
    } finally {
      await db.query(`DELETE FROM pmo_requests WHERE source_key LIKE $1`, [`benefits-test:${TAG}:%`]);
      await db.query(`DELETE FROM daily_plan_row_needs WHERE plan_id = ANY($1::uuid[])`, [[plan1, plan2]]);
      await db.query(`DELETE FROM daily_plan_rows WHERE plan_id = ANY($1::uuid[])`, [[plan1, plan2]]);
      await db.query(`DELETE FROM daily_plans WHERE id = ANY($1::uuid[])`, [[plan1, plan2]]);
    }
  });

  it("server guard: the PMO request must belong to that plan item, not just the same project", () => {
    const sql = readFileSync(join(__dirname, "..", "prisma", "migrations", "99872_pmo_unification_benefits", "migration.sql"), "utf8");
    expect(sql).toContain("JOIN public.daily_plan_row_needs n ON n.id = q.need_id");
    expect(sql).toContain("JOIN public.daily_plan_rows r ON r.id = n.plan_row_id");
    expect(sql).toContain("q.project_id = $3 AND n.project_id = $3 AND r.project_id = $3");
    expect(sql).toContain("to_regclass('public.daily_plan_row_needs') IS NOT NULL");
    const mirror = readFileSync(join(__dirname, "..", "..", "..", "db", "sql", "99872_pmo_unification_benefits.sql"), "utf8");
    expect(mirror).toBe(sql);
  });
});
