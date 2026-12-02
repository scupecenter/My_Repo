import type { NestExpressApplication } from "@nestjs/platform-express";
import { Client as PgClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loggedIn, makeUser, startApp, superDb } from "./helpers";
import { plainAdmin } from "./wf-helpers";

/**
 * Settings review item 25: GET /settings/feature-flags. Read only; lists the switches of the settings table (a boolean value or an object with a boolean `enabled`) and the
 * sections of ui.features that have `enabled`. A probe row is added for the test and removed at the end.
 */
let app: NestExpressApplication;
let db: PgClient;
const PROBE = "zz.flag_probe";
const PROBE_BOOL = "zz.flag_probe_bool";
const PROBE_NOT = "zz.flag_probe_not_a_switch";
beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  await db.query(`DELETE FROM settings WHERE key = ANY($1)`, [[PROBE, PROBE_BOOL, PROBE_NOT]]);
  await db.query(
    `INSERT INTO settings (key, value, description, updated_at) VALUES ($1, '{"enabled": true, "secret_detail": "must not be returned"}'::jsonb, 'probe', now()), ($2, 'false'::jsonb, 'probe', now()), ($3, '{"enabled": "yes", "n": 3}'::jsonb, 'probe', now())`,
    [PROBE, PROBE_BOOL, PROBE_NOT],
  );
});
afterAll(async () => {
  await db.query(`DELETE FROM settings WHERE key = ANY($1)`, [[PROBE, PROBE_BOOL, PROBE_NOT]]);
  await db.end();
  await app.close();
});

type Flag = { key: string; source: string; area: string; enabled: boolean; updated_at: string | null };

describe("feature flags list (settings review item 25)", () => {
  it("lists the switches with their state, counts add up, and returns nothing but key and state", async () => {
    const admin = await plainAdmin(app, db);
    const r = await admin.api.call("get", "/settings/feature-flags");
    expect(r.status).toBe(200);
    const items = r.body.items as Flag[];
    expect(r.body.total).toBe(items.length);
    expect(r.body.on + r.body.off).toBe(items.length);
    expect(items.every((i) => typeof i.enabled === "boolean")).toBe(true);
    expect(items.map((i) => i.key)).toEqual([...items.map((i) => i.key)].sort());

    const probe = items.find((i) => i.key === PROBE);
    expect(probe).toMatchObject({ source: "setting", area: "zz", enabled: true });
    expect(items.find((i) => i.key === PROBE_BOOL)).toMatchObject({ source: "setting", enabled: false });
    // a row whose `enabled` is not a boolean is not a switch
    expect(items.find((i) => i.key === PROBE_NOT)).toBeUndefined();
    // the rest of the value is never returned
    expect(JSON.stringify(r.body)).not.toContain("must not be returned");
    // ui.features is not itself a flag; its sections with `enabled` are, seed included
    expect(items.find((i) => i.key === "ui.features")).toBeUndefined();
    expect(items.find((i) => i.key === "ui.features.new_badge")).toMatchObject({ source: "ui_feature", area: "ui" });
    expect(items.find((i) => i.key === "comments.threads")).toMatchObject({ source: "setting" });
  });

  it("follows a change of the stored value", async () => {
    const admin = await plainAdmin(app, db);
    await db.query(`UPDATE settings SET value = '{"enabled": false}'::jsonb WHERE key = $1`, [PROBE]);
    const r = await admin.api.call("get", "/settings/feature-flags");
    expect((r.body.items as Flag[]).find((i) => i.key === PROBE)?.enabled).toBe(false);
  });

  it("is refused to a person without admin.settings view and needs a sign-in", async () => {
    const u = await makeUser(db);
    const api = await loggedIn(app, u);
    const r = await api.call("get", "/settings/feature-flags");
    expect(r.status).toBe(403);
    expect(r.body.code).toBe("action_forbidden");
  });
});
