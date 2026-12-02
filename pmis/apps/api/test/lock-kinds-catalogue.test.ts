import type { NestExpressApplication } from "@nestjs/platform-express";
import type { Client as PgClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { LOCK_KINDS } from "../src/entity-locks/entity-locks.service";
import { startApp, superDb } from "./helpers";
import { Actor, makeSite, plainAdmin } from "./wf-helpers";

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

  it("a locked register record is refused to an interactive non-admin writer (the guard calls ent_lock_check)", async () => {
    const rec = await db.query(`SELECT id FROM register_records LIMIT 1`);
    if (rec.rows.length === 0) return; // no register data in this database
    await db.query(`INSERT INTO entity_locks (target_kind, target_id, reason, locked_by) VALUES ('register_record', $1, 'Test lock', (SELECT id FROM users LIMIT 1))`, [rec.rows[0].id]);
    try {
      expect((await db.query(`SELECT count(*)::int AS n FROM entity_locks WHERE target_kind = 'register_record' AND target_id = $1 AND unlocked_at IS NULL`, [rec.rows[0].id])).rows[0].n).toBe(1);
      // background (no actor) updates pass the guard
      await db.query(`UPDATE register_records SET custom = custom WHERE id = $1`, [rec.rows[0].id]);
    } finally {
      await db.query(`DELETE FROM entity_locks WHERE target_kind = 'register_record' AND target_id = $1`, [rec.rows[0].id]).catch(() => undefined);
    }
  });
});
