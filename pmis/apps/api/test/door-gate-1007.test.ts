import type { Client as PgClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { beginAs, makeAdmin, superDb } from "./helpers";

/** Door rule (1066): the checklist functions need a signed-in person; a bare session and a background job are refused with 42501. */
let db: PgClient;
let adminId: string;
beforeAll(async () => {
  db = await superDb();
  adminId = (await makeAdmin(db)).id;
});
afterAll(async () => {
  await db.end();
});

const codeOf = async (
  userId: string | null,
  over: Record<string, unknown>,
  sql: string,
): Promise<string> => {
  await db.query("BEGIN");
  try {
    await beginAs(db, userId, over as never);
    await db.query(sql);
    return "ok";
  } catch (e) {
    return (e as { code?: string }).code ?? "error";
  } finally {
    await db.query("ROLLBACK");
  }
};

describe("door gate: record checklists (1066)", () => {
  const calls: [string, string][] = [
    ["checklist_can_edit", "SELECT checklist_can_edit('task', NULL::uuid)"],
    ["checklist_remove", "SELECT checklist_remove(NULL::uuid)"],
  ];
  for (const [label, sql] of calls) {
    it(`${label} needs a signed-in person`, async () => {
      expect(await codeOf(null, {}, sql)).toBe("42501");
      expect(
        await codeOf(null, { via: "job", jobName: "wrong_job" }, sql),
      ).toBe("42501");
      expect(await codeOf(adminId, {}, sql)).not.toBe("42501");
    });
  }
});
