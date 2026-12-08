import type { NestExpressApplication } from "@nestjs/platform-express";
import { randomBytes } from "node:crypto";
import type { Client as PgClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { makeUser, startApp, superDb } from "./helpers";
import { regCell } from "./reg-helpers";
import { Actor, addAssignment, newRole, plainAdmin } from "./wf-helpers";

/**
 * Migration 1367 (FINAL-T4): warehouse_items.expiry_date and its entry in the expiry radar (0360). The item writer takes and audits the date; the radar notices the
 * holders of the Warehouse Matrix row once per item, date and lead step, for active items only, and changes nothing.
 */
const REGION = 7;
const U = randomBytes(3).toString("hex").toUpperCase();
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
});
afterAll(async () => {
  await app?.close();
  await db?.end();
});

const day = async (n: number): Promise<string> => (await db.query(`SELECT (cal_today() + $1::int)::text AS d`, [n])).rows[0].d as string;
const notices = async (u: string): Promise<{ title: string; link: string; channel: string }[]> =>
  (await db.query(`SELECT title, link, channel::text AS channel FROM notifications WHERE kind = 'expiry_radar' AND user_id = $1 ORDER BY created_at, title`, [u])).rows;

/** Runs one statement in a signed job context, committed (the shape of the scheduled jobs). */
async function asJob(c: Pick<PgClient, 'query'>, sql: string, jobName = 'test'): Promise<{ rows: Record<string, unknown>[] }> {
  await c.query('BEGIN');
  try {
    await beginAs(c, null, { via: 'job', jobName });
    const r = await c.query(sql);
    await c.query('COMMIT');
    return r;
  } catch (e) {
    await c.query('ROLLBACK');
    throw e;
  }
}

describe("warehouse item expiry date (1367)", () => {
  it("the item writer takes, shows, changes and clears the date, with an audit row", async () => {
    const d = await day(100);
    const c = await admin.api.call("post", "/warehouse/items", { code: `EXP-${U}-A`, name_en: "Expiry item", uom: "pcs", expiry_date: d, reason: "Item with an expiry date" });
    expect(c.status).toBe(201);
    const id = (c.body as { id: string }).id;
    const got = await admin.api.call("get", `/warehouse/items/${id}`);
    expect(got.body).toMatchObject({ expiry_date: d });
    const d2 = await day(200);
    const ed = await admin.api.call("patch", `/warehouse/items/${id}`, { expiry_date: d2, reason: "Moved the date" }, { "If-Match": `"${(got.body as { version: number }).version}"` });
    expect(ed.status).toBe(200);
    const audit = await db.query(`SELECT after ->> 'expiry_date' AS a FROM audit_log WHERE entity_id = $1 ORDER BY id DESC LIMIT 1`, [id]);
    expect(audit.rows[0].a).toBe(d2);
    const got2 = await admin.api.call("get", `/warehouse/items/${id}`);
    const clr = await admin.api.call("patch", `/warehouse/items/${id}`, { expiry_date: null, reason: "No expiry any more" }, { "If-Match": `"${(got2.body as { version: number }).version}"` });
    expect(clr.status).toBe(200);
    expect((await admin.api.call("get", `/warehouse/items/${id}`)).body).toMatchObject({ expiry_date: null });
    expect((await admin.api.call("post", "/warehouse/items", { code: `EXP-${U}-B`, name_en: "Bad date", uom: "pcs", expiry_date: "31/12/2026", reason: "Bad date format" })).status).toBeGreaterThanOrEqual(400);
  });

  it("the radar notices the Warehouse Matrix holders once per lead step, active items only, and nobody else", async () => {
    const cfg = (await db.query(`SELECT value -> 'registers' -> 'warehouse' AS w FROM settings WHERE key = 'expiry.radar'`)).rows[0].w;
    expect(cfg).toEqual({ field: "expiry_date", lead_days: [30, 14, 7] });
    const roleId = await newRole(db);
    const holder = await makeUser(db, { status: "active" });
    const other = await makeUser(db, { status: "active" });
    await addAssignment(db, holder.id, { roleId, regions: [REGION], modules: ["warehouse"] });
    await addAssignment(db, other.id, { roleId, regions: [REGION], modules: ["warehouse"] });
    await regCell(db, "warehouse", REGION, "entry", { user: [holder.id] });
    const mk = async (code: string, n: number | null, active = true) =>
      (await db.query(
        `INSERT INTO warehouse_items (item_code, item_group, name, expiry_date, is_active) VALUES ($1, 'General', 'Radar item', CASE WHEN $2::int IS NULL THEN NULL ELSE cal_today() + $2::int END, $3) RETURNING id`,
        [code, n, active])).rows[0].id as string;
    const a = await mk(`RAD-${U}-A`, 20);
    await mk(`RAD-${U}-B`, 5);
    await mk(`RAD-${U}-C`, 90);
    await mk(`RAD-${U}-D`, null);
    await mk(`RAD-${U}-E`, 10, false);
    await mk(`RAD-${U}-F`, -3);

    await asJob(db, "SELECT expiry_radar_notify()", 'expiry_radar');
    const first = await notices(holder.id);
    const mine = first.filter((x) => x.title.includes(`RAD-${U}-`));
    expect(mine.map((x) => x.title).sort()).toEqual([
      expect.stringContaining(`Expiry in 30 days or less: Warehouse item RAD-${U}-A (${await day(20)})`),
      expect.stringContaining(`Expiry in 7 days or less: Warehouse item RAD-${U}-B (${await day(5)})`),
    ]);
    expect(mine.every((x) => x.link === "/warehouse" && x.channel === "in_app")).toBe(true);
    expect(await notices(other.id)).toEqual([]);

    // once per item, date and step; a date that changed is a new notice
    await asJob(db, "SELECT expiry_radar_notify()", 'expiry_radar');
    expect((await notices(holder.id)).filter((x) => x.title.includes(`RAD-${U}-`))).toHaveLength(2);
    await db.query(`UPDATE warehouse_items SET expiry_date = cal_today() + 12 WHERE id = $1`, [a]);
    await asJob(db, "SELECT expiry_radar_notify()", 'expiry_radar');
    expect((await notices(holder.id)).filter((x) => x.title.includes(`Expiry in 14 days or less: Warehouse item RAD-${U}-A`))).toHaveLength(1);

    // the radar changes no item
    expect((await db.query(`SELECT expiry_date::text AS d FROM warehouse_items WHERE id = $1`, [a])).rows[0].d).toBe(await day(12));
  });
});
