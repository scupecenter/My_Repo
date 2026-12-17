import type { NestExpressApplication } from "@nestjs/platform-express";
import { Client as PgClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startApp, superDb } from "./helpers";
import { plainAdmin } from "./wf-helpers";

/**
 * DB-R (contract 0.15.1365, migration 1365): the default card width (`half`) and the headings (`sections`) of each tab in Settings > Dashboard.
 * Same rules as the personal layout of 1290. The write rights, reason, If-Match and audit are those of F20 and are not changed here.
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
const codesOf = (body: { errors?: { code: string; path?: string }[] }): string[] => (body.errors ?? []).map((e) => `${e.path}:${e.code}`).sort();

describe("DB-R default widths and headings (contract 0.15.1365)", () => {
  it("stores and returns half and sections, refuses unknown cards, repeats and bad headings, and a tab without them reads as before", async () => {
    const admin = await plainAdmin(app, db);
    const cur = await admin.api.call("get", "/settings/dashboard");
    expect(cur.status).toBe(200);
    const cards = (cur.body.catalogue.cards as { code: string }[]).map((c) => c.code);
    const [c1, c2] = [cards[0]!, cards[1]!];
    const put = (tabs: Record<string, unknown>) =>
      admin.api.call(
        "put",
        "/settings/dashboard",
        { reason: "DB-R default widths", targets: cur.body.targets, thresholds: cur.body.thresholds, tabs },
        { "If-Match": String((cur.headers as Record<string, unknown>).etag) },
      );
    const plain = { cw: { order: [], hidden: [] }, te: { order: [], hidden: [] } };

    // refused: an unknown card, a card twice, a heading that is empty, too long, or of an unknown card
    const bad = await put({ ...plain, pmo: { order: [c1, c2], hidden: [], half: ["nope", c1, c1], sections: { [c1]: "x".repeat(61), nope: "A", [c2]: "" } } });
    expect(bad.status).toBe(422);

    // stored and returned as given
    const etag = String((cur.headers as Record<string, unknown>).etag);
    const ok = await admin.api.call(
      "put",
      "/settings/dashboard",
      { reason: "DB-R default widths", targets: cur.body.targets, thresholds: cur.body.thresholds, tabs: { ...plain, pmo: { order: [c1, c2], hidden: [], half: [c1], sections: { [c2]: "Field progress" } } } },
      { "If-Match": etag },
    );
    expect(ok.status).toBe(200);
    expect(ok.body.tabs.pmo).toEqual({ order: [c1, c2], hidden: [], half: [c1], sections: { [c2]: "Field progress" } });
    expect(ok.body.tabs.cw).toEqual({ order: [], hidden: [] });
    const again = await admin.api.call("get", "/settings/dashboard");
    expect(again.body.tabs.pmo.half).toEqual([c1]);

    // direct database check of the three rules (the contract layer already refuses most of them)
    const rules = await admin.api.call(
      "put",
      "/settings/dashboard",
      { reason: "DB-R default widths", targets: cur.body.targets, thresholds: cur.body.thresholds, tabs: { ...plain, pmo: { order: [c1], hidden: [], half: ["nope"] } } },
      { "If-Match": String(ok.headers.etag) },
    );
    expect(rules.status).toBe(422);
    expect(codesOf(rules.body)).toContain("/tabs/pmo/half:unknown_card");
    const dup = await admin.api.call(
      "put",
      "/settings/dashboard",
      { reason: "DB-R default widths", targets: cur.body.targets, thresholds: cur.body.thresholds, tabs: { ...plain, pmo: { order: [c1], hidden: [], half: [c1, c1] } } },
      { "If-Match": String(ok.headers.etag) },
    );
    expect(dup.status).toBe(422);
    expect(codesOf(dup.body)).toContain("/tabs/pmo/half:duplicate");

    // clearing them: a tab saved without half and sections reads without them
    const clear = await admin.api.call(
      "put",
      "/settings/dashboard",
      { reason: "DB-R default widths", targets: cur.body.targets, thresholds: cur.body.thresholds, tabs: { ...plain, pmo: { order: [c1, c2], hidden: [] } } },
      { "If-Match": String(ok.headers.etag) },
    );
    expect(clear.status).toBe(200);
    expect(clear.body.tabs.pmo).toEqual({ order: [c1, c2], hidden: [] });
  });
});
