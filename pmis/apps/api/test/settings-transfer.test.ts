import type { NestExpressApplication } from "@nestjs/platform-express";
import { randomBytes } from "node:crypto";
import type { Client as PgClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startApp, superDb } from "./helpers";
import { Actor, actor, plainAdmin } from "./wf-helpers";

/**
 * Migration 2783 (settings item 24): the settings bundle between environments. The five database doors own the rules: who (a System Admin
 * acting without delegation), the bundle shape, the excluded sign-in / MFA / Security-tab keys, preview first, then reason and confirm, and one audit row per written key.
 */
const U = randomBytes(3).toString("hex");
const KEY_A = `transfer_test_${U}_a`;
const KEY_B = `transfer_test_${U}_b`;
const EXCLUDED = [`login.transfer_test_${U}`, `session.transfer_test_${U}`, `security.transfer_test_${U}`];
const bundle = (settings: unknown[], over: Record<string, unknown> = {}) => ({ kind: "pmis-settings-bundle", version: 1, settings, ...over });
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
let other: Actor;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
  other = await actor(app, db, { level: "admin" });
});
afterAll(async () => {
  await db?.query(`DELETE FROM settings WHERE key = ANY($1::text[])`, [[KEY_A, KEY_B, ...EXCLUDED]]);
  await app?.close();
  await db?.end();
});

const has = async (k: string): Promise<boolean> => (await db.query(`SELECT 1 FROM settings WHERE key = $1`, [k])).rowCount === 1;

describe("settings transfer (2783)", () => {
  it("export: kind, version, sorted keys, and never a sign-in, MFA or Security key", async () => {
    const r = await admin.api.call("get", "/settings/transfer/export");
    expect(r.status).toBe(200);
    const b = r.body as { kind: string; version: number; settings: { key: string; value: unknown }[] };
    expect(b.kind).toBe("pmis-settings-bundle");
    expect(b.version).toBe(1);
    expect(b.settings.length).toBeGreaterThan(0);
    const keys = b.settings.map((s) => s.key);
    expect(keys).toEqual([...keys].sort());
    expect(keys.filter((k) => k === "require_mfa" || /^(security|login|session)\./.test(k))).toEqual([]);
  });

  it("only a System Admin without delegation may export, preview or import", async () => {
    expect((await other.api.call("get", "/settings/transfer/export")).status).toBe(403);
    expect((await other.api.call("post", "/settings/transfer/preview", { bundle: bundle([]) })).status).toBe(403);
    expect((await other.api.call("post", "/settings/transfer/import", { bundle: bundle([{ key: KEY_A, value: { n: 1 } }]), reason: "Not allowed", confirm: true })).status).toBe(403);
    expect(await has(KEY_A)).toBe(false);
  });

  it("preview: added, unchanged, changed and excluded per key, with counts, and nothing is written", async () => {
    const exp = (await admin.api.call("get", "/settings/transfer/export")).body as { settings: { key: string; value: unknown }[] };
    const same = exp.settings[0]!;
    const changed = exp.settings[1]!;
    const r = await admin.api.call("post", "/settings/transfer/preview", {
      bundle: bundle([{ key: KEY_A, value: { n: 1 } }, { key: same.key, value: same.value }, { key: changed.key, value: { differs: U } }, { key: EXCLUDED[0], value: 1 }, { key: "require_mfa", value: false }]),
    });
    expect(r.status).toBe(200);
    const body = r.body as { items: { key: string; status: string; before?: unknown; after?: unknown }[]; counts: Record<string, number> };
    const st = (k: string) => body.items.find((i) => i.key === k)!;
    expect(st(KEY_A)).toMatchObject({ status: "added", before: null, after: { n: 1 } });
    expect(st(same.key).status).toBe("unchanged");
    expect(st(changed.key)).toMatchObject({ status: "changed", after: { differs: U } });
    expect(st(EXCLUDED[0]!)).toEqual({ key: EXCLUDED[0], status: "excluded" });
    expect(st("require_mfa")).toEqual({ key: "require_mfa", status: "excluded" });
    expect(body.counts).toEqual({ added: 1, unchanged: 1, changed: 1, excluded: 2 });
    expect(await has(KEY_A)).toBe(false);
  });

  it("a bad bundle is refused with 422 and writes nothing", async () => {
    const bad = (b: unknown) => admin.api.call("post", "/settings/transfer/import", { bundle: b, reason: "Bad bundle", confirm: true });
    expect((await bad(bundle([{ key: KEY_B, value: 1 }], { kind: "other" }))).status).toBe(422);
    expect((await bad(bundle([{ key: KEY_B, value: 1 }], { version: 2 }))).status).toBe(422);
    expect((await bad(bundle([{ key: KEY_B, value: 1 }, { key: KEY_B, value: 2 }]))).status).toBe(422);
    expect((await bad(bundle([{ key: KEY_B, value: 1 }, { key: "Bad Key", value: 2 }]))).status).toBe(422);
    expect((await bad(bundle([{ key: KEY_B, value: 1 }, { key: `${KEY_A}x` }]))).status).toBe(422);
    expect((await bad(bundle(Array.from({ length: 501 }, (_, i) => ({ key: `transfer_test_${U}_n${i}`, value: i }))))).status).toBe(422);
    expect(await has(KEY_B)).toBe(false);
  });

  it("import needs a reason and an explicit confirm", async () => {
    const b = bundle([{ key: KEY_A, value: { n: 1 } }]);
    expect((await admin.api.call("post", "/settings/transfer/import", { bundle: b, reason: "No", confirm: true })).status).toBe(422);
    const nc = await admin.api.call("post", "/settings/transfer/import", { bundle: b, reason: "Without confirm", confirm: false });
    expect(nc.status).toBeGreaterThanOrEqual(400);
    expect(await has(KEY_A)).toBe(false);
  });

  it("import writes added and changed keys, one audit row each, skips the excluded keys, and a second run changes nothing", async () => {
    const first = await admin.api.call("post", "/settings/transfer/import", {
      bundle: bundle([{ key: KEY_A, value: { n: 1 } }, { key: KEY_B, value: "x" }, { key: EXCLUDED[0], value: 1 }, { key: EXCLUDED[1], value: 1 }, { key: EXCLUDED[2], value: 1 }]),
      reason: "Move the tuned settings", confirm: true,
    });
    expect(first.status).toBe(200);
    expect((first.body as { applied: number }).applied).toBe(2);
    expect((await db.query(`SELECT value FROM settings WHERE key = $1`, [KEY_A])).rows[0].value).toEqual({ n: 1 });
    for (const k of EXCLUDED) expect(await has(k)).toBe(false);
    const a1 = await db.query(`SELECT entity_id, before, after, reason FROM audit_log WHERE action = 'settings_transfer_import' AND entity_id = ANY($1::text[]) ORDER BY entity_id`, [[KEY_A, KEY_B]]);
    expect(a1.rows.map((r) => r.entity_id)).toEqual([KEY_A, KEY_B]);
    expect(a1.rows[0]).toMatchObject({ before: null, after: { n: 1 }, reason: "Move the tuned settings" });

    const second = await admin.api.call("post", "/settings/transfer/import", { bundle: bundle([{ key: KEY_A, value: { n: 1 } }, { key: KEY_B, value: "y" }]), reason: "Change one key", confirm: true });
    expect((second.body as { applied: number; counts: Record<string, number> })).toMatchObject({ applied: 1, counts: { unchanged: 1, changed: 1 } });
    const a2 = await db.query(`SELECT before, after FROM audit_log WHERE action = 'settings_transfer_import' AND entity_id = $1 ORDER BY id DESC LIMIT 1`, [KEY_B]);
    expect(a2.rows[0]).toMatchObject({ before: "x", after: "y" });
  });
});
