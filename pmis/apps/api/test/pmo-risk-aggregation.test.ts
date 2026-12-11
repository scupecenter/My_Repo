// PMO-05 (0.15.9905): live-DB integration test for the cross-project risk
// layer (migration 9794). Region 6, so it never collides with the other
// region-scoped tests. The register setup (matrix cells, risk records) is
// copied from risk-create-issues.test.ts.
//
// Expectations (the three risks below):
//   open_total 3, exposure 29 = 25 (5x5) + 4 (2x2), bands critical 1, low 1,
//   unrated 1 (no probability/impact), unassigned 1 (no site), one Closed
//   risk excluded from the exposure by default.

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { NestExpressApplication } from "@nestjs/platform-express";
import request from "supertest";
import { Test } from "@nestjs/testing";
import { AppModule } from "../src/app.module";
import { PrismaService } from "../src/prisma/prisma.service";
import { setupTestUser, TEST_ACTOR } from "./test-helpers";
import { signJwt } from "../src/auth/jwt-test-helper";

let app: NestExpressApplication;
let prisma: PrismaService;
let token: string;
let adminToken: string;
let noRegionToken: string;
let readOnlyToken: string;

let siteA: string;
let siteB: string;
let riskHigh: string;
let riskLow: string;
let riskUnrated: string;
let riskClosed: string;

const REGION = 6;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

async function createRiskRecord(fields: Record<string, unknown>) {
  const res = await request(app.getHttpServer())
    .post("/api/registers/risks/records")
    .set("Authorization", `Bearer ${token}`)
    .send({ data: fields, region_id: REGION });
  expect(res.status).toBe(201);
  expect(UUID.test(res.body.entity_id)).toBe(true);
  return res.body.entity_id as string;
}

beforeAll(async () => {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  app = moduleRef.createNestApplication<NestExpressApplication>();
  await app.init();
  prisma = app.get(PrismaService);

  // The actor: risks view/create/edit in region 6.
  const actor = await setupTestUser(prisma, {
    email: "pmo-risk-actor@example.test",
    name: "PMO Risk Actor",
    grants: [
      { module: "risks", action: "view", regions: [REGION] },
      { module: "risks", action: "create", regions: [REGION] },
      { module: "risks", action: "edit", regions: [REGION] },
    ],
  });
  token = signJwt({ sub: actor.id, email: actor.email, name: actor.name });
  TEST_ACTOR.id = actor.id;

  // An admin for the settings door.
  const plainAdmin = await setupTestUser(prisma, {
    email: "pmo-risk-admin@example.test",
    name: "PMO Risk Admin",
    admin: true,
  });
  adminToken = signJwt({ sub: plainAdmin.id, email: plainAdmin.email, name: plainAdmin.name });

  // A caller with no risks regions at all.
  const noRegion = await setupTestUser(prisma, {
    email: "pmo-risk-noregion@example.test",
    name: "PMO Risk NoRegion",
    grants: [{ module: "dashboard", action: "view", regions: [REGION] }],
  });
  noRegionToken = signJwt({ sub: noRegion.id, email: noRegion.email, name: noRegion.name });

  // A caller with risks view only (no edit).
  const readOnly = await setupTestUser(prisma, {
    email: "pmo-risk-readonly@example.test",
    name: "PMO Risk ReadOnly",
    grants: [{ module: "risks", action: "view", regions: [REGION] }],
  });
  readOnlyToken = signJwt({ sub: readOnly.id, email: readOnly.email, name: readOnly.name });

  // Two sites in region 6.
  const a = await prisma.$queryRawUnsafe<{ id: string }[]>(
    `INSERT INTO public.sites (site_code, name, region_id) VALUES ('PMO-RISK-A', 'PMO risk site A', $1) RETURNING id`,
    REGION,
  );
  siteA = a[0].id;
  const b = await prisma.$queryRawUnsafe<{ id: string }[]>(
    `INSERT INTO public.sites (site_code, name, region_id) VALUES ('PMO-RISK-B', 'PMO risk site B', $1) RETURNING id`,
    REGION,
  );
  siteB = b[0].id;

  // The risks. Affected sites go in affected_site_list; the record's own
  // site is the fallback attribution.
  riskHigh = await createRiskRecord({
    risk_id: "PMO-RISK-HIGH",
    risk_statement: "A critical cross-project risk",
    probability: 5,
    impact: 5,
    status: "Open",
    affected_site_list: [siteA],
  });
  riskLow = await createRiskRecord({
    risk_id: "PMO-RISK-LOW",
    risk_statement: "A low cross-project risk",
    probability: 2,
    impact: 2,
    status: "Open",
    affected_site_list: [siteA, siteB],
  });
  riskUnrated = await createRiskRecord({
    risk_id: "PMO-RISK-UNRATED",
    risk_statement: "A risk with no rating yet",
    status: "Open",
  });
  riskClosed = await createRiskRecord({
    risk_id: "PMO-RISK-CLOSED",
    risk_statement: "A closed risk, excluded by default",
    probability: 4,
    impact: 4,
    status: "Open",
    affected_site_list: [siteB],
  });
  // Close it directly: the register save may not accept Closed as a status.
  await prisma.$queryRawUnsafe(
    `UPDATE public.register_records SET data = jsonb_set(data, '{status}', '"Closed"')
     WHERE entity_id = $1 AND register_key = 'risks'`,
    riskClosed,
  );
});

afterAll(async () => {
  await prisma.$queryRawUnsafe(
    `DELETE FROM public.pmo_risk_responses WHERE risk_entity_id IN ($1, $2, $3, $4)`,
    riskHigh,
    riskLow,
    riskUnrated,
    riskClosed,
  );
  await prisma.$queryRawUnsafe(`DELETE FROM public.pmo_risk_exposure_snapshots WHERE 1 = 1 AND snapshot_date = CURRENT_DATE`);
  await prisma.$queryRawUnsafe(
    `DELETE FROM public.register_records WHERE entity_id IN ($1, $2, $3, $4)`,
    riskHigh,
    riskLow,
    riskUnrated,
    riskClosed,
  );
  await prisma.$queryRawUnsafe(
    `DELETE FROM public.sites WHERE id IN ($1, $2)`,
    siteA,
    siteB,
  );
  await app.close();
});

describe("GET /pmo/risks/aggregation", () => {
  it("rolls the risks up: totals, bands, unassigned, per-site rows, top risks", async () => {
    const res = await request(app.getHttpServer())
      .get("/pmo/risks/aggregation")
      .set("Authorization", `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body.available).toBe(true);
    expect(res.body.portfolio.open_total).toBe(3);
    expect(res.body.portfolio.total_exposure).toBe(29);
    expect(res.body.portfolio.unassigned_total).toBe(1);
    expect(res.body.portfolio.by_band).toEqual({
      low: 1,
      medium: 0,
      high: 0,
      critical: 1,
      unrated: 1,
    });
    expect(res.body.pmo_type).toBe("controlling");
    const siteACode = res.body.sites.find((s: any) => s.site_code === "PMO-RISK-A");
    expect(siteACode.open_total).toBe(2);
    expect(siteACode.total_exposure).toBe(29);
    const siteBCode = res.body.sites.find((s: any) => s.site_code === "PMO-RISK-B");
    expect(siteBCode.open_total).toBe(1);
    expect(siteBCode.total_exposure).toBe(4);
    expect(res.body.top_risks[0].risk_id).toBe("PMO-RISK-HIGH");
    expect(res.body.top_risks[0].score).toBe(25);
    expect(res.body.top_risks[0].band).toBe("critical");
    expect(UUID.test(res.body.top_risks[0].record_id)).toBe(true);
  });

  it("narrows by site", async () => {
    const res = await request(app.getHttpServer())
      .get(`/pmo/risks/aggregation?site_id=${siteB}`)
      .set("Authorization", `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body.portfolio.open_total).toBe(1);
    expect(res.body.portfolio.total_exposure).toBe(4);
    expect(res.body.sites).toHaveLength(1);
  });

  it("rejects a bad uuid with 422", async () => {
    const res = await request(app.getHttpServer())
      .get("/pmo/risks/aggregation?site_id=not-a-uuid")
      .set("Authorization", `Bearer ${token}`);
    expect(res.status).toBe(422);
  });

  it("answers available: false for a caller with no risks regions", async () => {
    const res = await request(app.getHttpServer())
      .get("/pmo/risks/aggregation")
      .set("Authorization", `Bearer ${noRegionToken}`);
    expect(res.status).toBe(200);
    expect(res.body.available).toBe(false);
  });
});

describe("responses", () => {
  let responseId: string;

  it("creates a response and lists it", async () => {
    const res = await request(app.getHttpServer())
      .post(`/pmo/risks/${riskHigh}/responses`)
      .set("Authorization", `Bearer ${token}`)
      .send({
        strategy: "mitigate",
        owner: "Risk Owner",
        due_date: "2026-12-01",
        notes: "First response",
        site_id: siteA,
      });
    expect(res.status).toBe(201);
    expect(UUID.test(res.body.id)).toBe(true);
    responseId = res.body.id;

    const list = await request(app.getHttpServer())
      .get(`/pmo/risks/${riskHigh}/responses`)
      .set("Authorization", `Bearer ${token}`);
    expect(list.status).toBe(200);
    expect(list.body.items).toHaveLength(1);
    expect(list.body.items[0].strategy).toBe("mitigate");
    expect(list.body.items[0].status).toBe("planned");
    expect(list.body.items[0].overdue).toBe(true);
    expect(list.body.items[0].site_code).toBe("PMO-RISK-A");
    expect(list.body.items[0].row_version).toBe(1);
  });

  it("updates the status, sets completed_at on done, refuses a stale row_version", async () => {
    const ok = await request(app.getHttpServer())
      .patch(`/pmo/risks/responses/${responseId}`)
      .set("Authorization", `Bearer ${token}`)
      .send({ status: "done", row_version: 1 });
    expect(ok.status).toBe(200);
    expect(ok.body.status).toBe("done");
    expect(ok.body.completed_at).not.toBeNull();
    expect(ok.body.row_version).toBe(2);

    const stale = await request(app.getHttpServer())
      .patch(`/pmo/risks/responses/${responseId}`)
      .set("Authorization", `Bearer ${token}`)
      .send({ status: "planned", row_version: 1 });
    expect(stale.status).toBe(412);
  });

  it("refuses a bad strategy with 422 and a no-edit caller with 403", async () => {
    const bad = await request(app.getHttpServer())
      .post(`/pmo/risks/${riskHigh}/responses`)
      .set("Authorization", `Bearer ${token}`)
      .send({ strategy: "ignore" });
    expect(bad.status).toBe(422);

    const denied = await request(app.getHttpServer())
      .post(`/pmo/risks/${riskHigh}/responses`)
      .set("Authorization", `Bearer ${readOnlyToken}`)
      .send({ strategy: "mitigate" });
    expect(denied.status).toBe(403);
  });
});

describe("snapshots and trend", () => {
  it("captures today twice and refreshes the same row; the trend has 12 Monday rows", async () => {
    const first = await request(app.getHttpServer())
      .post("/pmo/risks/exposure-snapshots")
      .set("Authorization", `Bearer ${token}`)
      .send({ scope: "portfolio" });
    expect(first.status).toBe(201);
    expect(first.body.total_exposure).toBe(29);
    expect(first.body.open_total).toBe(3);

    const second = await request(app.getHttpServer())
      .post("/pmo/risks/exposure-snapshots")
      .set("Authorization", `Bearer ${token}`)
      .send({ scope: "portfolio" });
    expect(second.status).toBe(201);
    expect(second.body.id).toBe(first.body.id);

    const trend = await request(app.getHttpServer())
      .get("/pmo/risks/exposure-trend")
      .set("Authorization", `Bearer ${token}`);
    expect(trend.status).toBe(200);
    expect(trend.body.weeks).toBe(12);
    expect(trend.body.items).toHaveLength(12);
    for (const item of trend.body.items) {
      expect(new Date(item.week_start).getUTCDay()).toBe(1);
    }
    const current = trend.body.items[trend.body.items.length - 1];
    expect(current.exposure).toBe(29);
    expect(trend.body.live.total_exposure).toBe(29);

    const four = await request(app.getHttpServer())
      .get("/pmo/risks/exposure-trend?weeks=4")
      .set("Authorization", `Bearer ${token}`);
    expect(four.body.items).toHaveLength(4);

    const bad = await request(app.getHttpServer())
      .get("/pmo/risks/exposure-trend?weeks=3")
      .set("Authorization", `Bearer ${token}`);
    expect(bad.status).toBe(422);
  });

  it("refuses a site capture without a site", async () => {
    const res = await request(app.getHttpServer())
      .post("/pmo/risks/exposure-snapshots")
      .set("Authorization", `Bearer ${token}`)
      .send({ scope: "site" });
    expect(res.status).toBe(422);
  });
});

describe("settings", () => {
  it("reads the defaults, saves a value, refuses a bad value and a missing reason", async () => {
    const read = await request(app.getHttpServer())
      .get("/pmo/risks/settings")
      .set("Authorization", `Bearer ${adminToken}`);
    expect(read.status).toBe(200);
    expect(read.body.pmo_type).toBe("controlling");
    expect(read.body.trend_weeks).toBe(12);

    const save = await request(app.getHttpServer())
      .put("/pmo/risks/settings")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ settings: { trend_weeks: 8 }, reason: "PMO-05 test save" });
    expect(save.status).toBe(200);
    expect(save.body.trend_weeks).toBe(8);
    expect(save.body.pmo_type).toBe("controlling");

    const bad = await request(app.getHttpServer())
      .put("/pmo/risks/settings")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ settings: { trend_weeks: 100 }, reason: "PMO-05 test save" });
    expect(bad.status).toBe(422);

    const noReason = await request(app.getHttpServer())
      .put("/pmo/risks/settings")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ settings: { trend_weeks: 8 }, reason: "x" });
    expect(noReason.status).toBe(422);

    // Restore the default so later tests see it.
    await request(app.getHttpServer())
      .put("/pmo/risks/settings")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ settings: { trend_weeks: 12 }, reason: "PMO-05 test restore" });
  });

  it("refuses a non-admin with 403", async () => {
    const res = await request(app.getHttpServer())
      .put("/pmo/risks/settings")
      .set("Authorization", `Bearer ${token}`)
      .send({ settings: { trend_weeks: 8 }, reason: "PMO-05 test save" });
    expect(res.status).toBe(403);
  });
});
