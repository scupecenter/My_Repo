import type { NestExpressApplication } from "@nestjs/platform-express";
import { Client as PgClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startApp, superDb } from "./helpers";
import { G } from "./reg-helpers";
import { actor } from "./wf-helpers";

/** One event writer (migration 4812, U-24): audit and gate streams land in audit_log through log_audit_write; every other stream is refused. */
let app: NestExpressApplication;
let db: PgClient;
beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
afterAll(async () => {
  await db.end();
  await app.close();
});

async function asApp<T>(userId: string | null, sql: string, args: unknown[] = []): Promise<T[]> {
  const c = await superDb();
  try {
    await c.query("BEGIN");
    await c.query("SET LOCAL ROLE pmis_app");
    await c.query(`SELECT set_config('app.user_id', $1, true)`, [userId ?? ""]);
    const r = await c.query(sql, args);
    await c.query("COMMIT");
    return r.rows as T[];
  } catch (e) {
    await c.query("ROLLBACK").catch(() => undefined);
    throw e;
  } finally {
    await c.end();
  }
}

describe("log_event (migration 4812)", () => {
  it("writes an audit row for the audit stream and a prefixed gate row for the gate stream, both in the audit chain", async () => {
    const p = await actor(app, db, { level: "entry", grants: G("sites", "view"), regions: [7], modules: null });
    const [a] = (await asApp<{ id: string }>(p.user.id, `SELECT log_event('audit','u24_probe','setting','x',NULL,'{"a":1}','probe') AS id`)) as [{ id: string }];
    const [g] = (await asApp<{ id: string }>(p.user.id, `SELECT log_event('gate','opened','site_gate','s1',NULL,NULL,'probe') AS id`)) as [{ id: string }];
    const rows = (await db.query(`SELECT id, action, entity_type, actor_id FROM audit_log WHERE id = ANY($1::bigint[]) ORDER BY id`, [[a.id, g.id]])).rows;
    expect(rows.map((r) => r.action)).toEqual(["u24_probe", "gate.opened"]);
    expect(rows[1].entity_type).toBe("site_gate");
    expect(rows.every((r) => r.actor_id === p.user.id)).toBe(true);
    expect((await db.query(`SELECT count(*)::int AS n FROM audit_log_chain WHERE audit_id = ANY($1::bigint[])`, [[a.id, g.id]])).rows[0].n).toBe(2);
  });

  it("refuses the security and system streams, an unknown stream, a bad gate kind and a call without an actor", async () => {
    const p = await actor(app, db, { level: "entry", grants: G("sites", "view"), regions: [7], modules: null });
    for (const s of ["security", "system", "other"]) {
      await expect(asApp(p.user.id, `SELECT log_event('${s}','x','setting','x',NULL,NULL,'r')`)).rejects.toMatchObject({ code: "42501" });
    }
    await expect(asApp(p.user.id, `SELECT log_event('gate','x','setting','x',NULL,NULL,'r')`)).rejects.toMatchObject({ code: "23514" });
    await expect(asApp(null, `SELECT log_event('audit','x','setting','x',NULL,NULL,'r')`)).rejects.toMatchObject({ code: "42501" });
  });

  it("lists the streams and keeps the log rows immutable", async () => {
    const p = await actor(app, db, { level: "entry", grants: G("sites", "view"), regions: [7], modules: null });
    const s = await asApp<{ stream: string; open_to_log_event: boolean }>(p.user.id, `SELECT * FROM log_streams()`);
    expect(s.filter((x) => x.open_to_log_event).map((x) => x.stream).sort()).toEqual(["audit", "gate"]);
    await expect(db.query(`UPDATE audit_log SET reason = 'x' WHERE id = (SELECT max(id) FROM audit_log)`)).rejects.toBeTruthy();
  });
});

describe("log_gate_stream (migration 4818)", () => {
  it("holds exactly the rows of the two gate tables, in the audit row shape", async () => {
    const n = async (sql: string) => Number((await db.query(sql)).rows[0].n);
    expect(await n(`SELECT count(*) AS n FROM log_gate_stream`)).toBe((await n(`SELECT count(*) AS n FROM site_gate_events`)) + (await n(`SELECT count(*) AS n FROM wh_gate_log`)));
    expect(await n(`SELECT count(*) AS n FROM log_gate_stream WHERE stream <> 'gate' OR action NOT LIKE 'gate.%' OR entity_type NOT IN ('site_gate', 'wh_gate')`)).toBe(0);
  });
});
