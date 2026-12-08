import type { NestExpressApplication } from "@nestjs/platform-express";
import type { Client as PgClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { HandoverService } from "../src/library/handover.service";
import { startApp, superDbDocs } from "./helpers";
import { Actor, makeSite, makeTask, plainAdmin } from "./wf-helpers";

/** G-14 (3620/3621): the hourly runner. Off does nothing, an approved template and a closed task generate once, a manual edit is kept, a voided copy is not rebuilt. */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
let site: { id: string; code: string; region: number };
let tplId: string;
const CODE = `G14-${Date.now() % 100000}`;
const HTML = "<html><body><h1>Handover {{site.id}}</h1><p>{{site.name}}</p></body></html>";

const saveTpl = (who: Actor) => {
  const t = who.api.call("post", "/library/form-templates");
  const body: Record<string, string> = { code: CODE, name_en: "Handover package", name_ar: "حزمة التسليم", doc_code: "A2", trigger_task_code: "A2", numbering_pattern: "HP-{YYYY}-{SEQ:4}", bindings: "{}", reason: "G-14 test" };
  for (const [k, v] of Object.entries(body)) t.field(k, v);
  return t.attach("file", Buffer.from(HTML, "utf8"), { filename: "form.html", contentType: "text/html" });
};
const setting = async (enabled: boolean, rules: unknown[]) => {
  const cur = await admin.api.call("get", "/settings/handover-autogen");
  return admin.api.call("put", "/settings/handover-autogen", { enabled, rules, reason: "G-14 runner test" }, { "If-Match": `"${(cur.body as { version: number }).version}"` });
};
const docs = async () => (await db.query(`SELECT id, status, origin, edit_count, html FROM library_generated_docs WHERE site_id = $1 AND template_id = $2`, [site.id, tplId])).rows as { id: string; status: string; origin: string; edit_count: number; html: string | null }[];
const run = () => app.get(HandoverService).runAutogen();

beforeAll(async () => {
  app = await startApp({ databaseUrl: process.env.TEST_DATABASE_URL_DOCS as string });
  db = await superDbDocs();
  admin = await plainAdmin(app, db);
  site = await makeSite(db, 5);
  const task = await makeTask(db, site, "A2", "approved", { level: 0, actualDate: new Date().toISOString().slice(0, 10) });
  await db.query(`UPDATE task_instances SET approved_date = current_date WHERE id = $1`, [task]);
  const c = await saveTpl(admin);
  expect(c.status, JSON.stringify(c.body.errors ?? c.body.code ?? "")).toBe(201);
  tplId = c.body.id;
});
afterAll(async () => {
  await db?.query(`UPDATE settings SET value = jsonb_set(value, '{enabled}', 'false') WHERE key = 'handover.autogen'`);
  await app?.close();
  await db?.end();
});

describe("handover runner (G-14)", () => {
  it("does nothing while the switch is off", async () => {
    await db.query(`UPDATE settings SET value = '{"enabled":false,"since":null,"rules":[]}'::jsonb WHERE key = 'handover.autogen'`);
    await run();
    expect(await docs()).toHaveLength(0);
  });

  it("skips a template that is not approved", async () => {
    expect((await setting(true, [{ template_code: CODE, on: "task_close", streams: ["CW", "TE"] }])).status).toBe(200);
    await run();
    expect(await docs()).toHaveLength(0);
  });

  it("generates once for an approved template and a closed task, and a second run writes nothing", async () => {
    const ap = await admin.api.call("post", `/library/form-templates/${tplId}/approve`, { reason: "Approved for the G-14 test" });
    expect(ap.status).toBe(200);
    await run();
    const first = await docs();
    expect(first).toHaveLength(1);
    expect(first[0]).toMatchObject({ origin: "auto", status: "generated", edit_count: 0 });
    expect(first[0]!.html).toContain(site.id);
    await run();
    expect(await docs()).toHaveLength(1);
  });

  it("keeps a manual edit across later runs", async () => {
    const id = (await docs())[0]!.id;
    const e = await admin.api.call("put", `/library/generated/${id}/edit`, { html: "<p>Edited by hand</p>", reason: "Corrected the wording" });
    expect(e.status).toBe(200);
    await run();
    const d = (await docs())[0]!;
    expect(d.edit_count).toBe(1);
    expect(d.html).toContain("Edited by hand");
  });

  it("does not rebuild a voided copy: starting over is a manual regenerate", async () => {
    const id = (await docs())[0]!.id;
    const v = await admin.api.call("post", `/library/generated/${id}/void`, { reason: "Wrong data, start again" });
    expect(v.status).toBe(200);
    await run();
    const all = await docs();
    expect(all).toHaveLength(1);
    expect(all[0]!.status).toBe("voided");
  });
});

describe("handover doors (G-14)", () => {
  it("handover_autogen_one / _attach refuse a call outside the signed handover_autogen job, candidates refuses no actor and no job", async () => {
    await expect(db.query(`SELECT public.handover_autogen_one(gen_random_uuid(), gen_random_uuid(), gen_random_uuid())`)).rejects.toThrow(/job context is required/);
    await expect(db.query(`SELECT public.handover_autogen_attach(gen_random_uuid(), '<html></html>')`)).rejects.toThrow(/job context is required/);
    await expect(db.query(`SELECT public.handover_autogen_candidates()`)).rejects.toThrow(/no signed-in actor/);
  });
});
