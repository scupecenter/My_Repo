import type { NestExpressApplication } from "@nestjs/platform-express";
import type { Client as Pg } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { makeUser, startApp, superDb } from "./helpers";

/** Migration 1221: seeded roles and teams with default permission presets. Seed rows only: no profile, grant or assignment is changed. */
let app: NestExpressApplication;
let db: Pg;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
afterAll(async () => {
  await app.close();
  await db.end();
});

const NEW = ["RFD_TL", "FIN_ADVISOR", "SITE_ENG", "CW_ENG", "WL_ENG", "IP_ENG", "TE_ENG", "DESIGN_ENG", "ACQ_ENG", "DATA_ENTRY", "REVIEWER", "ADMIN"];

describe("seeded role presets", () => {
  it("seeds the roles with level 1 = data_entry, level 2 = team_lead, admin = system_admin", async () => {
    const r = await db.query(
      `SELECT r.code, p.code AS profile FROM roles r JOIN permission_profiles p ON p.id = r.default_profile_id WHERE r.code = ANY($1::text[])`,
      [NEW],
    );
    const by = Object.fromEntries(r.rows.map((x) => [x.code, x.profile]));
    expect(Object.keys(by).sort()).toEqual([...NEW].sort());
    expect(by.RFD_TL).toBe("team_lead");
    expect(by.ADMIN).toBe("system_admin");
    expect(by.REVIEWER).toBe("reviewer");
    for (const c of ["FIN_ADVISOR", "SITE_ENG", "CW_ENG", "WL_ENG", "IP_ENG", "TE_ENG", "DESIGN_ENG", "ACQ_ENG", "DATA_ENTRY"]) expect(by[c]).toBe("data_entry");
  });

  it("leaves the existing roles and their profiles as they were, and the new ones are not platform-locked", async () => {
    const r = await db.query(`SELECT r.code, p.code AS profile FROM roles r JOIN permission_profiles p ON p.id = r.default_profile_id WHERE r.code IN ('PM','CW_TL','TE_TL','SITE_ENG_CW','SITE_ENG_TE')`);
    const by = Object.fromEntries(r.rows.map((x) => [x.code, x.profile]));
    expect(by.PM).toBe("project_manager");
    expect(by.CW_TL).toBe("team_lead");
    expect(by.SITE_ENG_CW).toBe("data_entry");
    for (const c of NEW.filter((x) => x !== "FIN_ADVISOR")) expect((await db.query(`SELECT role_code_protected($1) AS p`, [c])).rows[0].p).toBe(false);
    // FIN_ADVISOR is named by platform rules now (PMO routing + advisor-only disbursement): locked.
    expect((await db.query(`SELECT role_code_protected($1) AS p`, ["FIN_ADVISOR"])).rows[0].p).toBe(true);
  });

  it("Financial Advisor is a PMO position: PMO dashboard, central money modules, least-privilege defaults", async () => {
    const r = await db.query(
      `SELECT dashboard_tabs, default_all_regions, default_all_modules FROM roles WHERE code = 'FIN_ADVISOR'`,
    );
    expect(r.rows[0].dashboard_tabs).toEqual(expect.arrayContaining(["pmo"]));
    expect(r.rows[0].default_all_regions).toBe(false);
    expect(r.rows[0].default_all_modules).toBe(false);
    const m = await db.query(
      `SELECT d.module_key FROM role_default_modules d JOIN roles r ON r.id = d.role_id WHERE r.code = 'FIN_ADVISOR'`,
    );
    expect(m.rows.map((x) => x.module_key).sort()).toEqual(["financial_advances", "invoices"]);
  });

  it("PMO ownership and exclusive disbursement guard: non-advisor refused in the database", async () => {
    const r = await db.query(
      `SELECT code, dashboard_tabs FROM roles WHERE code IN ('FIN_ADVISOR','FIN_OFFICER','FLEET_DISPATCHER')`,
    );
    for (const row of r.rows) expect(row.dashboard_tabs).toEqual(expect.arrayContaining(["pmo"]));
    await expect(
      db.query(`SELECT pmo_assert_financial_advisor('00000000-0000-4000-8000-000000000000'::uuid)`),
    ).rejects.toThrow(/only the PMO Financial Advisor/);
  });


  it("holder door: active advisor passes; expired assignment and suspended holder are refused", async () => {
    const role = (await db.query(`SELECT id FROM roles WHERE code = 'FIN_ADVISOR'`)).rows[0].id;
    const holder = await makeUser(db, { assigned: false, status: "active" });
    const expired = await makeUser(db, { assigned: false, status: "active" });
    const suspended = await makeUser(db, { assigned: false, status: "suspended" });
    const ids = [holder.id, expired.id, suspended.id];
    try {
      await db.query(
        `INSERT INTO user_role_assignments (user_id, role_id, permission_level, all_regions, all_modules, valid_from) VALUES ($1, $2, 'view', true, true, now() - interval '1 day')`,
        [holder.id, role],
      );
      await db.query(
        `INSERT INTO user_role_assignments (user_id, role_id, permission_level, all_regions, all_modules, valid_from, valid_to) VALUES ($1, $2, 'view', true, true, now() - interval '2 days', now() - interval '1 day')`,
        [expired.id, role],
      );
      await db.query(
        `INSERT INTO user_role_assignments (user_id, role_id, permission_level, all_regions, all_modules, valid_from) VALUES ($1, $2, 'view', true, true, now() - interval '1 day')`,
        [suspended.id, role],
      );
      const listed = (await db.query(`SELECT pmo_financial_advisor_ids() AS id`)).rows.map((x) => x.id);
      expect(listed).toContain(holder.id);
      expect(listed).not.toContain(expired.id);
      expect(listed).not.toContain(suspended.id);
      await db.query(`SELECT pmo_assert_financial_advisor($1::uuid)`, [holder.id]);
      await expect(db.query(`SELECT pmo_assert_financial_advisor($1::uuid)`, [expired.id])).rejects.toThrow(
        /only the PMO Financial Advisor/,
      );
      await expect(db.query(`SELECT pmo_assert_financial_advisor($1::uuid)`, [suspended.id])).rejects.toThrow(
        /only the PMO Financial Advisor/,
      );
    } finally {
      await db.query(`DELETE FROM user_role_assignments WHERE user_id = ANY($1::uuid[])`, [ids]);
      await db.query(`DELETE FROM users WHERE id = ANY($1::uuid[])`, [ids]);
    }
  });

  it("two projects: region-scoped advisor passes project A and is refused for project B; money module required", async () => {
    const role = (await db.query(`SELECT id FROM roles WHERE code = 'FIN_ADVISOR'`)).rows[0].id;
    const scoped = await makeUser(db, { assigned: false, status: "active" });
    const sitesOnly = await makeUser(db, { assigned: false, status: "active" });
    const tag = Date.now().toString(36).toUpperCase();
    const projA = (await db.query(`INSERT INTO projects (code, name_en, region_id) VALUES ($1, 'advisor A', 1) RETURNING id`, [`FA${tag}`])).rows[0].id;
    const projB = (await db.query(`INSERT INTO projects (code, name_en, region_id) VALUES ($1, 'advisor B', 2) RETURNING id`, [`FB${tag}`])).rows[0].id;
    try {
      // Region 1 + financial_advances only (deferred scope check runs at COMMIT).
      await db.query("BEGIN");
      const a1 = (await db.query(
        `INSERT INTO user_role_assignments (user_id, role_id, permission_level, valid_from) VALUES ($1, $2, 'view', now() - interval '1 day') RETURNING id`,
        [scoped.id, role],
      )).rows[0].id;
      await db.query(`INSERT INTO user_role_assignment_regions (assignment_id, region_id) VALUES ($1, 1)`, [a1]);
      await db.query(`INSERT INTO user_role_assignment_modules (assignment_id, module_key) VALUES ($1, 'financial_advances')`, [a1]);
      await db.query("COMMIT");
      // All regions but the sites module only: not a money holder anywhere.
      await db.query("BEGIN");
      const a2 = (await db.query(
        `INSERT INTO user_role_assignments (user_id, role_id, permission_level, all_regions, valid_from) VALUES ($1, $2, 'view', true, now() - interval '1 day') RETURNING id`,
        [sitesOnly.id, role],
      )).rows[0].id;
      await db.query(`INSERT INTO user_role_assignment_modules (assignment_id, module_key) VALUES ($1, 'sites')`, [a2]);
      await db.query("COMMIT");

      const idsA = (await db.query(`SELECT pmo_financial_advisor_ids($1::uuid) AS id`, [projA])).rows.map((x) => x.id);
      const idsB = (await db.query(`SELECT pmo_financial_advisor_ids($1::uuid) AS id`, [projB])).rows.map((x) => x.id);
      expect(idsA).toContain(scoped.id);
      expect(idsB).not.toContain(scoped.id);
      expect(idsA).not.toContain(sitesOnly.id);
      const listed = (await db.query(`SELECT pmo_financial_advisor_ids() AS id`)).rows.map((x) => x.id);
      expect(listed).toContain(scoped.id);
      expect(listed).not.toContain(sitesOnly.id);
      await db.query(`SELECT pmo_assert_financial_advisor($1::uuid, $2::uuid)`, [scoped.id, projA]);
      await expect(db.query(`SELECT pmo_assert_financial_advisor($1::uuid, $2::uuid)`, [scoped.id, projB])).rejects.toThrow(
        /only the PMO Financial Advisor for this project/,
      );
      await expect(db.query(`SELECT pmo_assert_financial_advisor($1::uuid, NULL::uuid)`, [scoped.id])).rejects.toThrow(
        /only the PMO Financial Advisor for this project/,
      );
      await expect(db.query(`SELECT pmo_assert_financial_advisor($1::uuid, $2::uuid)`, [sitesOnly.id, projA])).rejects.toThrow(
        /only the PMO Financial Advisor for this project/,
      );
    } finally {
      await db.query(`DELETE FROM user_role_assignments WHERE user_id = ANY($1::uuid[])`, [[scoped.id, sitesOnly.id]]);
      await db.query(`DELETE FROM users WHERE id = ANY($1::uuid[])`, [[scoped.id, sitesOnly.id]]);
      await db.query(`DELETE FROM projects WHERE id = ANY($1::uuid[])`, [[projA, projB]]);
    }
  });

  it("seeds the five teams as empty groups with no admin flag, and adds no assignment", async () => {
    const g = await db.query(
      `SELECT g.name, g.is_system_admins, (SELECT count(*)::int FROM group_members m WHERE m.group_id = g.id) AS members FROM groups g
       WHERE g.name IN ('TE Team','CW Team','RF & Design Team','Acquisition Team','Procurement Team')`,
    );
    expect(g.rowCount).toBe(5);
    expect(g.rows.every((x) => x.is_system_admins === false && x.members === 0)).toBe(true);
    // FIN_ADVISOR is assigned by the Financial Hub suite running in parallel
    // against the same database; the seed itself adds no assignment, which
    // the other seeded positions prove without racing that suite.
    const a = await db.query(`SELECT count(*)::int AS n FROM user_role_assignments a JOIN roles r ON r.id = a.role_id WHERE r.code = ANY($1::text[])`, [NEW.filter((c) => c !== "FIN_ADVISOR")]);
    expect(a.rows[0].n).toBe(0);
  });
});
