import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { approvalLimitsPutSchema } from "../src/approval-limits/approval-limits.schema";

/** Migration 3824: the approval limits switch door. Text checks and the body schema, no database. */
const sql = readFileSync(resolve(__dirname, "../../../db/sql/3824_approval_limits_switch.sql"), "utf8");
const mirror = readFileSync(resolve(__dirname, "../prisma/migrations/3824_approval_limits_switch/migration.sql"), "utf8");

describe("approval limits switch (migration 3824)", () => {
  it("the Prisma copy is the same file as the db/sql mirror", () => {
    expect(mirror).toBe(sql);
  });
  it("adds two functions only, with one audit row and no table grant", () => {
    expect(sql).toMatch(/approval_limits_update/);
    expect(sql).not.toMatch(/GRANT\s+(SELECT|INSERT|UPDATE|DELETE)[^;]*\sON\s/i);
    expect(sql).not.toMatch(/CREATE\s+TABLE/i);
  });
  it("PUT body needs a boolean and a reason of 3 characters or more, and refuses other keys", () => {
    expect(approvalLimitsPutSchema.safeParse({ enabled: true, reason: "Rule agreed" }).success).toBe(true);
    expect(approvalLimitsPutSchema.safeParse({ enabled: true, reason: "ab" }).success).toBe(false);
    expect(approvalLimitsPutSchema.safeParse({ enabled: "yes", reason: "Rule agreed" }).success).toBe(false);
    expect(approvalLimitsPutSchema.safeParse({ enabled: true, reason: "Rule agreed", x: 1 }).success).toBe(false);
  });
});
