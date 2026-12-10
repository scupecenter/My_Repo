import { Client as PgClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { superDb } from "./helpers";

/** Door rule (N-063, 4038/4039): the worker doors outbound_claim_channels and outbound_mark_channel answer only to the signed job outbound_send. */
let db: PgClient;
beforeAll(async () => {
  db = await superDb();
});
afterAll(async () => {
  await db.end();
});

describe("outbound worker doors", () => {
  it("an unsigned pmis_app session is refused on both doors (42501), and no key is returned", async () => {
    const app = new PgClient({ connectionString: process.env.TEST_DATABASE_URL }); // connects as pmis_app, no signed context
    await app.connect();
    try {
      await expect(app.query(`SELECT secret_enc FROM outbound_claim_channels(5)`)).rejects.toMatchObject({ code: "42501" });
      await expect(app.query(`SELECT outbound_mark_channel(gen_random_uuid(), true, false, 'x', 200, NULL)`)).rejects.toMatchObject({ code: "42501" });
    } finally {
      await app.end();
    }
  });

  it("without the job name a migrator session is refused too; with outbound_send both run", async () => {
    await expect(db.query(`SELECT * FROM outbound_claim_channels(1)`)).rejects.toMatchObject({ code: "42501" });
    await db.query("BEGIN");
    try {
      await db.query(`SELECT set_config('app.job_name', 'outbound_send', true)`);
      await expect(db.query(`SELECT * FROM outbound_claim_channels(1)`)).resolves.toBeDefined();
      await expect(db.query(`SELECT outbound_mark_channel(gen_random_uuid(), true, false, 'x', 200, NULL)`)).resolves.toBeDefined();
    } finally {
      await db.query("ROLLBACK");
    }
  });
});
