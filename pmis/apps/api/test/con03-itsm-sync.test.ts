import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import {
  buildItsmRequest, itsmExternalIdOf, itsmNextCursor, itsmPushAction,
  normaliseItsmConfig,
} from "../src/integrations/framework/itsm-adapters";

const sn = normaliseItsmConfig("servicenow", {
  base_url: "https://acme.service-now.com", username: "svc", auth_type: "basic",
});
const zd = normaliseItsmConfig("zendesk", {
  base_url: "https://acme.zendesk.com", username: "ops@acme.example", auth_type: "basic",
});

describe("CON-03 ITSM sync", () => {
  it("create then update is one remote incident, two versions", () => {
    expect(itsmPushAction(null, "sent")).toBe("create");
    const create = buildItsmRequest(sn, "pw", "create", { title: "Link down", body: "Site A" });
    expect(create.method).toBe("POST");
    expect(create.url).toBe("https://acme.service-now.com/api/now/table/incident");
    expect(JSON.parse(create.body!)).toMatchObject({ short_description: "Link down" });
    const externalId = itsmExternalIdOf("servicenow", { result: { sys_id: "abc123" } });
    expect(externalId).toBe("abc123");
    expect(itsmPushAction(externalId, "in_progress")).toBe("update");
    const update = buildItsmRequest(sn, "pw", "update", { external_id: externalId, title: "Link down v2" });
    expect(update.method).toBe("PATCH");
    expect(update.url).toBe("https://acme.service-now.com/api/now/table/incident/abc123");
    expect(itsmPushAction(externalId, "closed")).toBe("close");
    const close = buildItsmRequest(sn, "pw", "close", { external_id: externalId });
    expect(JSON.parse(close.body!).state).toBe("7");
  });

  it("zendesk create/update/close keep one ticket id", () => {
    const create = buildItsmRequest(zd, "tok", "create", { title: "Help", body: "Body" });
    expect(create.url).toBe("https://acme.zendesk.com/api/v2/tickets");
    const id = itsmExternalIdOf("zendesk", { ticket: { id: 42 } });
    expect(id).toBe("42");
    const update = buildItsmRequest(zd, "tok", "update", { external_id: id, state: "resolved" });
    expect(update.method).toBe("PUT");
    expect(update.url).toBe("https://acme.zendesk.com/api/v2/tickets/42");
    expect(JSON.parse(update.body!).ticket.status).toBe("solved");
  });

  it("auth types: basic per provider, oauth/bearer sealed token", () => {
    expect(buildItsmRequest(sn, "pw", "test", {}).headers.Authorization)
      .toBe(`Basic ${Buffer.from("svc:pw").toString("base64")}`);
    expect(buildItsmRequest(zd, "tok", "test", {}).headers.Authorization)
      .toBe(`Basic ${Buffer.from("ops@acme.example/token:tok").toString("base64")}`);
    const oauth = normaliseItsmConfig("servicenow", {
      base_url: "https://acme.service-now.com", auth_type: "oauth",
    });
    expect(buildItsmRequest(oauth, "access-token", "test", {}).headers.Authorization)
      .toBe("Bearer access-token");
  });

  it("incremental pull cursor: sys_updated_on and after_cursor", () => {
    const list = buildItsmRequest(sn, "pw", "list", { cursor: "2026-12-31 10:00:00" });
    expect(decodeURIComponent(list.url)).toContain("sys_updated_on>2026-12-31 10:00:00");
    expect(itsmNextCursor("servicenow",
      { result: [{ sys_updated_on: "2026-12-31 11:00:00" }, { sys_updated_on: "2026-12-31 12:00:00" }] },
      "2026-12-31 10:00:00")).toBe("2026-12-31 12:00:00");
    const zdList = buildItsmRequest(zd, "tok", "list", { cursor: "cur1" });
    expect(zdList.url).toContain("page%5Bafter%5D=cur1");
    expect(itsmNextCursor("zendesk", { meta: { has_more: true, after_cursor: "cur2" } }, "cur1")).toBe("cur2");
  });

  it("migration: per-connection queue, link table, echo skip, mirror identical", () => {
    const sql = readFileSync(new URL(
      "../prisma/migrations/202612311703_con03_itsm_sync/migration.sql", import.meta.url), "utf8");
    const mirror = readFileSync(new URL(
      "../../../db/sql/202612311703_con03_itsm_sync.sql", import.meta.url), "utf8");
    expect(mirror).toBe(sql);
    expect(sql).toContain("itsm_ticket_links");
    expect(sql).toContain("FORCE ROW LEVEL SECURITY");
    expect(sql).toContain("key IN ('servicenow', 'zendesk')");
    expect(sql).toContain("itsm_origin");
    expect(sql).toContain("'title', NEW.title");
    expect(sql).not.toContain("'connection_key','servicenow','ticket_id'");
  });
});

// ---- execution proof as sham_app (real doors, rolled back) ----
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll } from 'vitest';
import { beginAs, startApp, superDb } from './helpers';
import { type Actor, plainAdmin } from './wf-helpers';
let execApp: NestExpressApplication; let execDb: PgClient; let execAdmin: Actor;
beforeAll(async () => { execApp = await startApp(); execDb = await superDb(); execAdmin = await plainAdmin(execApp, execDb); });
afterAll(async () => { await execDb.end(); await execApp.close(); });
async function asApp<T>(run: () => Promise<T>): Promise<T> {
  await execDb.query('SET LOCAL ROLE sham_app');
  try { return await run(); } finally { await execDb.query('RESET ROLE'); }
}
async function expectRefused(run: () => Promise<unknown>, re: RegExp) {
  await execDb.query('SAVEPOINT exec_refused');
  await expect(asApp(run)).rejects.toThrow(re);
  await execDb.query('ROLLBACK TO SAVEPOINT exec_refused');
}
describe('CON-03 execution proof as sham_app', () => {
  it('link put/get, cursor, pull-apply unlinked, direct empty, anon refused as sham_app', async () => {
    await execDb.query('BEGIN');
    try {
      await beginAs(execDb, execAdmin.user.id, {});
      const ticket = '22222222-2222-4222-8222-222222222222';
      const put = await asApp(async () => (await execDb.query(
        `SELECT public.itsm_link_put('servicenow', $1::uuid, 'EXT-1', 'v1', 'hash1') AS j`, [ticket])).rows[0].j);
      expect(put.external_id).toBe('EXT-1');
      const got = await asApp(async () => (await execDb.query(
        `SELECT public.itsm_link_get('servicenow', $1::uuid) AS j`, [ticket])).rows[0].j);
      expect(got.external_id).toBe('EXT-1');
      const direct = await asApp(async () => (await execDb.query(
        `SELECT count(*)::int AS n FROM public.itsm_ticket_links WHERE ticket_id = $1`, [ticket])).rows[0].n);
      expect(direct).toBe(0);
      await asApp(async () => execDb.query(`SELECT public.itsm_cursor_set('servicenow', 'exec-cursor')`));
      const cursor = await asApp(async () => (await execDb.query(
        `SELECT public.itsm_cursor_get('servicenow') AS j`)).rows[0].j);
      expect(cursor.cursor).toBe('exec-cursor');
      const unlinked = await asApp(async () => (await execDb.query(
        `SELECT public.itsm_pull_apply('servicenow', 'EXT-UNKNOWN', 't', 'b', 'sent', 'v2') AS j`)).rows[0].j);
      expect(unlinked.applied).toBe(false);
      await beginAs(execDb, null, {});
      await expectRefused(() => execDb.query(
        `SELECT public.itsm_link_put('servicenow', $1::uuid, 'EXT-2', 'v1', 'h')`, [ticket]), /actor|job|privilege/i);
    } finally { await execDb.query('ROLLBACK'); }
  });

});
