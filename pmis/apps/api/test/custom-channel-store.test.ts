import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/** Admin-defined channels ride the one channel store (outbound_channels, migration 4038): no second table. */
const root = join(__dirname, "..", "..", "..");
const mig = readFileSync(join(__dirname, "..", "prisma", "migrations", "4038_notification_channels", "migration.sql"), "utf8");
const mirror = readFileSync(join(root, "db", "sql", "4038_notification_channels.sql"), "utf8");

describe("admin-defined channel store", () => {
  it("migration and mirror are identical", () => {
    expect(mig).toBe(mirror);
  });
  it("a custom channel is added from settings, created off, secret sealed", () => {
    expect(mig).toContain("admin_add_custom_channel");
    expect(mig).toContain("'^custom_[a-z][a-z0-9_]{1,39}$'");
    expect(mig).toContain("VALUES (k, false, 'custom'");
    expect(mig).toContain("definition jsonb");
  });
});
