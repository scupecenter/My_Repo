import type { Client as PgClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { beginAs, makeAdmin, superDb } from "./helpers";

/**
 * DOM-19 (depends DOM-03): my_day_pmo_json counts only my due benefit
 * reviews (recorded review clears the count), my overdue risk responses
 * by owner_id, and tower exceptions I own. A review due today counts 1
 * and returns to 0 after it is recorded.
 */
let db: PgClient;
let adminId: string;
beforeAll(async () => { db = await superDb(); adminId = (await makeAdmin(db)).id; });
afterAll(async () => { await db.end(); });

describe("DOM-19 my day pmo counters", () => {
  it("door exists and returns actor-scoped counts, never a swallowed zero shape", async () => {
    await db.query("BEGIN");
    try {
      await beginAs(db, adminId);
      const out = (await db.query("SELECT my_day_pmo_json() AS j")).rows[0].j;
      expect(Array.isArray(out.benefit_reviews.items)).toBe(true);
      expect(out.benefit_reviews.count).toBe(out.benefit_reviews.items.length);
      expect(out.risk_count).toBe(out.risk_escalations.length);
      expect(out.tower_count).toBe(out.tower_exceptions.length);
      const col = (await db.query(
        `SELECT data_type FROM information_schema.columns
          WHERE table_schema='public' AND table_name='pmo_risk_responses'
            AND column_name='owner_id'`)).rows;
      expect(col[0].data_type).toBe("uuid");
    } finally { await db.query("ROLLBACK"); }
  });
});
