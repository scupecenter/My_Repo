import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const dir = join(__dirname, "..", "prisma", "migrations");
const mig = readFileSync(join(dir, "0847_photo_checkpoint_blocking", "migration.sql"), "utf8");
const marker = "WHERE s.task_id = p_task AND s.status::text IN ('missing', 'rejected') AND coalesce(v.is_mandatory, dt.is_mandatory)";

describe("N-100 photo checkpoint blocking migration", () => {
  it("patches an anchor that exists in the live definitions", () => {
    expect(readFileSync(join(dir, "0056_p6_documents_snags", "migration.sql"), "utf8")).toContain(marker);
    expect(readFileSync(join(dir, "0073_historical_load_waiver", "migration.sql"), "utf8")).toContain(marker);
    expect(mig).toContain(marker.replace(/'/g, "''")); // the DO block holds the anchor SQL-escaped
  });
  it("is idempotent, additive and mirrored byte for byte", () => {
    expect(mig).toContain("position('doc_photo_block_unmet' IN def) = 0");
    expect(mig).not.toMatch(/DROP |DELETE FROM|TRUNCATE/i);
    expect(readFileSync(join(__dirname, "..", "..", "..", "db", "sql", "847_photo_checkpoint_blocking.sql"), "utf8")).toBe(mig);
  });
});
