import { Client as PgClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { superDb } from "./helpers";

/** Migration 4170: warranty_dlp / end_date is in the default expiry radar when the register exists. */
/** Migration 1236: warranty_dlp / end_date is in the default expiry radar when the register exists. */
let db: PgClient;
beforeAll(async () => {
  db = await superDb();
});
afterAll(async () => {
  await db.end();
});

describe("expiry radar seed: warranty and DLP (4170)", () => {
  it("has the entry with its field and lead times, and keeps the older registers", async () => {
    const r = await db.query<{ v: { registers: Record<string, { field: string; lead_days: number[] }> } }>("SELECT value AS v FROM settings WHERE key = 'expiry.radar'");
    const regs = r.rows[0]!.v.registers;
    expect(regs.warranty_dlp?.field).toBe("end_date"); // the register migration (1136) already seeds 60, 30, 7; 4170 only adds 90, 30, 7 when the entry is missing
describe("expiry radar seed: warranty and DLP (1236)", () => {
    expect(regs.warranty_dlp?.field).toBe("end_date"); // the register migration (1136) already seeds 60, 30, 7; 1236 only adds 90, 30, 7 when the entry is missing
    expect(regs.warranty_dlp?.lead_days).toEqual(expect.arrayContaining([30, 7]));
    expect(regs.permits_hse).toBeTruthy();
  });
});
