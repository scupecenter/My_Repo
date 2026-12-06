import type { NestExpressApplication } from "@nestjs/platform-express";
import type { Client as PgClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startApp, superDb } from "./helpers";
import { Actor, actor, makeSite, makeTask, Site } from "./wf-helpers";

/** Migration 4134 (gap 17): the related-record line on notifications, behind ui.features notification_context.line (off by default). */
let app: NestExpressApplication;
let db: PgClient;
let me: Actor;
let site: Site;
let taskId: string;
let before: unknown = null;

const setSwitch = async (on: boolean): Promise<void> => {
  await db.query(
    `UPDATE settings SET value = jsonb_set(coalesce(value, '{}'::jsonb), '{sections,notification_context}', $1::jsonb, true) WHERE key = 'ui.features'`,
    [JSON.stringify({ line: on })],
  );
};
const insert = async (title: string, over: { task?: string | null; link?: string | null }): Promise<string> =>
  (await db.query(`INSERT INTO notifications (user_id, channel, kind, title, task_id, link) VALUES ($1, 'in_app', 'task_assigned', $2, $3, $4) RETURNING id`, [me.user.id, title, over.task ?? null, over.link ?? null])).rows[0].id as string;
const list = async (): Promise<Record<string, any>[]> => (await me.api.call("get", "/notifications?limit=50")).body.items as Record<string, any>[];

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  me = await actor(app, db);
  site = await makeSite(db, 5);
  taskId = await makeTask(db, site, "A1");
  before = (await db.query(`SELECT value #> '{sections,notification_context}' AS v FROM settings WHERE key = 'ui.features'`)).rows[0]?.v ?? null;
});
afterAll(async () => {
  if (before) await db.query(`UPDATE settings SET value = jsonb_set(value, '{sections,notification_context}', $1::jsonb, true) WHERE key = 'ui.features'`, [JSON.stringify(before)]);
  await app?.close();
  await db?.end();
});

describe("notification context line (4134)", () => {
  it("is off by default: the list carries no context fields", async () => {
    expect(before).toEqual({ line: false });
    const id = await insert("Context off", { task: taskId });
    const row = (await list()).find((r) => r.id === id)!;
    expect(row).toBeDefined();
    expect(row).not.toHaveProperty("context");
  });

  it("with the switch on, a task notification names the site, task code and task name; a link to a register record that does not exist gives null", async () => {
    await setSwitch(true);
    try {
      const name = (await db.query(`SELECT td.name_en FROM task_instances ti JOIN task_definitions td ON td.id = ti.task_def_id WHERE ti.id = $1`, [taskId])).rows[0].name_en as string;
      const a = await insert("Context task", { task: taskId });
      const b = await insert("Context missing record", { link: "/registers/procurement/records/00000000-0000-4000-8000-000000000000" });
      const c = await insert("Context plain", { link: "/sites" });
      const rows = await list();
      expect(rows.find((r) => r.id === a)).toMatchObject({ context: `${site.code} / A1 ${name}` });
      expect(rows.find((r) => r.id === b)!.context).toBeNull();
      expect(rows.find((r) => r.id === c)!.context).toBeNull();
    } finally {
      await setSwitch(false);
    }
  });

  it("switching it off again removes the line", async () => {
    const id = await insert("Context off again", { task: taskId });
    expect((await list()).find((r) => r.id === id)).not.toHaveProperty("context");
  });
});
