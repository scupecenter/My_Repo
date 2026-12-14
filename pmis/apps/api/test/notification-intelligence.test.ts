import { describe, expect, it } from "vitest";
import {
  NOTIFICATION_INTELLIGENCE_DEFAULTS,
  fatigueState,
  priorityScore,
  scoreAndCollapse,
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
      .toEqual({ unread_today: 2, cap: 1, over_cap: true });
  });
});
