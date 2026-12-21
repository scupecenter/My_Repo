import { describe, expect, it } from "vitest";
import {
  NOTIFICATION_INTELLIGENCE_DEFAULTS,
  fatigueState,
  planConflictResolution,
  priorityScore,
  scoreAndCollapse,
  smartSendTime,
  withIntelligenceDefaults,
  type IntelligenceItem,
} from "../src/notifications/notification-intelligence";

const now = new Date("2026-12-14T12:00:00Z");
const item = (p: Partial<IntelligenceItem>): IntelligenceItem => ({
  id: "n1", kind: "mention", title: "Hello", link: "/tasks/1",
  created_at: "2026-12-14T11:00:00Z", read_at: null, ...p,
});

describe("notification intelligence (11730)", () => {
  it("is off by default and urgent kinds always bypass", () => {
    expect(NOTIFICATION_INTELLIGENCE_DEFAULTS.enabled).toBe(false);
    const s = priorityScore(item({ kind: "security_alert" }), NOTIFICATION_INTELLIGENCE_DEFAULTS, now);
    expect(s.score).toBe(100);
    expect(s.explain[0]).toContain("bypasses");
  });
  it("scores by kind weight, unread and age with every part named", () => {
    const s = priorityScore(item({ kind: "approval_due", created_at: "2026-12-13T10:00:00Z" }), NOTIFICATION_INTELLIGENCE_DEFAULTS, now);
    expect(s.score).toBe(95);
    expect(s.explain).toEqual(["kind approval_due weight 70", "unread +15", "unread over a day +10"]);
  });
  it("collapses exact repeats inside the window and orders urgent first", () => {
    const out = scoreAndCollapse([
      item({ id: "a", created_at: "2026-12-14T11:30:00Z" }),
      item({ id: "b", created_at: "2026-12-14T11:00:00Z" }),
      item({ id: "c", kind: "security_alert", title: "Alert", created_at: "2026-12-14T10:00:00Z" }),
      item({ id: "d", kind: "security_alert", title: "Alert", created_at: "2026-12-14T10:30:00Z" }),
    ], NOTIFICATION_INTELLIGENCE_DEFAULTS, now);
    expect(out.map((x) => x.id)).toEqual(["d", "c", "a"]);
    expect(out[2]!.collapsed_count).toBe(1);
    expect(out[2]!.explain.join(" ")).toContain("collapsed");
  });
  it("reports fatigue over the cap without counting bypass kinds", () => {
    const items = [
      item({ id: "1" }), item({ id: "2", title: "Other" }),
      item({ id: "3", kind: "security_alert", title: "Alert" }),
      item({ id: "4", title: "Read", read_at: "2026-12-14T11:30:00Z" }),
    ];
    expect(fatigueState(items, { ...NOTIFICATION_INTELLIGENCE_DEFAULTS, fatigue_cap_per_day: 1 }, now))
      .toEqual({ unread_today: 2, cap: 1, over_cap: true, role: null });
  });
  it("weighs recipient role and deadline with named parts (12086)", () => {
    const s = priorityScore(
      item({ kind: "approval_due", recipient_role: "admin", deadline_at: "2026-12-14T10:00:00Z" }),
      NOTIFICATION_INTELLIGENCE_DEFAULTS, now);
    expect(s.explain).toContain("role admin +5");
    expect(s.explain).toContain("deadline overdue +20");
    const soon = priorityScore(
      item({ kind: "mention", deadline_at: "2026-12-15T12:00:00Z" }), NOTIFICATION_INTELLIGENCE_DEFAULTS, now);
    expect(soon.explain.join(" ")).toContain("deadline within 72h");
  });
  it("applies a per-role fatigue cap override (12086)", () => {
    const items = [item({ id: "1" }), item({ id: "2", title: "Other" })];
    const settings = { ...NOTIFICATION_INTELLIGENCE_DEFAULTS, fatigue_cap_per_day: 50, fatigue_cap_by_role: { member: 1 } };
    expect(fatigueState(items, settings, now, "member")).toEqual({ unread_today: 2, cap: 1, over_cap: true, role: "member" });
    expect(fatigueState(items, settings, now, "admin").over_cap).toBe(false);
  });
  it("suggests a smart send time outside quiet hours, never for urgent (12086)", () => {
    const settings = { ...NOTIFICATION_INTELLIGENCE_DEFAULTS, smart_send_time_enabled: true };
    const night = new Date("2026-12-14T23:00:00Z");
    const out = smartSendTime(item({}), settings, night, false);
    expect(out.suggested_send_at).toBe("2026-12-15T07:00:00.000Z");
    expect(smartSendTime(item({ kind: "security_alert" }), settings, night, true).suggested_send_at).toBeNull();
    expect(smartSendTime(item({ deadline_at: "2026-12-15T01:00:00Z" }), settings, night, false).suggested_send_at).toBeNull();
    expect(smartSendTime(item({}), NOTIFICATION_INTELLIGENCE_DEFAULTS, night, false).explain[0]).toContain("off");
  });
  it("plans a conflict resolution field by field with no silent overwrite (12086)", () => {
    const settings = { ...NOTIFICATION_INTELLIGENCE_DEFAULTS, enabled: true, conflict_notify_owner: true };
    const plan = planConflictResolution({
      record_ref: "site:1", owner_user_id: "00000000-0000-0000-0000-000000000001",
      server_version: 3, base_version: 3,
      fields: [{ field: "name", choice: "mine" }, { field: "photo", choice: "merge", attachment: true }],
      recovered_fields: ["notes"],
    }, settings);
    expect(plan.ok).toBe(true);
    expect(plan.notify_owner).toBe(true);
    expect(plan.dedupe_key).toBe("conflict:site:1:3");
    expect(plan.explain.join(" ")).toContain("keep both");
    const moved = planConflictResolution({
      record_ref: "site:1", owner_user_id: "00000000-0000-0000-0000-000000000001",
      server_version: 4, base_version: 3, fields: [{ field: "name", choice: "theirs" }],
    }, settings);
    expect(moved.ok).toBe(false);
    expect(moved.unresolved).toContain("(server version moved)");
  });
  it("reads pre-12086 stored settings with new keys at defaults", () => {
    const s = withIntelligenceDefaults({ enabled: true, fatigue_cap_per_day: 9 });
    expect(s.enabled).toBe(true);
    expect(s.fatigue_cap_per_day).toBe(9);
    expect(s.smart_send_time_enabled).toBe(false);
    expect(s.conflict_notify_owner).toBe(false);
  });
});
