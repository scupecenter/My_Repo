import type { Client as PgClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { beginAs, makeAdmin, superDb } from "./helpers";

/** Door rule: the catalogue readers answer a signed-in person only; a bare session or any background job is refused. */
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

describe("door gate: catalogue readers (0921-0922, PR 965)", () => {
  it("record_links_sync is the record_links_sync job door only", async () => {
    const sql = "SELECT record_links_sync(NULL::text, NULL::uuid)";
    expect(await codeOf(null, {}, sql)).toBe("42501");
    expect(await codeOf(adminId, {}, sql)).toBe("42501");
    expect(await codeOf(null, { via: "job", jobName: "wrong_job" }, sql)).toBe(
      "42501",
    );
    expect(
      await codeOf(null, { via: "job", jobName: "record_links_sync" }, sql),
    ).not.toBe("42501");
    const worker = "SELECT record_links_sync_worker(NULL::text, NULL::uuid)";
    expect(await codeOf(adminId, {}, worker)).toBe("42501");
    expect(
      await codeOf(null, { via: "job", jobName: "record_links_sync" }, worker),
    ).toBe("42501");
  });

  for (const sql of ["SELECT entity_kinds_json()", "SELECT link_types_json()"]) {
    it(`${sql} is a signed-in person door only`, async () => {
      expect(await codeOf(null, {}, sql)).toBe("42501");
      expect(await codeOf(null, { via: "job" }, sql)).toBe("42501");
      expect(
        await codeOf(null, { via: "job", jobName: "door_gate_test" }, sql),
      ).toBe("42501");
      expect(await codeOf(adminId, {}, sql)).not.toBe("42501");
    });
  }
});
