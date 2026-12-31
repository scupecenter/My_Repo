import type { NestExpressApplication } from "@nestjs/platform-express";
import { Client as PgClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startApp, superDb } from "./helpers";
import { plainAdmin } from "./wf-helpers";

/**
 * DOM-04: activation packs, gate presets, vendor SLA and the content
 * library sit behind seed-only RLS. The API runs as sham_app, so these
 * lists/saves only work through the SECURITY DEFINER doors; a direct
 * table read returned [] and a direct write was refused.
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

describe("DOM-04 seed-only doors", () => {
  it("lists seeded activation packs and gate presets as the app role", async () => {
    const admin = await plainAdmin(app, db);
    const packs = await admin.api.call("get", "/settings/activation-packs");
    expect(packs.status).toBe(200);
    expect(packs.body.items.length).toBeGreaterThanOrEqual(8);
    expect(packs.body.items[0]).toHaveProperty("name_ar");
    expect(Array.isArray(packs.body.runs)).toBe(true);

    const presets = await admin.api.call("get", "/pmo/stage-gates/presets");
    expect(presets.status).toBe(200);
    expect(presets.body.items.map((p: { code: string }) => p.code)).toEqual(
      expect.arrayContaining(["pmi5", "prince2", "telecom_rollout"]));

    const sla = await admin.api.call("get", "/vendor-sla/rules");
    expect(sla.status).toBe(200);
    expect(Array.isArray(sla.body.rules)).toBe(true);
    expect(Array.isArray(sla.body.scorecards)).toBe(true);
  });

  it("saves library text through the door and it survives reload", async () => {
    const admin = await plainAdmin(app, db);
    const suffix = Math.random().toString(36).slice(2, 8);
    const saved = await admin.api.call("post", "/pmo-register-templates/content", {
      kind: "prompt",
      title_en: `DOM-04 ${suffix}`, title_ar: `مكتبة ${suffix}`,
      body_en: "Body", body_ar: "النص",
      variables: [], is_archived: false, reason: "DOM-04 content save test",
    });
    expect(saved.status).toBe(200);
    expect(saved.body.id).toBeTruthy();

    const list = await admin.api.call("get", "/pmo-register-templates/content?kind=prompt");
    expect(list.status).toBe(200);
    expect(list.body.items.some((i: { id: string }) => i.id === saved.body.id)).toBe(true);

    const updated = await admin.api.call("post", "/pmo-register-templates/content", {
      id: saved.body.id, kind: "prompt",
      title_en: `DOM-04 ${suffix} v2`, title_ar: `مكتبة ${suffix}`,
      body_en: "Body v2", body_ar: "النص",
      variables: [], is_archived: false, reason: "DOM-04 content update test",
    });
    expect(updated.status).toBe(200);
    expect(updated.body.row_version).toBe(saved.body.row_version + 1);
  });
});
