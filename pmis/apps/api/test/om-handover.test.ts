import type { NestExpressApplication } from "@nestjs/platform-express";
import { Client as PgClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { q } from "./calc-helpers";
import { beginAs, startApp, superDb } from "./helpers";
import { plainAdmin } from "./wf-helpers";

/**
 * G-11 (migration 3330): the derived O&M handover state of Readiness & Handover. Off by default; System Admin switch with reason and If-Match, audited.
 * The state is worked out by the database from the record's own fields (reg_handover_calc) and can never be typed. Uses its own database
 * (TEST_DB_NAME=om_handover_test, set by the run command).
 */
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

const calc = async (d: Record<string, unknown>) =>
  (await q<{ r: unknown }>(db, `SELECT reg_handover_calc($1::jsonb) AS r`, [JSON.stringify(d)]))[0]!.r as { handover_state: string; handover_date?: string };

describe("O&M handover state (migration 3330)", () => {
  it("derives the state with the stated precedence", async () => {
    expect((await calc({})).handover_state).toBe("Not started");
    expect((await calc({ commissioning_power_safe_date: "2026-11-01" })).handover_state).toBe("In preparation");
    expect((await calc({ commissioning_power_safe_date: "2026-11-01", uplink_ready_date: "2026-11-02" })).handover_state).toBe("Ready");
    const ho = await calc({ hoto_package_actual_date: "2026-11-10", access_keys_handover_date: "2026-11-12" });
    expect(ho.handover_state).toBe("Handed over");
    expect(ho.handover_date).toBe("2026-11-12");
    expect((await calc({ hoto_package_actual_date: "2026-11-10" })).handover_date).toBeUndefined();
    expect((await calc({ hoto_package_actual_date: "2026-11-10", access_keys_handover_date: "2026-11-12", om_acceptance_date: "2026-11-20" })).handover_state).toBe("Accepted");
    expect((await calc({ na_reason: "no O&M", na_approved_by: "00000000-0000-0000-0000-000000000001" })).handover_state).toBe("N/A");
  });

  it("the state reader refuses a call with no actor", async () => {
    await db.query("BEGIN");
    try {
      await beginAs(db, null);
      await expect(db.query(`SELECT om_handover_json()`)).rejects.toMatchObject({ code: "42501" });
    } finally {
      await db.query("ROLLBACK");
    }
  });

  it("is off by default, switches for a System Admin with reason and If-Match, audits, and flips the fields and the Master column", async () => {
    const admin = await plainAdmin(app, db);
    const cur = await admin.api.call("get", "/settings/om-handover");
    expect(cur.status).toBe(200);
    expect(cur.body.enabled).toBe(false);
    const etag = cur.headers.etag as string;
    const active = async () => (await q<{ n: number }>(db, `SELECT count(*)::int AS n FROM register_fields WHERE register_key = 'readiness_handover' AND code IN ('handover_state','handover_date') AND is_active`))[0]!.n;
    expect(await active()).toBe(0);
    expect((await admin.api.call("put", "/settings/om-handover", { enabled: true, reason: "turn on" })).status).toBe(428);
    expect((await admin.api.call("put", "/settings/om-handover", { enabled: true, reason: "x" }, { "If-Match": etag })).status).toBe(422);
    const on = await admin.api.call("put", "/settings/om-handover", { enabled: true, reason: "turn on the handover state" }, { "If-Match": etag });
    expect(on.status).toBe(200);
    expect(await active()).toBe(2);
    expect((await q<{ is_active: boolean }>(db, `SELECT is_active FROM master_columns WHERE source_note = 'G-11 handover state'`))[0]!.is_active).toBe(true);
    expect((await q(db, `SELECT 1 FROM audit_log WHERE action = 'om_handover_state_update' AND entity_id = 'handover.state'`)).length).toBe(1);
    expect((await admin.api.call("put", "/settings/om-handover", { enabled: true, reason: "again" }, { "If-Match": on.headers.etag as string })).status).toBe(409);
    const off = await admin.api.call("put", "/settings/om-handover", { enabled: false, reason: "turn it off" }, { "If-Match": on.headers.etag as string });
    expect(off.status).toBe(200);
    expect(await active()).toBe(0);
    expect((await q<{ n: number }>(db, `SELECT count(*)::int AS n FROM register_records WHERE register_key = 'readiness_handover' AND data ? 'handover_state'`))[0]!.n).toBe(0);
  });
});
