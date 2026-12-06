import { Client as PgClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { superDb } from "./helpers";

/** Migration 9122: tenders / rate_cards / look_ahead join the default expiry radar. */
let db: PgClient;
beforeAll(async () => {
  db = await superDb();
});
afterAll(async () => {
  await db.end();
});

describe("expiry radar seed: report3 registers (9122)", () => {
  it("has the three entries with their fields and lead times, and keeps the older registers", async () => {
    const r = await db.query<{ v: { registers: Record<string, { field: string; lead_days: number[] }> } }>(
      "SELECT value AS v FROM settings WHERE key = 'expiry.radar'",
    );
    const regs = r.rows[0]!.v.registers;
    expect(regs.tenders?.field).toBe("closing_date");
    expect(regs.tenders?.lead_days).toEqual(expect.arrayContaining([14, 7, 3, 1]));
    expect(regs.rate_cards?.field).toBe("valid_to");
    expect(regs.rate_cards?.lead_days).toEqual(expect.arrayContaining([30, 14, 7]));
    expect(regs.look_ahead?.field).toBe("constraint_due");
    expect(regs.look_ahead?.lead_days).toEqual(expect.arrayContaining([7, 3, 1, 0]));
    expect(regs.permits_hse).toBeTruthy();
  });
});
