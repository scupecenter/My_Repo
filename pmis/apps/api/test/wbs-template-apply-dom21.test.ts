import type { Client as PgClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { beginAs, makeAdmin, superDb } from "./helpers";

/**
 * DOM-21: applying a WBS template used to answer created:0 (template nodes
 * hidden by row security, INSERT naming a missing column). The door now
 * creates a dated parent+children tree with predecessors on an empty site,
 * refuses a second apply, and the six templates carry distinct content.
 */
let db: PgClient;
let adminId: string;
beforeAll(async () => { db = await superDb(); adminId = (await makeAdmin(db)).id; });
afterAll(async () => { await db.end(); });

describe("DOM-21 wbs template apply", () => {
  it("empty site + rooftop gives a dated tree; second apply is refused", async () => {
    await db.query("BEGIN");
    try {
      const site = (await db.query(
        "SELECT id FROM public.sites WHERE is_active LIMIT 1")).rows[0];
      expect(site).toBeTruthy();
      await db.query(
        `DELETE FROM public.pmo_wbs_dependencies WHERE from_node_id IN
           (SELECT id FROM public.pmo_wbs_nodes WHERE site_id = $1)`, [site.id]);
      await db.query("DELETE FROM public.pmo_wbs_nodes WHERE site_id = $1", [site.id]);
      await db.query(
        `UPDATE public.settings SET value = jsonb_set(coalesce(value,'{}'::jsonb),
           '{sections,pmo_wbs,enabled}', 'true'::jsonb, true) WHERE key = 'ui.features'`);
      await beginAs(db, adminId);
      const r = (await db.query(
        "SELECT wbs_template_apply($1, 'rooftop', DATE '2027-01-04', 'DOM-21 rooftop proof') AS j",
        [site.id])).rows[0].j;
      expect(r.created).toBeGreaterThan(1);
      const nodes = (await db.query(
        `SELECT code, parent_id, planned_start, planned_finish, duration_days
           FROM public.pmo_wbs_nodes WHERE site_id = $1 AND removed_at IS NULL ORDER BY code`,
        [site.id])).rows;
      expect(nodes).toHaveLength(r.created);
      expect(nodes.every((n: { planned_start: unknown; planned_finish: unknown }) =>
        n.planned_start && n.planned_finish)).toBe(true);
      const root = nodes.find((n: { code: string }) => n.code === "rooftop");
      expect(root).toBeTruthy();
      expect(nodes.filter((n: { parent_id: string | null }) => n.parent_id === root.id).length)
        .toBe(r.created - 1);
      const deps = (await db.query(
        `SELECT count(*)::int AS c FROM public.pmo_wbs_dependencies d
          JOIN public.pmo_wbs_nodes n ON n.id = d.to_node_id WHERE n.site_id = $1`,
        [site.id])).rows[0];
      expect(deps.c).toBeGreaterThan(0);
      await db.query("SAVEPOINT second_apply");
      await expect(db.query(
        "SELECT wbs_template_apply($1, 'rooftop', DATE '2027-01-04', 'DOM-21 second apply') AS j",
        [site.id])).rejects.toThrow(/already applied/);
      await db.query("ROLLBACK TO SAVEPOINT second_apply");
    } finally {
      await db.query("ROLLBACK");
    }
  });

  it("the six templates have distinct node sets with predecessors and parents", async () => {
    const rows = (await db.query(
      `SELECT template_code, count(*)::int AS c,
              count(*) FILTER (WHERE parent_code IS NOT NULL)::int AS children,
              count(*) FILTER (WHERE cardinality(predecessors) > 0)::int AS with_pred,
              string_agg(node_code, ',' ORDER BY sort_order) AS codes
         FROM public.wbs_template_nodes GROUP BY template_code`)).rows;
    expect(rows.length).toBeGreaterThanOrEqual(6);
    const sets = new Set(rows.map((r: { codes: string }) => r.codes));
    expect(sets.size).toBe(rows.length);
    for (const r of rows) {
      expect(r.children).toBeGreaterThan(0);
      expect(r.with_pred).toBeGreaterThan(0);
    }
  });
});

// ---- DOM-21 execution proof as sham_app (real doors, rolled back) ----
import { beginAs as execBeginAs, makeAdmin as execMakeAdmin, superDb as execSuperDb } from './helpers';
let execDb: import('pg').Client; let execAdminId: string;
beforeAll(async () => { execDb = await execSuperDb(); execAdminId = (await execMakeAdmin(execDb)).id; });
afterAll(async () => { await execDb.end(); });
async function asApp<T>(run: () => Promise<T>): Promise<T> {
  await execDb.query('SET LOCAL ROLE sham_app');
  try { return await run(); } finally { await execDb.query('RESET ROLE'); }
}
describe('DOM-21 execution proof as sham_app', () => {
  it('entry door executes as sham_app with definer owner; anon refused', async () => {
    await execDb.query('BEGIN');
    try {
      const cat = (await execDb.query(
        `SELECT r.rolname AS owner,
                has_function_privilege('sham_app', p.oid, 'EXECUTE') AS app_exec
           FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
           JOIN pg_roles r ON r.oid = p.proowner
          WHERE n.nspname = 'public' AND p.proname = $1`, ['wbs_template_apply'])).rows[0];
      expect(cat.owner).toBe('sham_definer');
      expect(cat.app_exec).toBe(true);
      await execBeginAs(execDb, execAdminId, {});

      await execBeginAs(execDb, null, {});
      await execDb.query('SAVEPOINT exec_refused');
      await expect(asApp(() => execDb.query("SELECT public.wbs_template_apply('00000000-0000-4000-8000-000000000001'::uuid,'greenfield_tower',current_date,'dom21 anon') AS j"))).rejects.toThrow(/actor|privilege|job/i);
      await execDb.query('ROLLBACK TO SAVEPOINT exec_refused');
    } finally { await execDb.query('ROLLBACK'); }
  });
});
