import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/** Migration 4134 (gap 17): the notification context line. Source-text checks, no database. */
const root = resolve(__dirname, "../../..");
const mig = readFileSync(resolve(root, "apps/api/prisma/migrations/4134_notification_context/migration.sql"), "utf8");
const mirror = readFileSync(resolve(root, "db/sql/4134_notification_context.sql"), "utf8");
const svc = readFileSync(resolve(root, "apps/api/src/notifications/notifications.service.ts"), "utf8");

describe("notification context line (4134)", () => {
  it("the mirror is byte-identical", () => expect(mirror).toBe(mig));
  it("is additive and off by default", () => {
    expect(mig).not.toMatch(/CREATE TABLE|ALTER TABLE|ADD COLUMN/);
    expect(mig).toContain('"notification_context": {"line": false}');
  });
  it("the list reads the switch and adds context only when it is on", () => {
    expect(svc).toContain("notification_context_on()");
    expect(svc).toContain("if (!on[0]?.on || page.length === 0) return null;");
  });
});
