import type { NestExpressApplication } from "@nestjs/platform-express";
import { Client as PgClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startApp, superDb } from "./helpers";
import { makeSite, plainAdmin } from "./wf-helpers";

/**
 * DOM-01: GET /pmo/pickers returns the actual records the PMO pickers list
 * (portfolios, projects, sites, users, ...), inside the caller's rights,
 * with search and a limit of 50. /pmo-features/refs stays dependencies only.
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

describe("DOM-01 pmo pickers", () => {
  it("lists a created portfolio, project, site and the admin user; search and kinds filter", async () => {
    const admin = await plainAdmin(app, db);
    const suffix = Math.random().toString(36).slice(2, 8).toUpperCase();
    const pf = await admin.api.call("post", "/pmo/portfolios", {
      reason: "DOM-01 picker test", code: `PF-${suffix}`,
      name_en: `Picker portfolio ${suffix}`, name_ar: `محفظة ${suffix}`,
    });
    expect(pf.status).toBe(201);
    const pr = await admin.api.call("post", "/pmo/projects", {
      reason: "DOM-01 picker test", code: `PRJ-${suffix}`,
      name_en: `Picker project ${suffix}`, name_ar: `مشروع ${suffix}`,
      portfolio_id: pf.body.id,
    });
    expect(pr.status).toBe(201);
    const site = await makeSite(db, 5, { prefix: "DOM01" });

    const all = await admin.api.call(
      "get", "/pmo/pickers?kinds=portfolios,projects,sites,users,programmes,goals,benefits,boards,documents,risks");
    expect(all.status).toBe(200);
    for (const kind of ["portfolios", "projects", "sites", "users", "programmes", "goals", "benefits", "boards", "documents", "risks"]) {
      expect(Array.isArray(all.body[kind]), kind).toBe(true);
    }
    expect(all.body.portfolios.some((r: { id: string }) => r.id === pf.body.id)).toBe(true);
    expect(all.body.projects.some((r: { id: string; name_ar: string }) =>
      r.id === pr.body.id && r.name_ar === `مشروع ${suffix}`)).toBe(true);
    expect(all.body.sites.some((r: { id: string }) => r.id === site.id)).toBe(true);
    expect(all.body.users.length).toBeGreaterThan(0);

    const searched = await admin.api.call("get", `/pmo/pickers?kinds=projects&q=${suffix}`);
    expect(searched.status).toBe(200);
    expect(searched.body.projects.map((r: { id: string }) => r.id)).toContain(pr.body.id);
    expect(searched.body.portfolios).toBeUndefined();

    const none = await admin.api.call("get", "/pmo/pickers?kinds=projects&q=no-such-record-xyz");
    expect(none.body.projects).toEqual([]);

    expect((await admin.api.call("get", "/pmo/pickers?kinds=bogus")).status).toBe(422);
    expect((await admin.api.call("get", "/pmo/pickers?limit=51")).status).toBe(422);

    const refs = await admin.api.call("get", "/pmo-features/refs");
    expect(refs.status).toBe(200);
    expect(Array.isArray(refs.body.dependencies)).toBe(true);
    expect(refs.body.projects).toBeUndefined();
  });
});
