import type { NestExpressApplication } from "@nestjs/platform-express";
import { Client as PgClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startApp, superDb } from "./helpers";
import { team, type Team } from "./reg-helpers";
import { plainAdmin } from "./wf-helpers";

/**
 * Comments on weekly status updates and comment-search widening (WH-29 item B, contract 0.15.1606, migration 1606):
 * the shared comments table (entity_type 'status_update'), the door su_add_comment, and the search groups that match
 * comments and deep-link to them.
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

describe("status update comments (contract 0.15.1606)", () => {
  it("comments on a region update, refuses a team update, and the search finds the comment", async () => {
    const admin = await plainAdmin(app, db);

    const made = await admin.api.call("post", "/status-updates", { scope: "region", region_id: 1, health: "on_track", summary: "CW on plan this week." });
    expect(made.status).toBe(201);
    const uid = made.body.id as string;

    expect((await admin.api.call("post", `/status-updates/${uid}/comments`, { body: "  " })).status).toBe(422);
    const c = await admin.api.call("post", `/status-updates/${uid}/comments`, { body: "The generator lands on Wednesday." });
    expect(c.status).toBe(201);
    expect(c.body.body).toBe("The generator lands on Wednesday.");

    const list = await admin.api.call("get", `/status-updates/${uid}/comments`);
    expect(list.status).toBe(200);
    expect(list.body.items).toHaveLength(1);
    expect(list.body.items[0].author.display_name).toBeTruthy();

    const teamUp = await admin.api.call("post", "/status-updates", { scope: "team", team: "cw", health: "at_risk", summary: "Team capacity is short." });
    expect(teamUp.status).toBe(201);
    expect((await admin.api.call("post", `/status-updates/${teamUp.body.id}/comments`, { body: "No region" })).status).toBe(422); // no region yet

    const missing = await admin.api.call("get", `/status-updates/00000000-0000-4000-8000-000000000099/comments`);
    expect(missing.status).toBe(404);

    const hit = await admin.api.call("get", `/search?q=${encodeURIComponent("generator lands")}&types=status_updates`);
    expect(hit.status).toBe(200);
    const group = (hit.body.groups as { type: string; items: { id: string; href: string; snippet: string | null }[] }[]).find((x) => x.type === "status_updates");
    const item = group?.items.find((x) => x.id === uid);
    expect(item?.href).toContain(`/status-updates?update=${uid}&comment=${c.body.id}`);
    expect(item?.snippet).toContain("generator lands");

    const audit = await db.query("SELECT count(*)::int AS n FROM audit_log WHERE action = 'status_update_comment'");
    expect(audit.rows[0].n).toBeGreaterThanOrEqual(1);
  });

  it("meetings search matches the comments of a meetings record with a deep link to the comment", async () => {
    const g: Team = await team(app, db, "gecol", "gecol", 7);
    // a meetings register record with a comment
    const rec = await g.entry.api.call("post", "/registers/meetings/records", { site_id: g.site.id, data: { title: "Coordination", meeting_date: "2026-12-01", action_items: "Crane moves" } });
    expect(rec.status).toBe(201);
    const rid = rec.body.id as string;
    const c = await g.entry.api.call("post", `/registers/meetings/records/${rid}/comments`, { body: "The minutes are uploaded as said." });
    expect(c.status).toBe(201);
    const admin = await plainAdmin(app, db);

    const hit = await admin.api.call("get", `/search?q=${encodeURIComponent("minutes are uploaded")}&types=meetings`);
    expect(hit.status).toBe(200);
    const group = (hit.body.groups as { type: string; items: { id: string; href: string; snippet: string | null }[] }[]).find((x) => x.type === "meetings");
    const item = group?.items.find((x) => x.href.includes("&comment="));
    expect(item?.href).toContain(`/registers/meetings?record=${rid}&comment=${c.body.id}`);
  });
});
