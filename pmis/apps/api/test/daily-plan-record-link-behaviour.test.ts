import type { NestExpressApplication } from "@nestjs/platform-express";
import { randomBytes } from "node:crypto";
import type { Client as PgClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startApp, superDb } from "./helpers";
import { Actor, actor, makeSite, Site, taskDef } from "./wf-helpers";

/**
 * Migration 4135 (gap 16): a typed record link on a daily-plan row, behind ui.features daily_plan_link.record_link (off by default). The record must be a current
 * record of an enabled register at the same site and region as the row; clearing is always allowed; nothing is blocked and no record is changed.
 * Region 7, Sunday 2025-06-22, synthetic site and records.
 */
const REGION = 7;
const D = "2025-06-22";
const U = randomBytes(3).toString("hex").toUpperCase();
type J = Record<string, any>;
let app: NestExpressApplication;
let db: PgClient;
let l1: Actor;
let site: Site;
let other: Site;
let recHere: string;
let recElsewhere: string;
let saved: unknown = null;

const base = `/daily-plans/${D}/regions/${REGION}`;
const plan = async (): Promise<J> => {
  const body = (await l1.api.call("get", `/daily-plans?date=${D}&region_id=${REGION}`)).body as J;
  return { version: (body.plans as J[]).find((p) => p.region_id === REGION)!.version, row: (body.rows as J[]).find((r) => r.site_id === site.id) };
};
const save = async (body: J) => l1.api.call("patch", `${base}/sites/${site.id}`, body, { "If-Match": `"${(await plan()).version}"` });
const setSwitch = (on: boolean) =>
  db.query(`UPDATE settings SET value = jsonb_set(coalesce(value, '{}'::jsonb), '{sections,daily_plan_link}', $1::jsonb, true) WHERE key = 'ui.features'`, [JSON.stringify({ record_link: on })]);
const record = async (s: Site): Promise<string> =>
  (await db.query(
    `INSERT INTO register_records (entity_id, version_no, register_key, site_id, region_id, state, is_current, current_level, data)
     VALUES (gen_random_uuid(), 1, 'procurement', $1, $2, 'entry', true, 1, $3::jsonb) RETURNING entity_id`,
    [s.id, REGION, JSON.stringify({ scope: "CW", delivery: "Outsourced", po_wo_no: `PO-${U}` })])).rows[0].entity_id as string;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  saved = (await db.query(`SELECT value #> '{sections,daily_plan_link}' AS v FROM settings WHERE key = 'ui.features'`)).rows[0]?.v ?? null;
  l1 = await actor(app, db, { level: "entry", regions: [REGION], grants: [["sites", "view"], ["sites", "edit"], ["sites", "export"], ["approvals", "view"]] });
  const c = await db.query(`INSERT INTO matrix_cells (register_key, level, rule, region_id, is_global, updated_at) VALUES ('daily_plan', 1, 'any_one', $1, false, now()) RETURNING id`, [REGION]);
  await db.query(`INSERT INTO matrix_cell_assignees (cell_id, kind, ref_id) VALUES ($1, 'user', $2)`, [c.rows[0].id, l1.user.id]);
  site = await makeSite(db, REGION, { prefix: `DPL${U}` });
  other = await makeSite(db, REGION, { prefix: `DPO${U}` });
  const td = await taskDef(db, "B5");
  await db.query(
    `INSERT INTO task_instances (site_id, region_id, task_def_id, state, current_level, levels_required, planned_date, level_opened_at, level_round, updated_at)
     VALUES ($1, $2, $3, 'open'::"TaskState", 1, 2, $4, now(), 1, now())`, [site.id, REGION, td.id, D]);
  recHere = await record(site);
  recElsewhere = await record(other);
});
afterAll(async () => {
  if (saved) await db.query(`UPDATE settings SET value = jsonb_set(value, '{sections,daily_plan_link}', $1::jsonb, true) WHERE key = 'ui.features'`, [JSON.stringify(saved)]);
  await app?.close();
  await db?.end();
});

describe("daily plan record link (4135)", () => {
  it("is off by default: setting a link is refused with link_disabled", async () => {
    expect(saved).toEqual({ record_link: false });
    const r = await save({ reason: "Link while off", linked_register_key: "procurement", linked_entity_id: recHere });
    expect(r.status).toBe(422);
    expect(r.body.errors).toEqual([expect.objectContaining({ path: "/linked_entity_id", code: "link_disabled" })]);
  });

  it("with the switch on: links a current record of the same site, shows record_link, audits it, and refuses another site, a missing record and a bad register", async () => {
    await setSwitch(true);
    try {
      const ok = await save({ reason: "Link the order", linked_register_key: "procurement", linked_entity_id: recHere });
      expect(ok.status).toBe(200);
      const link = (await plan()).row.record_link as J;
      expect(link).toMatchObject({ register_key: "procurement", entity_id: recHere, href: `/registers/procurement?record=${recHere}` });
      const audit = await db.query(`SELECT after FROM audit_log WHERE action = 'daily_plan.row_changed' ORDER BY id DESC LIMIT 1`);
      expect(JSON.stringify(audit.rows[0]?.after)).toContain(recHere);

      const wrongSite = await save({ reason: "Other site", linked_register_key: "procurement", linked_entity_id: recElsewhere });
      expect(wrongSite.status).toBe(422);
      expect(wrongSite.body.errors).toEqual([expect.objectContaining({ path: "/linked_entity_id", code: "not_found" })]);
      const missing = await save({ reason: "No record", linked_register_key: "procurement", linked_entity_id: "00000000-0000-4000-8000-000000000000" });
      expect(missing.status).toBe(422);
      const badKey = await save({ reason: "Bad register", linked_register_key: "no_such_register", linked_entity_id: recHere });
      expect(badKey.status).toBe(422);
      expect(badKey.body.errors).toEqual([expect.objectContaining({ path: "/linked_register_key", code: "invalid" })]);
      expect(((await plan()).row.record_link as J).entity_id).toBe(recHere);
      expect((await db.query(`SELECT 1 FROM register_records WHERE entity_id = $1 AND is_current`, [recHere])).rowCount).toBe(1);
    } finally {
      await setSwitch(false);
    }
  });

  it("clearing is allowed while the switch is off, and the database keeps both columns or none", async () => {
    const cleared = await save({ reason: "Clear the link", linked_register_key: null, linked_entity_id: null });
    expect(cleared.status).toBe(200);
    expect((await plan()).row.record_link).toBeNull();
    await expect(db.query(`UPDATE daily_plan_rows SET linked_register_key = 'procurement' WHERE site_id = $1`, [site.id])).rejects.toThrow(/daily_plan_rows_record_link_both/);
  });
});
