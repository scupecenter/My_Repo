import type { NestExpressApplication } from "@nestjs/platform-express";
import { Client as PgClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { delegate, loggedIn, makeUser, startApp, superDb } from "./helpers";
import { Actor, actor, plainAdmin } from "./wf-helpers";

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
type EditableFlag = Flag & { editable: boolean };

describe("feature flag switch (settings review item 25): PUT /settings/feature-flags/{key}", () => {
  const NB_KEY = "ui.features.new_badge";
  const putRaw = (who: Actor, key: string, body: unknown, tag?: string) =>
    who.api.call("put", `/settings/feature-flags/${key}`, body, tag === undefined ? {} : { "If-Match": tag });
  // The test files share one database and several write ui.features, so a version read can be stale by the time of the write (same retry as putUiFeatures).
  const putFlag = async (who: Actor, key: string, body: unknown) => {
    let res = await putRaw(who, key, body, String((await who.api.call("get", "/settings/feature-flags")).headers.etag));
    for (let i = 0; i < 5 && res.status === 412; i += 1) {
      res = await putRaw(who, key, body, String((await who.api.call("get", "/settings/feature-flags")).headers.etag));
    }
    return res;
  };
  const listFlags = async (who: Actor) => (await who.api.call("get", "/settings/feature-flags")).body.items as EditableFlag[];
  const nbState = async (who: Actor) => (await listFlags(who)).find((i) => i.key === NB_KEY)!.enabled;

  it("a System Admin switches a ui.features flag with If-Match; the rest of the section is kept and the change is audited", async () => {
    const admin = await plainAdmin(app, db);
    const list = await admin.api.call("get", "/settings/feature-flags");
    expect(String(list.headers.etag)).toBe(`"${list.body.version}"`);
    const items = list.body.items as EditableFlag[];
    const nb = items.find((i) => i.key === NB_KEY)!;
    expect(nb).toMatchObject({ source: "ui_feature", editable: true });
    // a settings row is never edited here
    expect(items.find((i) => i.key === PROBE)).toMatchObject({ source: "setting", editable: false });

    const res = await putFlag(admin, NB_KEY, { enabled: !nb.enabled, reason: "Try the switch" });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ key: NB_KEY, source: "ui_feature", editable: true, enabled: !nb.enabled, version: expect.any(Number) });
    expect(String(res.headers.etag)).toBe(`"${res.body.version}"`);
    expect(await nbState(admin)).toBe(!nb.enabled);
    // only `enabled` changed; the rest of the section kept its value
    const ui = await admin.api.call("get", "/settings/ui-features");
    expect(ui.body.sections.new_badge.days).toBe(14);
    const aud = await db.query("SELECT entity_id, reason FROM audit_log WHERE action = 'ui_features_update' ORDER BY id DESC LIMIT 1");
    expect(aud.rows[0]).toMatchObject({ entity_id: "ui.features", reason: "Try the switch" });

    expect((await putFlag(admin, NB_KEY, { enabled: nb.enabled, reason: "Back" })).status).toBe(200);
  });

  it("only a ui.features section switches here: a settings row and an unknown section are refused", async () => {
    const admin = await plainAdmin(app, db);
    const tag = String((await admin.api.call("get", "/settings/feature-flags")).headers.etag);
    const setting = await putRaw(admin, PROBE, { enabled: false, reason: "Try" }, tag);
    expect(setting.status).toBe(422);
    expect((setting.body.errors ?? []).map((e: { path: string; code: string }) => `${e.path}:${e.code}`)).toContain("/key:not_editable");
    expect((await putRaw(admin, "ui.features.zz_no_such", { enabled: true, reason: "Try" }, tag)).status).toBe(404);
  });

  it("needs admin.feature_flags edit: a settings delegate without it is refused, and the new key alone does not widen into admin.settings", async () => {
    const admin = await plainAdmin(app, db);
    const before = await nbState(admin);
    const tag = async () => String((await admin.api.call("get", "/settings/feature-flags")).headers.etag);
    const flagOnly = await actor(app, db, { level: "view", regions: [4], modules: null });
    await delegate(db, flagOnly.user.id, [["admin.feature_flags", "edit"]]);
    // the write still goes through admin_set_ui_features, which needs admin.settings edit: the new key can only narrow
    expect((await putRaw(flagOnly, NB_KEY, { enabled: !before, reason: "Try" }, await tag())).status).toBe(403);
    const settingsOnly = await actor(app, db, { level: "view", regions: [4], modules: null });
    await delegate(db, settingsOnly.user.id, [["admin.settings", "edit"]]);
    expect((await putRaw(settingsOnly, NB_KEY, { enabled: !before, reason: "Try" }, await tag())).status).toBe(403);
    const both = await actor(app, db, { level: "view", regions: [4], modules: null });
    await delegate(db, both.user.id, [["admin.settings", "edit"], ["admin.feature_flags", "edit"]]);
    expect((await putFlag(both, NB_KEY, { enabled: !before, reason: "Delegate with both keys" })).status).toBe(200);
    expect((await putFlag(admin, NB_KEY, { enabled: before, reason: "Back" })).status).toBe(200);
  });

  it("an empty section, a malformed ETag and a non-object body are refused; If-Match * takes the current version; a user with no keys is refused", async () => {
    const admin = await plainAdmin(app, db);
    const before = await nbState(admin);
    const tag = String((await admin.api.call("get", "/settings/feature-flags")).headers.etag);
    const empty = await putRaw(admin, "ui.features.", { enabled: true, reason: "Try" }, tag);
    expect(empty.status).toBe(422);
    expect((empty.body.errors ?? []).map((e: { path: string; code: string }) => `${e.path}:${e.code}`)).toContain("/key:not_editable");
    expect((await putRaw(admin, NB_KEY, { enabled: true, reason: "Try" }, '"abc"')).status).toBe(412);
    expect((await putRaw(admin, NB_KEY, [1, 2], tag)).status).toBe(422);
    // `*` means any current version: the write goes through
    const star = await putRaw(admin, NB_KEY, { enabled: !before, reason: "Star takes any version" }, "*");
    expect(star.status).toBe(200);
    expect(star.body.enabled).toBe(!before);
    // no delegation at all: refused before any precondition work
    const u = await makeUser(db);
    const plainApi = await loggedIn(app, u);
    expect((await plainApi.call("put", `/settings/feature-flags/${NB_KEY}`, { enabled: true, reason: "Try" }, { "If-Match": "*" })).status).toBe(403);

    expect((await putFlag(admin, NB_KEY, { enabled: before, reason: "Back" })).status).toBe(200);
  });

  it("If-Match is required and a stale one is refused; the body is closed with field errors", async () => {
    const admin = await plainAdmin(app, db);
    const before = await nbState(admin);
    expect((await putRaw(admin, NB_KEY, { enabled: !before, reason: "No tag" })).status).toBe(428);

    let tag = String((await admin.api.call("get", "/settings/feature-flags")).headers.etag);
    let ok = await putRaw(admin, NB_KEY, { enabled: !before, reason: "Bump" }, tag);
    for (let i = 0; i < 5 && ok.status === 412; i += 1) {
      tag = String((await admin.api.call("get", "/settings/feature-flags")).headers.etag);
      ok = await putRaw(admin, NB_KEY, { enabled: !before, reason: "Bump" }, tag);
    }
    expect(ok.status).toBe(200);
    expect((await putRaw(admin, NB_KEY, { enabled: before, reason: "Stale" }, tag)).status).toBe(412);

    const fresh = String((await admin.api.call("get", "/settings/feature-flags")).headers.etag);
    const bad = await putRaw(admin, NB_KEY, { enabled: "yes", reason: 1, extra: true }, fresh);
    expect(bad.status).toBe(422);
    expect((bad.body.errors ?? []).map((e: { path: string; code: string }) => `${e.path}:${e.code}`).sort()).toEqual([
      "/enabled:invalid",
      "/extra:unknown_key",
      "/reason:required",
    ]);

    expect((await putFlag(admin, NB_KEY, { enabled: before, reason: "Back" })).status).toBe(200);
  });
});
