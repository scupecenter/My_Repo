import type { Client as PgClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { beginAs, makeAdmin, superDb } from "./helpers";

/** Door rule (pure readers): a signed-in person or a signed background job (no person, via job, with a job name) may call; a bare session or an unnamed job is refused. */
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

describe("door gate: site health readers (0884)", () => {
  it("site_health_weights_json needs a person or a named signed job", async () => {
    const sql = "SELECT site_health_weights_json()";
    expect(await codeOf(null, {}, sql)).toBe("42501");
    expect(await codeOf(null, { via: "job" }, sql)).toBe("42501");
    expect(
      await codeOf(null, { via: "job", jobName: "door_gate_test" }, sql),
    ).not.toBe("42501");
    expect(await codeOf(adminId, {}, sql)).not.toBe("42501");
  });
  it("site_health_scores needs a person or a named signed job", async () => {
    const sql =
      "SELECT site_health_scores(NULL::int[], NULL::int, NULL::text, NULL::text, 5, 0)";
    expect(await codeOf(null, {}, sql)).toBe("42501");
    expect(await codeOf(null, { via: "job" }, sql)).toBe("42501");
    expect(
      await codeOf(null, { via: "job", jobName: "door_gate_test" }, sql),
    ).not.toBe("42501");
    expect(await codeOf(adminId, {}, sql)).not.toBe("42501");
  });
  it("site_health_detail needs a person or a named signed job", async () => {
    const sql = "SELECT site_health_detail(NULL::uuid, NULL::int[])";
    expect(await codeOf(null, {}, sql)).toBe("42501");
    expect(await codeOf(null, { via: "job" }, sql)).toBe("42501");
    expect(
      await codeOf(null, { via: "job", jobName: "door_gate_test" }, sql),
    ).not.toBe("42501");
    expect(await codeOf(adminId, {}, sql)).not.toBe("42501");
  });
});
