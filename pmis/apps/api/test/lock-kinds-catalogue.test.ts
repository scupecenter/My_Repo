import type { NestExpressApplication } from "@nestjs/platform-express";
import type { Client as PgClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { LOCK_KINDS } from "../src/entity-locks/entity-locks.service";
import { beginAs, startApp, superDb } from "./helpers";
import { Actor, actor, makeSite, plainAdmin } from "./wf-helpers";

/** Migration 4036 (gap LNK-39): the kinds of entity_locks are a catalogue; register records and sites are lockable. */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
beforeAll(async () => { app = await startApp(); db = await superDb(); admin = await plainAdmin(app, db); });
afterAll(async () => { await app?.close(); await db?.end(); });

describe("lock kinds catalogue (4036)", () => {
  it("the SQL catalogue and the API list are the same six kinds", async () => {
    const r = await db.query(`SELECT k ->> 'kind' AS kind FROM jsonb_array_elements(ent_lock_kinds()) k ORDER BY 1`);
    expect(r.rows.map((x) => x.kind)).toEqual([...LOCK_KINDS].sort());
  });

  it("GET /entity-locks/kinds returns the catalogue with open counts", async () => {
    const res = await admin.api.call("get", "/entity-locks/kinds");
    expect(res.status).toBe(200);
    expect(res.body.map((k: { kind: string }) => k.kind).sort()).toEqual([...LOCK_KINDS].sort());
    expect(res.body.find((k: { kind: string }) => k.kind === "site")).toMatchObject({ record: true, column: false, open_records: expect.any(Number) });
  });

  it("locks and unlocks a site; the list labels it with the site code; both are audited", async () => {
    const site = await makeSite(db, 5);
    const on = await admin.api.call("post", `/entity-locks/site/${site.id}`, { reason: "Freeze the identity" });
    expect(on.status).toBe(200);
    const l = await admin.api.call("get", "/entity-locks?kind=site");
    expect(l.body.records.find((x: { target_id: string }) => x.target_id === site.id)).toMatchObject({ kind: "site", label: site.code });
    expect((await admin.api.call("post", `/entity-locks/site/${site.id}`, { reason: "Again" })).status).toBe(409);
    const off = await admin.api.call("delete", `/entity-locks/site/${site.id}`, { reason: "Done" });
    expect(off.status).toBe(200);
    const a = await db.query(`SELECT action FROM audit_log WHERE entity_id = $1 AND action IN ('entity_lock','entity_unlock') ORDER BY id`, [site.id]);
    expect(a.rows.map((x) => x.action)).toEqual(["entity_lock", "entity_unlock"]);
  });

  it("an unknown kind is refused, a missing target is 404, and a column lock on a record-only kind is refused", async () => {
    expect((await admin.api.call("post", `/entity-locks/nothing/${"00000000-0000-4000-8000-000000000001"}`, { reason: "No such kind" })).status).toBe(422);
    expect((await admin.api.call("post", `/entity-locks/site/${"00000000-0000-4000-8000-000000000001"}`, { reason: "No such site" })).status).toBe(404);
    expect((await admin.api.call("post", `/entity-locks/columns/site/name`, { reason: "Record only kind" })).status).toBe(422);
  });

  it("an interactive non-admin writer is refused on a locked site and a locked register record; a System Admin and background work pass", async () => {
    // a writer with edit rights on sites and on the register, but no administer and no System Admin
    const writer = await actor(app, db, { level: "entry", grants: [["sites", "view"], ["sites", "edit"], ["risks", "view"], ["risks", "edit"]] });
    const site = await makeSite(db, 5);
    const rec = await db.query(
      `INSERT INTO register_records (entity_id, register_key, region_id, site_id, state, is_current) VALUES (gen_random_uuid(), 'risks', 5, $1, 'approved', true) RETURNING id`,
      [site.id],
    );
    const recId = rec.rows[0].id as string;
    expect((await admin.api.call("post", `/entity-locks/site/${site.id}`, { reason: "Freeze the identity" })).status).toBe(200);
    expect((await admin.api.call("post", `/entity-locks/register_record/${recId}`, { reason: "Freeze the record" })).status).toBe(200);
    try {
      // the interactive writer is refused by the guard on both kinds, acting as themselves (the signed context of beginAs)
      await db.query("BEGIN");
      try {
        await beginAs(db, writer.user.id);
        await expect(db.query(`UPDATE sites SET name = name || ' x' WHERE id = $1`, [site.id])).rejects.toThrow(/register_locked/);
        await expect(db.query(`UPDATE register_records SET custom = custom || '{"t":1}'::jsonb WHERE id = $1`, [recId])).rejects.toThrow(/register_locked/);
      } finally {
        await db.query("ROLLBACK");
      }
      // a System Admin changes the locked rows
      await db.query("BEGIN");
      try {
        await beginAs(db, admin.user.id);
        await db.query(`UPDATE sites SET name = name || ' a' WHERE id = $1`, [site.id]);
        await db.query(`UPDATE register_records SET custom = custom || '{"t":2}'::jsonb WHERE id = $1`, [recId]);
      } finally {
        await db.query("ROLLBACK");
      }
      // background work (no actor) is not stopped
      await db.query(`UPDATE sites SET name = name || ' b' WHERE id = $1`, [site.id]);
      await db.query(`UPDATE register_records SET custom = custom || '{"t":3}'::jsonb WHERE id = $1`, [recId]);
    } finally {
      await db.query(`DELETE FROM entity_locks WHERE target_id IN ($1, $2)`, [site.id, recId]).catch(() => undefined);
    }
  });
});
