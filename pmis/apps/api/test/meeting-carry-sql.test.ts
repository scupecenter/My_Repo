import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { meetingCarryPutSchema } from "../src/meeting-carry/meeting-carry.schema";

/** Item 29 (contract 0.15.6021): checks of the migration text and the body schema that need no database. */
const sql = readFileSync(resolve(__dirname, "../../../db/sql/6021_recurrence_carry_over.sql"), "utf8");
const mirror = readFileSync(resolve(__dirname, "../prisma/migrations/6021_recurrence_carry_over/migration.sql"), "utf8");

describe("recurrence and carry-over (migration 6021)", () => {
  it("the Prisma copy is the same file as the db/sql mirror", () => {
    expect(mirror).toBe(sql);
  });
  it("the switch is off by default and the function has no EXECUTE grant to the app role", () => {
    expect(sql).toMatch(/'meetings\.carry_over'[^;]*"enabled": false/);
    expect(sql).not.toMatch(/GRANT\s+EXECUTE\s+ON\s+FUNCTION\s+(public\.)?meeting_carry_actions/i);
  });
  it("the carry copies only open rows, once per source row, through the register's own save", () => {
    expect(sql).toMatch(/reg_save_record/);
    expect(sql).toMatch(/reg_require_grant\('meetings'/);
    expect(sql).toMatch(/carried_from/);
  });
  it("the schedule job records the previous occurrence", () => {
    expect(sql).toMatch(/recurrence_of_entity_id/);
    expect(sql).toMatch(/pm_schedule_mark_generated/);
  });
});

describe("PUT /settings/meeting-carry-over body", () => {
  it("needs a boolean and a reason of 3 characters or more, and refuses other keys", () => {
    expect(meetingCarryPutSchema.safeParse({ enabled: true, reason: "Weekly carry" }).success).toBe(true);
    expect(meetingCarryPutSchema.safeParse({ enabled: true, reason: "ab" }).success).toBe(false);
    expect(meetingCarryPutSchema.safeParse({ enabled: "yes", reason: "Weekly carry" }).success).toBe(false);
    expect(meetingCarryPutSchema.safeParse({ enabled: true, reason: "Weekly carry", x: 1 }).success).toBe(false);
  });
});

const sql9653 = readFileSync(resolve(__dirname, "../../../db/sql/9653_meeting_carry_global_idempotency.sql"), "utf8");
const mirror9653 = readFileSync(resolve(__dirname, "../prisma/migrations/9653_meeting_carry_global_idempotency/migration.sql"), "utf8");

describe("carry once, anywhere (migration 9653)", () => {
  it("the Prisma copy is the same file as the db/sql mirror", () => {
    expect(mirror9653).toBe(sql9653);
  });
  it("patches meeting_carry_actions in place, once, with the global skip, and adds no grant", () => {
    expect(sql9653).toMatch(/pg_get_functiondef\('public\.meeting_carry_actions\(uuid\)'/);
    expect(sql9653).toMatch(/position\(wide IN def\) > 0 THEN RETURN/);
    expect(sql9653).toMatch(/the carry-once anchor was not found/);
    expect(sql9653).toMatch(/FROM public\.register_records x, jsonb_array_elements/);
    expect(sql9653).not.toMatch(/GRANT/i);
  });
});
