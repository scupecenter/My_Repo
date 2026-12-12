import type { NestExpressApplication } from "@nestjs/platform-express";
import type { Client as PgClient } from "pg";
import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startApp, superDb } from "./helpers";
import { plainAdmin } from "./wf-helpers";
import type { Actor } from "./wf-helpers";

/**
 * Migration 1382 (FR-4, the state model): a list value gains a kind (open, progress, waiting, done, late, rejected, neutral;
 * default neutral), validated by a CHECK and by the admin save, returned by the list endpoints, and the shipped lists are
 * backfilled by their codes. The suite makes its own list with a random code, so it never touches the other suites.
 */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
const U = randomBytes(3).toString("hex").toUpperCase();
const LIST = `FR4${U}`;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db, true);
  await admin.api.call("post", "/list-catalogues", { code: LIST, name_en: `FR4 ${U}`, reason: "FR4 suite list" });
});
afterAll(async () => {
  await db.end();
  await app.close();
});

const valuesOf = async () =>
  (await admin.api.call("get", `/list-catalogues/${LIST}`)).body as {
    version: number;
    values: { id: string; code: string; kind: string; version: number }[];
  };

describe("FR-4: the kind of a list value", () => {
  it("defaults to neutral, accepts the seven kinds and refuses any other, in the editor and in the database", async () => {
    // default: no kind sent
    await admin.api.call("post", `/list-catalogues/${LIST}/values`, { code: "plain", reason: "no kind sent" });
    // a kind on creation
    const made = await admin.api.call("post", `/list-catalogues/${LIST}/values`, { code: "started", kind: "open", reason: "kind on create" });
    expect(made.status).toBe(201); // the create route answers 201 Created
    // an unknown kind is a 422
    const bad = await admin.api.call("post", `/list-catalogues/${LIST}/values`, { code: "weird", kind: "purple", reason: "bad kind" });
    expect(bad.status).toBe(422);
    expect(bad.body.errors[0].path).toBe("/kind");

    let got = await valuesOf();
    expect(got.values.find((v) => v.code === "plain")!.kind).toBe("neutral");
    expect(got.values.find((v) => v.code === "started")!.kind).toBe("open");

    // a kind on update
    const started = got.values.find((v) => v.code === "started")!;
    const patched = await admin.api.call(
      "patch",
      `/list-catalogues/${LIST}/values/${started.id}`,
      { kind: "done", reason: "now done" },
      { "If-Match": `"${started.version}"` },
    );
    expect(patched.status).toBe(200);
    got = await valuesOf();
    expect(got.values.find((v) => v.code === "started")!.kind).toBe("done");

    // the audit payload carries the kind
    const audit = await db.query(
      `SELECT "after" ->> 'kind' AS kind FROM audit_log WHERE entity_type = 'list_catalogue' AND entity_id = $1 ORDER BY id DESC LIMIT 1`,
      [`${LIST}:started`],
    );
    expect(audit.rows[0]?.kind).toBe("done");

    // the CHECK refuses an unknown kind even without the save function
    await expect(db.query(`UPDATE list_values SET kind = 'purple' WHERE catalogue_code = $1 AND code = 'started'`, [LIST])).rejects.toThrow();
  });

  it("backfills the shipped state lists by their codes and leaves the rest neutral", async () => {
    const rows = await db.query(
      `SELECT catalogue_code, code, kind FROM list_values WHERE catalogue_code = ANY($1::text[])`,
      [["SiteStatus", "ActionStatus", "InvoiceState", "WarrantyClaim", "BoqUnit", "AbsenceKind"]],
    );
    const at = (cat: string, code: string) => rows.rows.find((r) => r.catalogue_code === cat && r.code === code)?.kind;
    expect(at("SiteStatus", "completed")).toBe("done");
    expect(at("SiteStatus", "in_progress")).toBe("progress");
    expect(at("SiteStatus", "not_started")).toBe("waiting");
    expect(at("SiteStatus", "cancelled")).toBe("neutral");
    expect(at("ActionStatus", "Open")).toBe("open");
    expect(at("ActionStatus", "Done")).toBe("done");
    expect(at("InvoiceState", "Disputed")).toBe("late");
    expect(at("InvoiceState", "Paid")).toBe("done");
    expect(at("WarrantyClaim", "Rejected")).toBe("rejected");
    // kinds, types and units are not states
    expect(at("BoqUnit", "pcs")).toBe("neutral");
    expect(at("AbsenceKind", "annual")).toBe("neutral");
  });

  it("the register field options carry the kind", async () => {
    // the meetings register's action items child list has a status column that reads the ActionStatus list (0057)
    const res = await admin.api.call("get", "/registers");
    expect(res.status).toBe(200);
    const meetings = res.body.items.find((r: { register_key: string }) => r.register_key === "meetings");
    const field = meetings.fields.find((f: { code: string }) => f.code === "action_items_list");
    const statusCol = field.columns.find(
      (c: { code: string; options?: { value: string; kind?: string }[] }) => c.code === "status",
    );
    expect(statusCol).toBeTruthy();
    expect(statusCol.options.find((o: { value: string }) => o.value === "Open").kind).toBe("open");
    expect(statusCol.options.find((o: { value: string }) => o.value === "Done").kind).toBe("done");
    expect(statusCol.options.find((o: { value: string }) => o.value === "Cancelled").kind).toBe("neutral");
  });
});
