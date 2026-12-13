import { describe, expect, it } from "vitest";
import {
  collapseNotifications,
  decideNotification,
  notificationPriorityScore,
  resolveNotificationIntelligenceSettings,
} from "../src/notifications/notification-intelligence";
import {
  connectorHealth,
  deadLetterReplayPlan,
  integrationHubHealth,
  resolveIntegrationHubMonitoringSettings,
} from "../src/integrations/integration-hub-monitoring";

/**
 * Horizontal points in this carrier: notification intelligence (priority +
 * fatigue; grouping, quiet hours, digest timing and escalation stay with
 * their owners) and integration hub monitoring (one health rollup; delivery
 * and retry stay with the outbound engine). Unit tests only, no database.
 */
describe("notification intelligence", () => {
  it("is inert while off: every notice is immediate, as before", () => {
    expect(decideNotification(null, { kind: "task_due", receivedInWindow: 999 }).decision).toBe("immediate");
    expect(resolveNotificationIntelligenceSettings(null).enabled).toBe(false);
  });

  it("scores urgency, deadline and holder, capped at 100", () => {
    const s = resolveNotificationIntelligenceSettings({ enabled: true });
    expect(notificationPriorityScore(s, { kind: "x" })).toBe(0);
    expect(notificationPriorityScore(s, { kind: "x", urgency: 3, deadlineDue: true, recipientIsHolder: true })).toBe(90);
    expect(notificationPriorityScore(s, { kind: "x", urgency: 99 })).toBe(45);
  });

  it("mandatory kinds and high scores are never held; low scores join the digest", () => {
    const on = { enabled: true, mandatoryKinds: ["security_alert"], fatigueBudget: 1 };
    expect(decideNotification(on, { kind: "security_alert", receivedInWindow: 50 }).decision).toBe("immediate");
    expect(decideNotification(on, { kind: "task_due", urgency: 3, deadlineDue: true, receivedInWindow: 50 }).decision).toBe("immediate");
    expect(decideNotification(on, { kind: "digest_item" }).decision).toBe("digest");
  });

  it("suppresses exact duplicates inside the window and defers by fatigue after it", () => {
    const on = { enabled: true, fatigueBudget: 2, duplicateWindowMinutes: 15 };
    const signal = { kind: "task_due", urgency: 2, recipientIsHolder: true };
    expect(decideNotification(on, { ...signal, minutesSinceIdentical: 5 }).decision).toBe("duplicate_suppressed");
    expect(decideNotification(on, { ...signal, minutesSinceIdentical: 20, receivedInWindow: 2 }).decision).toBe("fatigue_deferred");
    expect(decideNotification(on, { ...signal, minutesSinceIdentical: 20, receivedInWindow: 1 }).decision).toBe("immediate");
  });

  it("clamps stored settings into safe ranges", () => {
    const s = resolveNotificationIntelligenceSettings({ fatigueBudget: 0, digestScore: 90, immediateScore: 10 });
    expect(s.fatigueBudget).toBe(1);
    expect(s.immediateScore).toBeGreaterThanOrEqual(s.digestScore);
  });
});

describe("integration hub monitoring", () => {
  const healthy = { key: "erp", attempts: 100, successes: 100, consecutiveFailures: 0 };

  it("is inert while off and idle with no attempts", () => {
    expect(connectorHealth(null, healthy).state).toBe("idle");
    expect(connectorHealth({ enabled: true }, { ...healthy, attempts: 0, successes: 0 }).state).toBe("idle");
  });

  it("derives healthy, degraded and down from failures, rate, lag and dead letters", () => {
    const on = { enabled: true };
    expect(connectorHealth(on, healthy).state).toBe("healthy");
    expect(connectorHealth(on, { ...healthy, consecutiveFailures: 3 }).state).toBe("degraded");
    expect(connectorHealth(on, { ...healthy, consecutiveFailures: 10 }).state).toBe("down");
    expect(connectorHealth(on, { ...healthy, successes: 40 }).state).toBe("down");
    expect(connectorHealth(on, { ...healthy, queueLagMinutes: 45 }).state).toBe("degraded");
    expect(connectorHealth(on, { ...healthy, deadLetters: 2, consecutiveFailures: 1 }).state).toBe("down");
    expect(connectorHealth(on, { ...healthy, attempts: 2, successes: 0 }).state).toBe("healthy");
  });

  it("alerts once per cooldown and rolls the hub up to the worst connector", () => {
    const on = { enabled: true, alertCooldownMinutes: 240 };
    const down = { key: "jira", attempts: 50, successes: 0, consecutiveFailures: 20 };
    expect(connectorHealth(on, down).alertDue).toBe(true);
    expect(connectorHealth(on, { ...down, minutesSinceLastAlert: 10 }).alertDue).toBe(false);
    expect(connectorHealth(on, { ...down, minutesSinceLastAlert: 300 }).alertDue).toBe(true);
    const hub = integrationHubHealth(on, [healthy, down]);
    expect(hub.state).toBe("down");
    expect(hub.alertsDue).toEqual(["jira"]);
    expect(resolveIntegrationHubMonitoringSettings({ downSuccessRate: 90, degradedSuccessRate: 10 }).degradedSuccessRate).toBe(90);
  });
});

describe("horizontal completion: explain, smart send time, collapse, replay", () => {
  it("explains why and defers digest/fatigue by the smart send time", () => {
    const on = { enabled: true, digestDelayMinutes: 45, fatigueDeferMinutes: 90, fatigueBudget: 1 };
    const digest = decideNotification(on, { kind: "digest_item" });
    expect(digest.deferMinutes).toBe(45);
    expect(digest.explanation).toContain("Score");
    const fatigue = decideNotification(on, { kind: "task_due", urgency: 2, recipientIsHolder: true, receivedInWindow: 5 });
    expect(fatigue.decision).toBe("fatigue_deferred");
    expect(fatigue.deferMinutes).toBe(90);
    expect(decideNotification(null, { kind: "x" }).deferMinutes).toBe(0);
  });
  it("collapses identical notices only while on", () => {
    const notices = [
      { key: "task_due:1", signal: { kind: "task_due" } },
      { key: "task_due:1", signal: { kind: "task_due" } },
      { key: "task_due:2", signal: { kind: "task_due" } },
    ];
    expect(collapseNotifications({ enabled: true }, notices).map((n) => n.count)).toEqual([2, 1]);
    expect(collapseNotifications(null, notices)).toHaveLength(3);
  });
  it("replays dead letters with stable idempotency keys and holds the rest by name", () => {
    const items = [
      { id: "a", connectorKey: "erp", attempts: 1 },
      { id: "b", connectorKey: "erp", attempts: 9 },
      { id: "c", connectorKey: "jira", attempts: 0 },
      { id: "d", connectorKey: "erp", attempts: 0 },
    ];
    const plan = deadLetterReplayPlan({ enabled: true, disabledConnectorKeys: ["jira"], replayBatchSize: 1 }, items);
    expect(plan.replay).toEqual([{ id: "a", connectorKey: "erp", idempotencyKey: "hub-replay:erp:a" }]);
    expect(plan.held.map((h) => h.id)).toEqual(["b", "c", "d"]);
    expect(deadLetterReplayPlan(null, items).replay).toEqual([]);
    expect(connectorHealth({ enabled: true, disabledConnectorKeys: ["erp"] }, { key: "erp", attempts: 10, successes: 0, consecutiveFailures: 20 }).state).toBe("idle");
  });
});
