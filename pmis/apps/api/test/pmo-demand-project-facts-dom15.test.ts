import { randomBytes } from "node:crypto";
import type { Client as PgClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { beginAs, makeAdmin, superDb } from "./helpers";

/**
 * DOM-15 (depends DOM-08): an accepted demand of 900 LYD births a
 * project with owner, go-live date and a 900 LYD funding source
 * linked to the project; dedupe warns on the same site alone.
 */
let db: PgClient;
let adminId: string;
beforeAll(async () => { db = await superDb(); adminId = (await makeAdmin(db)).id; });
afterAll(async () => { await db.end(); });

describe("DOM-15 demand project facts", () => {
  it("900 LYD accepted demand -> owner, date, 900 funding", async () => {
    await db.query("BEGIN");
    try {
      const tag = randomBytes(3).toString("hex").toUpperCase();
      const wf = (await db.query(
        "SELECT id FROM public.workflow_definitions WHERE version = 1 LIMIT 1")).rows[0];
      const site = (await db.query(
        `INSERT INTO public.sites (site_code, name, region_id, workflow_version_id,
           delivery_scenario, overall_status, is_active, updated_at)
         VALUES ($1, 'DOM-15 site', 1, $2, 'new_build'::"DeliveryScenario",
                 'in_progress'::"OverallStatus", true, now()) RETURNING id`,
        [`DOM15-${tag}`, wf.id])).rows[0];
      const demand = (await db.query(
        `INSERT INTO public.pmo_demands (code, title, site_id, requested_by, requested_amount, status, total_score)
         VALUES ($1, 'DOM-15 demand', $2, $3, 900, 'scored', 4) RETURNING id, row_version`,
        [`PMO-D-${tag}`, site.id, adminId])).rows[0];
      await beginAs(db, adminId);
      await db.query(
        `SELECT pmo_demand_decide($1::uuid, 'accept', 900, 'DOM-15 acceptance', $2::int, NULL::uuid,
           jsonb_build_object('project_manager_id', $3::text, 'project_type', 'delivery',
             'go_live_date', '2027-06-01', 'funding_currency', 'LYD'))`,
        [demand.id, demand.row_version, adminId]);
      const pid = (await db.query(
        "SELECT pmo_demand_create_project($1::uuid, $2::uuid, true) AS id",
        [demand.id, adminId])).rows[0].id;
      expect(pid).toBeTruthy();
      const project = (await db.query(
        "SELECT owner_user_id, go_live_date::text AS d, project_type, region_id FROM public.projects WHERE id = $1",
        [pid])).rows[0];
      expect(project.owner_user_id).toBe(adminId);
      expect(project.d).toBe("2027-06-01");
      expect(project.project_type).toBe("delivery");
      const funding = (await db.query(
        `SELECT committed_amount::float AS amt, currency, project_id
           FROM public.pmo_funding_sources WHERE demand_id = $1`, [demand.id])).rows;
      expect(funding).toHaveLength(1);
      expect(funding[0].amt).toBe(900);
      expect(funding[0].currency).toBe("LYD");
      expect(funding[0].project_id).toBe(pid);
      const dupe = (await db.query(
        "SELECT pmo_demand_dedupe_check($1::uuid, 'unrelated title', NULL::uuid) AS j",
        [site.id])).rows[0].j;
      expect(dupe.duplicate).toBe(true);
      expect(dupe.reason).toBe("same_site");
    } finally {
      await db.query("ROLLBACK");
    }
  });
});
