import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  OM_AI_CAN_EXECUTE, OM_OPERATIONS_SEED, dispatchErrors, nextPmDue,
  alarmPriority, omOperationsSettings, pauseErrors, pausedSeconds, pmDueGeneratable, slaVerdict,
} from "../src/om/om-operations.rules";

const on = { ...OM_OPERATIONS_SEED, enabled: true };
const opened = "2026-12-26T00:00:00.000Z";

describe("O&M operations (999724, carrier 5/8)", () => {
  it("is off by default and AI can_execute is hard false", () => {
    expect(OM_OPERATIONS_SEED.enabled).toBe(false);
    expect(OM_AI_CAN_EXECUTE).toBe(false);
    expect(omOperationsSettings(null).enabled).toBe(false);
    expect(omOperationsSettings({ enabled: "yes" }).enabled).toBe(false);
  });

  it("SLA P1 response/resolution deadlines come from Settings minutes", () => {
    const v = slaVerdict(on, {
      priority: "P1", opened_at: opened, first_response_at: null, resolved_at: null,
      pauses: [], now: "2026-12-26T00:10:00.000Z",
    });
    expect(v.response_due_at).toBe("2026-12-26T00:30:00.000Z");
    expect(v.resolution_due_at).toBe("2026-12-26T04:00:00.000Z");
    expect(v.response_state).toBe("WITHIN");
    expect(v.breached).toBe(false);
  });

  it("BREACHED when effective time passes target; AT_RISK at the threshold", () => {
    const risk = slaVerdict(on, {
      priority: "P2", opened_at: opened, first_response_at: null, resolved_at: null,
      pauses: [], now: "2026-12-26T00:48:00.000Z",
    });
    expect(risk.response_state).toBe("AT_RISK");
    const late = slaVerdict(on, {
      priority: "P2", opened_at: opened, first_response_at: null, resolved_at: null,
      pauses: [], now: "2026-12-26T01:01:00.000Z",
    });
    expect(late.response_state).toBe("BREACHED");
    expect(late.breached).toBe(true);
  });

  it("documented paused time shifts deadlines and never counts as breach time", () => {
    const pauses = [{
      paused_at: "2026-12-26T00:10:00.000Z", resumed_at: "2026-12-26T01:10:00.000Z",
      reason_code: "waiting_parts", note: "spare card ordered, ETA documented",
    }];
    expect(pausedSeconds(pauses, "2026-12-26T02:00:00.000Z")).toBe(3600);
    const v = slaVerdict(on, {
      priority: "P1", opened_at: opened, first_response_at: "2026-12-26T01:20:00.000Z",
      resolved_at: null, pauses, now: "2026-12-26T01:20:00.000Z",
    });
    // 80 wall minutes - 60 paused = 20 effective <= 30 target.
    expect(v.response_state).toBe("MET");
    expect(v.response_due_at).toBe("2026-12-26T01:30:00.000Z");
  });

  it("negative: undocumented pause is refused (bad reason, thin note)", () => {
    expect(pauseErrors(on, "whatever", "a long enough documented note")).toContain("pause_reason_not_allowed");
    expect(pauseErrors(on, "waiting_parts", "short")).toContain("pause_note_required");
    expect(pauseErrors(on, "waiting_parts", "spare card ordered, ETA documented")).toEqual([]);
  });

  it("negative: dispatch blocked by missing/expired skill, safety and runbook ack", () => {
    const base = {
      required_skills: ["fiber_splice"], safety_checks: ["height_work"],
      runbook_ref: "rb-fiber-1", runbook_acknowledged: false,
      credentials: [{ code: "fiber_splice", kind: "skill" as const, expires_at: "2026-01-01T00:00:00.000Z" }],
      now: opened,
    };
    const e = dispatchErrors(on, base);
    expect(e).toContain("skill_missing:fiber_splice");
    expect(e).toContain("safety_cert_missing_or_expired");
    expect(e).toContain("runbook_not_acknowledged");
    const ok = dispatchErrors(on, {
      ...base, runbook_acknowledged: true,
      credentials: [
        { code: "fiber_splice", kind: "skill", expires_at: "2027-01-01T00:00:00.000Z" },
        { code: "height_safety", kind: "safety", expires_at: null },
      ],
    });
    expect(ok).toEqual([]);
  });

  it("PM first due is kept, cadence advances from the due, lead window gates generation", () => {
    expect(nextPmDue("2027-01-01T00:00:00.000Z", 90)).toBe("2027-04-01T00:00:00.000Z");
    expect(pmDueGeneratable(on, "2027-01-08T00:00:00.000Z", "2027-01-01T00:00:00.000Z")).toBe(true);
    expect(pmDueGeneratable(on, "2027-01-20T00:00:00.000Z", "2027-01-01T00:00:00.000Z")).toBe(false);
  });

  it("settings cannot make resolution tighter than response", () => {
    const s = omOperationsSettings({ response_minutes: { P1: 600 }, resolution_minutes: { P1: 60 } });
    expect(s.resolution_minutes.P1).toBe(600);
  });

  it("migration: FORCE RLS doors, Outbox BREACHED, no tenant column, mirror identical", () => {
    const sql = readFileSync(join(__dirname, "../prisma/migrations/202701021346_om_operations/migration.sql"), "utf8");
    const mirror = readFileSync(join(__dirname, "../../../db/sql/202701021346_om_operations.sql"), "utf8");
    expect(mirror).toBe(sql);
    expect(sql).toContain("FORCE ROW LEVEL SECURITY");
    expect(sql).toContain("automation_event_outbox");
    expect(sql).toContain("sla_breached");
    expect(sql).toContain("corrective_work_orders");
    expect(sql).not.toContain("tenant_id");
    expect(sql).not.toContain("DROP TRIGGER");
    expect(sql).toContain("'can_execute', false");
  });

  it("AUTO-09 severity priority defaults and stored override", () => {
    expect(alarmPriority("critical")).toBe("P1");
    expect(alarmPriority("low")).toBe("P4");
    expect(alarmPriority("high", { high: "P1" })).toBe("P1");
    expect(alarmPriority("unknown")).toBe("P3");
  });

  it("AUTO-08/09 migration 12840: jobs seeded, doors wired, mirror identical", () => {
    const sql = readFileSync(join(__dirname, "../prisma/migrations/202701021342_om_auto_loops/migration.sql"), "utf8");
    const mirror = readFileSync(join(__dirname, "../../../db/sql/202701021342_om_auto_loops.sql"), "utf8");
    expect(mirror).toBe(sql);
    for (const code of ["om_sla", "om_pm_generate", "om_permits_expiry", "om_telemetry"]) {
      expect(sql).toContain(`'${code}'`);
    }
    expect(sql).toContain("om_ops_pm_generate_due()");
    expect(sql).toContain("om_ticket_from_alarm");
    expect(sql).toContain("sla_at_risk");
    expect(sql).toContain("alarm_restored");
    expect(sql).toContain("severity_priority");
    expect(sql).not.toContain("pg_get_functiondef");
    expect(sql).not.toContain("pmis_definer");
    const jobs = readFileSync(join(__dirname, "../src/jobs/jobs.service.ts"), "utf8");
    expect(jobs).toContain("runOmSlaTick");
    expect(jobs).toContain("om_ops_pm_generate_due()");
    expect(jobs).toContain("om_telemetry_hourly_tick()");
    expect(jobs).toContain("om_permits_daily_tick()");
  });

  it("REL-04/06/13 tail 12890: activation gate, critical event, register migration", () => {
    const sql = readFileSync(join(__dirname, "../prisma/migrations/202701021343_om_rel_tail/migration.sql"), "utf8");
    const mirror = readFileSync(join(__dirname, "../../../db/sql/202701021343_om_rel_tail.sql"), "utf8");
    expect(mirror).toBe(sql);
    expect(sql).toContain("om_ptw_activation_guard");
    expect(sql).toContain("break_glass_approved_by");
    expect(sql).toContain("alarm_critical");
    expect(sql).toContain("om-alarm-critical-work-order");
    expect(sql).toContain("om-tickets-register:");
    expect(sql).toContain("om_ptw_expiry_sweep");
    expect(sql).not.toContain("pg_get_functiondef");
    expect(sql).not.toContain("pmis_definer");
    const ui = readFileSync(join(__dirname, "../../web/src/pages/OmOperations.tsx"), "utf8");
    expect(ui).toContain("StandardTable");
    expect(ui).toContain("break_glass_approved_by");
    const registry = readFileSync(join(__dirname, "../src/jobs/event-coverage-registry.ts"), "utf8");
    expect(registry).toContain("alarm_critical");
    expect(registry).toContain("sla_at_risk");
  });
});
