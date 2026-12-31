import type { NestExpressApplication } from "@nestjs/platform-express";
import { Client as PgClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startApp, superDb } from "./helpers";
import { plainAdmin } from "./wf-helpers";

/**
 * DOM-09: the orchestration form saved switches the engine never reads,
 * the assignment cards saved unregistered keys (422) and the board card
 * sent {enabled} objects to scalar keys. Each checkbox now changes the
 * matching readiness item and saving never returns 422.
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

describe("DOM-09 orchestration settings keys", () => {
  it("assignment keys are registered and save through the settings door", async () => {
    const admin = await plainAdmin(app, db);
    for (const [key, value] of [
      ["pmo.assignment.settings", { enabled: true, sla_hours: 12, escalation_hours: 24, inbox_limit: 25, work_types: [] }],
      ["pmo.assignment.hub.settings", { enabled: true, inbox_limit: 25, escalation_hours: 24 }],
    ] as const) {
      const res = await admin.api.call("put", "/settings/engine/value", {
        key, scope: "global", value, reason: "DOM-09 assignment save proof",
      });
      expect(res.status).not.toBe(422);
      expect([200, 201]).toContain(res.status);
      const row = (await db.query("SELECT value FROM public.settings WHERE key = $1", [key])).rows[0];
      expect(row.value.enabled).toBe(true);
    }
  });

  it("board scalar keys save as scalars, not {enabled} objects", async () => {
    const admin = await plainAdmin(app, db);
    const res = await admin.api.call("put", "/settings/engine/value", {
      key: "governance.project_board_enabled", scope: "global", value: true,
      reason: "DOM-09 board scalar proof",
    });
    expect([200, 201]).toContain(res.status);
    const row = (await db.query(
      "SELECT value FROM public.settings WHERE key = 'governance.project_board_enabled'")).rows[0];
    expect(row.value).toBe(true);
    const policy = await admin.api.call("put", "/settings/engine/value", {
      key: "governance.project_board_default_escalation_policy", scope: "global",
      value: "pmo_then_parent", reason: "DOM-09 board policy proof",
    });
    expect([200, 201]).toContain(policy.status);
  });

  it("each require_* switch changes the matching readiness item; stray keys are rejected", async () => {
    const suffix = Math.random().toString(36).slice(2, 8).toUpperCase();
    const project = (await db.query(
      `INSERT INTO public.projects (code, name_en, name_ar, status)
       VALUES ($1, 'DOM-09 project', 'مشروع', 'draft') RETURNING id`,
      [`DOM09-${suffix}`])).rows[0];
    const before = (await db.query(
      "SELECT value FROM public.settings WHERE key = 'pmo.project_orchestration'")).rows[0].value;
    try {
      const base = { ...before, enabled: true, require_plc_package: true,
        require_initiation_plans: false, require_wbs: false, require_wbs_dictionary: false,
        require_stage_gates: false, require_steering: false };
      await db.query("UPDATE public.settings SET value = $1::jsonb WHERE key = 'pmo.project_orchestration'",
        [JSON.stringify(base)]);
      let ready = (await db.query("SELECT project_orchestration_readiness($1) AS j", [project.id])).rows[0].j;
      expect(ready.missing).toContain("plc_package");
      await db.query("UPDATE public.settings SET value = $1::jsonb WHERE key = 'pmo.project_orchestration'",
        [JSON.stringify({ ...base, require_plc_package: false })]);
      ready = (await db.query("SELECT project_orchestration_readiness($1) AS j", [project.id])).rows[0].j;
      expect(ready.missing).not.toContain("plc_package");
      expect(ready.ready).toBe(true);
      // Legacy form keys and unknown nested keys are refused by the guard.
      await expect(db.query(
        "UPDATE public.settings SET value = value || '{\"require_package\": true}'::jsonb WHERE key = 'pmo.project_orchestration'"))
        .rejects.toThrow(/unknown settings key/);
      await expect(db.query(
        `UPDATE public.settings SET value = jsonb_set(value, '{payment_milestone,pct}', '10'::jsonb)
          WHERE key = 'pmo.project_orchestration'`))
        .rejects.toThrow(/unknown settings key/);
    } finally {
      await db.query("UPDATE public.settings SET value = $1::jsonb WHERE key = 'pmo.project_orchestration'",
        [JSON.stringify(before)]);
      await db.query("DELETE FROM public.projects WHERE id = $1", [project.id]);
    }
  });
});
