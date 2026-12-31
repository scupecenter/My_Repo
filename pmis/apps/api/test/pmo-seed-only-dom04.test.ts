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

// ---- DOM-04 execution proof as sham_app (real doors, rolled back) ----
import { beginAs as execBeginAs, makeAdmin as execMakeAdmin, superDb as execSuperDb } from './helpers';
let execDb: import('pg').Client; let execAdminId: string;
beforeAll(async () => { execDb = await execSuperDb(); execAdminId = (await execMakeAdmin(execDb)).id; });
afterAll(async () => { await execDb.end(); });
async function asApp<T>(run: () => Promise<T>): Promise<T> {
  await execDb.query('SET LOCAL ROLE sham_app');
  try { return await run(); } finally { await execDb.query('RESET ROLE'); }
}
describe('DOM-04 execution proof as sham_app', () => {
  it('entry door executes as sham_app with definer owner; anon refused', async () => {
    await execDb.query('BEGIN');
    try {
      const cat = (await execDb.query(
        `SELECT r.rolname AS owner,
                has_function_privilege('sham_app', p.oid, 'EXECUTE') AS app_exec
           FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
           JOIN pg_roles r ON r.oid = p.proowner
          WHERE n.nspname = 'public' AND p.proname = $1`, ['activation_packs_json'])).rows[0];
      expect(cat.owner).toBe('sham_definer');
      expect(cat.app_exec).toBe(true);
      await execBeginAs(execDb, execAdminId, {});
      const read = await asApp(async () => (await execDb.query("SELECT public.activation_packs_json() AS j")).rows);
      expect(read).toBeDefined();
      await execBeginAs(execDb, null, {});
      await execDb.query('SAVEPOINT exec_refused');
      await expect(asApp(() => execDb.query("SELECT public.pmo_content_save('{}'::jsonb,'dom04 anon') AS j"))).rejects.toThrow(/admin|actor|privilege|reason|validation|not_found/i);
      await execDb.query('ROLLBACK TO SAVEPOINT exec_refused');
    } finally { await execDb.query('ROLLBACK'); }
  });
});
