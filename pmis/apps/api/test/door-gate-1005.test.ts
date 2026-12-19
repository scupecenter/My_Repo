import type { Client as PgClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { beginAs, makeAdmin, superDb } from "./helpers";

/** Door rule (worker split): rollup_refresh is the door for the notification_policy job only; user doors call rollup_refresh_worker, which has no app grant. */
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

describe("door gate: rollup refresh worker split (1192)", () => {
  it("rollup_refresh is the notification_policy job door only", async () => {
    const sql = "SELECT rollup_refresh(NULL::uuid[], 1)";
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

  it("rollup_drain is a signed-in person only, never a job", async () => {
    const sql = "SELECT rollup_drain(10)";
    expect(await codeOf(null, {}, sql)).toBe("42501");
    expect(await codeOf(null, { via: "job" }, sql)).toBe("42501");
    expect(
      await codeOf(null, { via: "job", jobName: "notification_policy" }, sql),
    ).toBe("42501");
    expect(await codeOf(adminId, {}, sql)).not.toBe("42501");
  });

  it("rollup_refresh_worker is not callable by the app role", async () => {
    const sql = "SELECT rollup_refresh_worker(NULL::uuid[], 1)";
    expect(await codeOf(null, {}, sql)).toBe("42501");
    expect(await codeOf(adminId, {}, sql)).toBe("42501");
    expect(
      await codeOf(null, { via: "job", jobName: "notification_policy" }, sql),
    ).toBe("42501");
  });
});
