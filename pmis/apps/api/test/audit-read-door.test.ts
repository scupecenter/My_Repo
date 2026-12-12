import { describe, expect, it } from "vitest";
import { Prisma } from "../src/generated/prisma/client";
import { AUDIT_CATALOGUE, auditTaskStateHistoryCte, taskStateKind } from "../src/logs/audit-read";

/**
 * The audit read door (logs/audit-read.ts): one catalogue of the write
 * door, its domain wrappers and the read doors, and the task
 * state-history CTE insights composes instead of querying audit_log.
 */
describe("audit read door", () => {
  it("registers one write door, its wrappers and the read doors", () => {
    expect(AUDIT_CATALOGUE.writeDoor).toBe("log_audit_write");
    expect(AUDIT_CATALOGUE.domainWrappers).toContain("wf_audit");
    expect(AUDIT_CATALOGUE.readDoors).toEqual(["log_audit_read", "log_audit_count", "auditTaskStateHistoryCte"]);
    expect(AUDIT_CATALOGUE.payload.after).toContain("after.state");
  });

  it("maps task states to visit levels, unknown states to other", () => {
    expect(taskStateKind("open")).toBe("entry");
    expect(taskStateKind("rejected")).toBe("entry");
    expect(taskStateKind("in_review")).toBe("review");
    expect(taskStateKind("in_approval")).toBe("approve");
    expect(taskStateKind("approved")).toBe("other");
    expect(taskStateKind(null)).toBe("other");
  });

  it("the history CTE reads the task audit rows with the catalogue mapping", () => {
    const frag = auditTaskStateHistoryCte(Prisma.sql`'task-1'::text`);
    const text = (frag as unknown as { strings: string[] }).strings.join("?");
    expect(text).toContain("FROM audit_log al");
    expect(text).toContain("al.entity_type = 'task'");
    expect(text).toContain("WHEN 'in_approval' THEN 'approve'");
    expect(text).toContain("ELSE 'other' END AS kind");
  });
});
