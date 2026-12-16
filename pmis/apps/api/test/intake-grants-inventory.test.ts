import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/** Intake tables: who may touch them. Text checks, no database. The API reaches intake_forms and intake_submissions only through the 730 doors. */
const grants = readFileSync(resolve(__dirname, "../../../db/sql/app_grants.sql"), "utf8");
const service = readFileSync(resolve(__dirname, "../src/intake/intake.service.ts"), "utf8");
const lines = grants.split("\n").filter((l) => !l.trim().startsWith("--"));

describe("intake tables grants", () => {
  it("pmis_app holds no privilege on intake_forms and intake_submissions", () => {
    expect(lines.some((l) => /^REVOKE ALL ON intake_forms, intake_submissions FROM sham_app, pmis_app;/.test(l))).toBe(true);
  });
  it("the API service names neither table in any statement, only the doors", () => {
    const code = service.split("\n").filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).join("\n");
    expect(code).not.toMatch(/\b(FROM|INTO|UPDATE|JOIN)\s+intake_(forms|submissions)\b/i);
    for (const door of ["intake_forms_json", "intake_submissions_json", "intake_form_save", "intake_form_delete", "intake_form_peek", "intake_quota_wait", "intake_submission_log"]) {
      expect(code).toContain(door);
    }
  });
});
