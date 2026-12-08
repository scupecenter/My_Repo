import type { Client as PgClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { beginAs, makeAdmin, makeUser, superDb } from "./helpers";

/** Door rule: a signed-in person or the allowed signed background job may call; a bare session or a wrong/unnamed job is refused. */
let db: PgClient;
let adminId: string;
let userId: string;
beforeAll(async () => {
  db = await superDb();
  adminId = (await makeAdmin(db)).id;
  userId = (await makeUser(db)).id;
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

describe("door gate: registers-open reader (0891)", () => {
  it("registers_open_cfg_json needs a person or a signed job needs a person or the allowed signed job", async () => {
    const sql = "SELECT registers_open_cfg_json()";
    expect(await codeOf(null, {}, sql)).toBe("42501");
    expect(await codeOf(null, { via: "job" }, sql)).toBe("42501");
    expect(await codeOf(null, { via: "job", jobName: "wrong_job" }, sql)).toBe(
      "42501",
    );
    expect(
      await codeOf(null, { via: "job", jobName: "door_gate_test" }, sql),
    ).not.toBe("42501");
    expect(await codeOf(adminId, {}, sql)).not.toBe("42501");
  });

  it("admin_save_registers_open is a signed-in admin only, never a job", async () => {
    const sql =
      "SELECT admin_save_registers_open(30, '{}'::jsonb, 'door test', NULL)";
    expect(await codeOf(null, {}, sql)).toBe("42501");
    expect(await codeOf(null, { via: "job" }, sql)).toBe("42501");
    expect(
      await codeOf(null, { via: "job", jobName: "door_gate_test" }, sql),
    ).toBe("42501");
    expect(await codeOf(userId, {}, sql)).toBe("42501");
    expect(await codeOf(adminId, {}, sql)).not.toBe("42501");
  });
});
