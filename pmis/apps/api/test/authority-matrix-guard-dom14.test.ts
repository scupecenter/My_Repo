import type { Client as PgClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { makeAdmin, superDb } from "./helpers";

/**
 * DOM-14 (depends DOM-01): system:NOPE is refused naming the row on
 * the settings write itself, duplicate kinds and amount-without-
 * currency are refused, and the door returns per-row active approver
 * counts plus the live role catalogue.
 */
let db: PgClient;
beforeAll(async () => { db = await superDb(); await makeAdmin(db); });
afterAll(async () => { await db.end(); });

const matrix = (rows: unknown[]) => JSON.stringify({ enabled: true, rows });
const row = (kind: string, approver: string[], extra: Record<string, unknown> = {}) => ({
  kind, approver_roles: approver, recommender_roles: [], notify_roles: [],
  max_amount: null, currency: null, max_schedule_days: null,
  tolerance_pct: 0, always_committee: false, ...extra,
});

describe("DOM-14 authority matrix guard", () => {
  it("unknown role refused naming the row; door counts active users", async () => {
    await db.query("BEGIN");
    try {
      const save = (v: string) => db.query(
        `INSERT INTO public.settings (key, value, updated_at)
         VALUES ('governance.authority_matrix', $1::jsonb, now())
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`, [v]);
      await db.query("SAVEPOINT nope");
      await expect(save(matrix([row("change", ["system:NOPE"])])))
        .rejects.toThrow(/row change: unknown role system:NOPE/);
      await db.query("ROLLBACK TO SAVEPOINT nope");
      await db.query("SAVEPOINT dup");
      await expect(save(matrix([row("change", ["committee:chair"]), row("change", ["committee:chair"])])))
        .rejects.toThrow(/duplicate kind/);
      await db.query("ROLLBACK TO SAVEPOINT dup");
      await db.query("SAVEPOINT cur");
      await expect(save(matrix([row("change", ["committee:chair"], { max_amount: 900 })])))
        .rejects.toThrow(/max_amount needs a three-letter currency/);
      await db.query("ROLLBACK TO SAVEPOINT cur");
      await save(matrix([row("change", ["committee:chair"], { max_amount: 900, currency: "LYD" })]));
      const door = (await db.query("SELECT authority_matrix_json() AS j")).rows[0].j;
      expect(door.rows).toHaveLength(1);
      expect(door.rows[0]).toHaveProperty("approver_active_users");
      expect(door.rows[0].role_active_users).toHaveProperty("committee:chair");
      expect(door.roles.some((r: { value: string }) => r.value === "committee:chair")).toBe(true);
      expect(door.roles.every((r: { active_users: unknown }) => typeof r.active_users === "number")).toBe(true);
    } finally {
      await db.query("ROLLBACK");
    }
  });
});
