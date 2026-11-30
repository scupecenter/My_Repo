import { Client as PgClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { superDb } from "./helpers";

/** Migration 1236: warranty_dlp / end_date is in the default expiry radar when the register exists. */
let db: PgClient;
beforeAll(async () => {
  db = await superDb();
});
afterAll(async () => {
  await db.end();
});

describe("expiry radar seed: warranty and DLP (1236)", () => {
  it("has the entry with its field and lead times, and keeps the older registers", async () => {
    const r = await db.query<{ v: { registers: Record<string, { field: string; lead_days: number[] }> } }>("SELECT value AS v FROM settings WHERE key = 'expiry.radar'");
    const regs = r.rows[0]!.v.registers;
    expect(regs.warranty_dlp).toEqual({ field: "end_date", lead_days: [90, 30, 7] });
    expect(regs.permits_hse).toBeTruthy();
  });
});
