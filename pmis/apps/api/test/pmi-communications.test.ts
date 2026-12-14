import { describe, expect, it } from "vitest";
import {
  engagementQuadrant, planCommunications, pmiCommunicationsSettings,
} from "../src/notifications/pmi-communications.rules";

const on = pmiCommunicationsSettings({ enabled: true, channels: ["in_app", "email"] });
const now = new Date("2026-12-14T10:00:00.000Z");
const stakeholders = [
  { id: "u1", group: "sponsor", influence: 5, interest: 5, channels: ["in_app"] },
  { id: "u2", group: "regulator", influence: 5, interest: 1, channels: ["in_app"], last_contact_at: "2026-12-13T10:00:00.000Z" },
  { id: "u3", group: "community", influence: 1, interest: 1, channels: ["in_app"], sent_today: 99 },
];

describe("PMI/PRINCE2 communications (12112, topic 11 + 9 notification side)", () => {
  it("is off by default and quadrants mirror portfolio-insight thresholds", () => {
    expect(pmiCommunicationsSettings(null).enabled).toBe(false);
    expect(engagementQuadrant(4, 4)).toBe("manage_closely");
    expect(engagementQuadrant(4, 0)).toBe("keep_satisfied");
    expect(engagementQuadrant(0, 4)).toBe("keep_informed");
    expect(engagementQuadrant(null, null)).toBe("monitor");
    const off = planCommunications(pmiCommunicationsSettings(null),
      { root_event_id: "e1", kind: "highlight", project_ref: "P1", period: "2026-12", source_ref: "report:1" },
      stakeholders, now);
    expect(off.problems).toContain("pmi_communications_disabled");
    expect(off.messages.every((m) => m.decision === "disabled")).toBe(true);
  });

  it("never messages twice for one root event, and escalation waits for its SLA", () => {
    const event = { root_event_id: "e1", kind: "checkpoint" as const, project_ref: "P1", period: "2026-12", source_ref: "report:cp1" };
    const first = planCommunications(on, event, stakeholders, now);
    const sent = first.messages.filter((m) => m.decision === "send").map((m) => m.dedupe_key);
    expect(sent.length).toBeGreaterThan(0);
    const again = planCommunications(on, { ...event, sent_keys: sent }, stakeholders, now);
    expect(again.messages.filter((m) => sent.includes(m.dedupe_key)).every((m) => m.decision === "duplicate_noop")).toBe(true);
    const early = planCommunications(on, { ...event, root_event_id: "e2", elapsed_hours: 2 }, stakeholders, now);
    expect(early.messages.some((m) => m.decision === "wait_sla")).toBe(true);
  });

  it("cadence, fatigue and ack: not-due and capped stakeholders are deferred, critical bypasses", () => {
    const plan = planCommunications(on,
      { root_event_id: "e3", kind: "highlight", project_ref: "P1", period: "2026-12", source_ref: "report:h1" },
      stakeholders, now);
    const byId = Object.fromEntries(plan.messages.map((m) => [m.stakeholder_id, m]));
    expect(byId.u1!.decision).toBe("send");
    expect(byId.u1!.ack_required).toBe(true);
    expect(byId.u2!.decision).toBe("not_due");
    expect(byId.u3!.decision).toBe("defer_fatigue");
    const critical = planCommunications(on,
      { root_event_id: "e4", kind: "exception", project_ref: "P1", period: "2026-12", source_ref: "report:x1", decision_ref: "decision:42", critical: true },
      stakeholders, now);
    expect(critical.messages.every((m) => m.decision === "send" && m.immediate)).toBe(true);
  });

  it("an exception message without a decision reference is refused", () => {
    const plan = planCommunications(on,
      { root_event_id: "e5", kind: "exception", project_ref: "P1", period: "2026-12", source_ref: "report:x2" },
      stakeholders, now);
    expect(plan.problems).toContain("decision_ref_required");
    expect(plan.messages.every((m) => m.decision === "disabled")).toBe(true);
  });
});
