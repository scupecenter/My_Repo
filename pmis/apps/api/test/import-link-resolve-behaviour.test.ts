import type { NestExpressApplication } from "@nestjs/platform-express";
import { randomBytes } from "node:crypto";
import type { Client as PgClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startApp, superDb } from "./helpers";
import { Actor, makeSite, plainAdmin, Site } from "./wf-helpers";

/**
 * Migration 4330 (links gap 19): a link cell of an upload that holds a record number is resolved to the id of the one record the picker would offer.
 * The checked link used here is the built-in vehicle link of the Car Dispatcher (plate number), which resolves in the scope 0642 checks: a current, approved vehicle.
 */
const U = randomBytes(3).toString("hex").toUpperCase();
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
let site: Site;
let declared = false;
const plate = (s: string) => `T${U}-${s}`;

const vehicle = async (p: string, state = "approved"): Promise<string> =>
  (await db.query(
    `INSERT INTO register_records (entity_id, version_no, register_key, record_type, site_id, region_id, state, is_current, current_level, data)
     VALUES (gen_random_uuid(), 1, 'car_dispatcher', 'vehicle', $1, $2, $3, true, 1, $4::jsonb) RETURNING entity_id`,
    [site.id, site.region, state, JSON.stringify({ plate_no: p })])).rows[0].entity_id as string;
const resolve = async (data: Record<string, unknown>): Promise<{ data: Record<string, unknown>; errors: { path: string; code: string }[] }> => {
  const d = (await db.query(`SELECT imp_link_resolve_data('car_dispatcher', $1::jsonb, $2::uuid) AS r`, [JSON.stringify(data), site.id])).rows[0].r as Record<string, unknown>;
  const e = (await db.query(`SELECT imp_link_resolve_errors('car_dispatcher', $1::jsonb, $2::uuid) AS r`, [JSON.stringify(d), site.id])).rows[0].r as { path: string; code: string }[];
  return { data: d, errors: e };
};

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
  await db.query(`SELECT set_config('app.user_id', $1, false), set_config('app.region_ids', '*', false)`, [admin.user.id]);
  declared = (await db.query(`SELECT 1 FROM register_links WHERE register_key = 'car_dispatcher' AND field_code = 'vehicle_id'`)).rowCount === 1;
  site = await makeSite(db, 5, { prefix: `IMP${U}` });
});
afterAll(async () => {
  await app?.close();
  await db?.end();
});

describe("import link resolve by number (4330)", () => {
  it("the number fields of a label are the plain data keys, the a|b alternates count, field>key and @party are skipped", async () => {
    const r = await db.query(`SELECT imp_link_number_fields(ARRAY['plate_no', 'a|b', 'vehicle_id>plate', '@party']) AS f`);
    expect(r.rows[0].f).toEqual(["a", "b", "plate_no"]);
  });

  it("a number that matches exactly one approved record becomes its id; case and spaces do not matter", async (ctx) => {
    if (declared) ctx.skip();
    const id = await vehicle(plate("A"));
    const r = await resolve({ vehicle_id: `  ${plate("a").toLowerCase()} ` });
    expect(r.data.vehicle_id).toBe(id);
    expect(r.errors).toEqual([]);
  });

  it("an id is kept as it is, a blank cell is no error, and other keys of the row are untouched", async (ctx) => {
    if (declared) ctx.skip();
    const id = await vehicle(plate("B"));
    expect((await resolve({ vehicle_id: id, note: "x" })).data).toEqual({ vehicle_id: id, note: "x" });
    expect(await resolve({ vehicle_id: "   ", note: "x" })).toEqual({ data: { vehicle_id: "   ", note: "x" }, errors: [] });
  });

  it("no match is link_not_found and more than one match is link_ambiguous; the value stays for the error report", async (ctx) => {
    if (declared) ctx.skip();
    await vehicle(plate("C"));
    await vehicle(plate("C"));
    await vehicle(plate("D"), "entry");
    const dup = await resolve({ vehicle_id: plate("C") });
    expect(dup.errors).toEqual([expect.objectContaining({ path: "/data/vehicle_id", code: "link_ambiguous" })]);
    expect(dup.data.vehicle_id).toBe(plate("C"));
    const missing = await resolve({ vehicle_id: plate("ZZ") });
    expect(missing.errors).toEqual([expect.objectContaining({ path: "/data/vehicle_id", code: "link_not_found" })]);
    const notApproved = await resolve({ vehicle_id: plate("D") });
    expect(notApproved.errors).toEqual([expect.objectContaining({ code: "link_not_found" })]);
  });

  it("is read only: the functions write nothing", async () => {
    const before = (await db.query(`SELECT count(*)::int AS n FROM register_records WHERE register_key = 'car_dispatcher'`)).rows[0].n as number;
    await resolve({ vehicle_id: plate("A") });
    expect((await db.query(`SELECT count(*)::int AS n FROM register_records WHERE register_key = 'car_dispatcher'`)).rows[0].n).toBe(before);
  });
});
