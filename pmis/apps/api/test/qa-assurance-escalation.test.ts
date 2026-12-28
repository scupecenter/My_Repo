import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_QA_ESCALATION, qaEscalationKey, qaEscalationSettings, qaEscalationVerdict,
} from "../src/registers/qa-escalation.rules";

/** Gap 6 acceptance (999713, folded from duplicate #4445 into survivor
 * #4448): critical NCR/Snag -> CWO -> QA_ASSURANCE. */
const root = join(__dirname, "..", "..", "..");
const read = (p: string) => readFileSync(join(root, p), "utf8");

describe("QA_ASSURANCE escalation rules (999713)", () => {
  const ON = { ...DEFAULT_QA_ESCALATION, enabled: true };
  it("critical NCR and Snag escalate to QA_ASSURANCE with a Corrective Work Order", () => {
    for (const record_type of ["ncr", "snag"]) {
      expect(qaEscalationVerdict(ON,
        { record_type, severity: "Critical", status: "Open" }))
        .toMatchObject({ escalate: true, role: "QA_ASSURANCE",
          create_corrective_work_order: true, can_execute: false });
    }
    expect(qaEscalationVerdict(ON,
      { record_type: "ncr", severity: "critical" }).reason).toBe("critical_ncr");
  });

  it("non-critical, closed, non-NCR/Snag and disabled never escalate", () => {
    for (const severity of ["Major", "Minor", "High", "", null]) {
      expect(qaEscalationVerdict(ON,
        { record_type: "ncr", severity }).escalate).toBe(false);
    }
    expect(qaEscalationVerdict(ON,
      { record_type: "ncr", severity: "Critical", status: "Verified" }).reason).toBe("closed");
    expect(qaEscalationVerdict(ON,
      { record_type: "qc", severity: "Critical" }).reason).toBe("not_ncr_or_snag");
    expect(qaEscalationVerdict({ ...DEFAULT_QA_ESCALATION, enabled: false },
      { record_type: "snag", severity: "Critical" }).reason).toBe("disabled");
  });

  it("settings merge over safe defaults and can_execute can never widen", () => {
    expect(DEFAULT_QA_ESCALATION.enabled).toBe(false);
    expect(qaEscalationSettings(undefined)).toEqual(DEFAULT_QA_ESCALATION);
    expect(qaEscalationSettings({}).enabled).toBe(false);
    expect(qaEscalationSettings({ enabled: "true" }).enabled).toBe(false);
    expect(qaEscalationSettings({ can_execute: true, escalate_role: "QA_ASSURANCE" }).can_execute)
      .toBe(false);
    expect(qaEscalationSettings({ critical_severities: ["critical", "major"] }).critical_severities)
      .toEqual(["critical", "major"]);
    expect(qaEscalationKey("abc")).toBe("qa-escalation:quality:abc");
  });

  it("migration mirror is byte-identical and wires door, fold, Outbox, holders", () => {
    const mig = read("apps/api/prisma/migrations/999713_qa_corrective_escalation/migration.sql");
    expect(read("db/sql/999713_qa_corrective_escalation.sql")).toBe(mig);
    for (const name of [
      "governance.qa_escalation", "qa_escalate_record", "qa_corrective_on_register_change",
      "qa_role_holders", "QA_ASSURANCE", "PROJECT_ASSURANCE", "QUALITY_MANAGER",
      "corrective_work_orders", "qa_source_key", "corrective_work_order_id",
      "qa_escalation_state", "qa_corrective_escalated", "notify_emit",
      "steering_submissions", "'can_execute', false",
    ]) expect(mig).toContain(name);
    // non-critical / closed refusals are in the door itself
    expect(mig).toContain("'not_critical'");
    expect(mig).toContain("'closed'");
    // shipped OFF (item 19) in seed, registry default and code defaults
    expect(mig).not.toContain('"enabled": true');
    expect(mig).toContain('"enabled": false');
    expect(mig).toContain("'enabled', false");
    expect(mig).toContain("coalesce(cfg ->> 'enabled', 'false') <> 'true'");
    // one canonical Outbox dedupe: occurrence_key is the key
    expect(mig).toContain("'occurrence_key', dedupe");
    expect(mig).toContain("automation_emit_event('quality', 'qa_critical_violation', subj, dedupe)");
    expect(mig).toContain("qa_corrective_outbox_failed");
    // fail-closed settings parse (item 19): only the JSON boolean true
    // enables; a string like "yes" never enables and a malformed value
    // never throws inside the approval transaction.
    expect(mig).toContain("(v -> 'enabled') = 'true'::jsonb");
    expect(mig).not.toContain("(v ->> 'enabled')::boolean");
    expect(mig).not.toContain("(v ->> 'create_corrective_work_order')::boolean");
    // concurrency idempotency: one advisory lock per quality entity
    // serializes the marker check-then-write chain.
    expect(mig).toContain("pg_advisory_xact_lock(hashtextextended(dedupe, 0))");
    // a missing Outbox door and a failed notify are audited, never silent
    expect(mig).toContain("automation_emit_event missing");
    expect(mig).toContain("'qa_notify_error', notify_error");
    // no parallel register/table/committee and no baseline write
    expect(mig).not.toMatch(/CREATE TABLE/i);
    expect(mig).not.toMatch(/UPDATE public\.baseline|INSERT INTO public\.baseline/);
  });

  it("OpenAPI documents the qa_escalation response member", () => {
    const api = read("contracts/openapi.yaml");
    expect(api).toContain("qa_escalation:");
    expect(api).toContain("0.15.999713");
  });

  it("raise-NCR API path calls the escalation door", () => {
    const svc = read("apps/api/src/registers/registers.service.ts");
    expect(svc).toContain("qa_escalate_record");
    expect(svc).toContain("qa_escalation: escalation");
  });
});
