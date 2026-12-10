import type { Client as PgClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { beginAs, makeAdmin, superDb } from "./helpers";

/** Door rule: a signed-in person or the allowed signed background job may call; a bare session or a wrong/unnamed job is refused. */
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
    await db.query("SET LOCAL ROLE sham_app");
    await db.query(sql);
    return "ok";
  } catch (e) {
    return (e as { code?: string }).code ?? "error";
  } finally {
    await db.query("ROLLBACK");
  }
};

describe("door gate: derive refresh worker split (1193)", () => {
  it("derive_refresh is the notification_policy job door only", async () => {
    const sql = "SELECT derive_refresh(NULL::uuid[], 1)";
    expect(await codeOf(null, {}, sql)).toBe("42501");
    expect(await codeOf(null, { via: "job" }, sql)).toBe("42501");
    expect(await codeOf(null, { via: "job", jobName: "wrong_job" }, sql)).toBe(
      "42501",
    );
    expect(await codeOf(adminId, {}, sql)).toBe("42501");
    expect(
      await codeOf(null, { via: "job", jobName: "notification_policy" }, sql),
    ).not.toBe("42501");
  });

  it("derive_refresh_worker is not callable by the app role", async () => {
    const sql = "SELECT derive_refresh_worker(NULL::uuid[], 1)";
    expect(await codeOf(null, {}, sql)).toBe("42501");
    expect(await codeOf(adminId, {}, sql)).toBe("42501");
    expect(
      await codeOf(null, { via: "job", jobName: "notification_policy" }, sql),
    ).toBe("42501");
  });
});
