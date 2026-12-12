import { Client as PgClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { superDb } from "./helpers";

/** Migration 9123: rate_cards and look_ahead join the default expiry radar once their registers exist. */
let db: PgClient;
beforeAll(async () => {
  db = await superDb();
});
afterAll(async () => {
  await db.end();
});

describe("expiry radar seed: rate_cards and look_ahead (9123)", () => {
  it("has an entry for each of the two registers that exists, and none for one that does not", async () => {
    const r = await db.query<{ v: { registers: Record<string, { field: string; lead_days: number[] }> } }>(
      "SELECT value AS v FROM settings WHERE key = 'expiry.radar'",
    );
    const regs = r.rows[0]!.v.registers;
    const has = async (k: string) =>
      (await db.query("SELECT 1 FROM register_definitions WHERE register_key = $1 AND is_active AND enabled", [k])).rowCount === 1;
    const want: [string, string, number[]][] = [["rate_cards", "valid_to", [30, 14, 7]], ["look_ahead", "constraint_due", [7, 3, 1, 0]]];
    for (const [k, field, leads] of want) {
      if (await has(k)) {
        expect(regs[k]?.field).toBe(field);
        expect(regs[k]?.lead_days).toEqual(expect.arrayContaining(leads));
      } else {
        expect(regs[k]).toBeUndefined();
      }
    }
    expect(regs.permits_hse).toBeTruthy();
  });
});
