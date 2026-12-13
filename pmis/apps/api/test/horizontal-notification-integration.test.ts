import { describe, expect, it } from "vitest";
import {
  decideNotification,
  notificationPriorityScore,
  resolveNotificationIntelligenceSettings,
} from "../src/notifications/notification-intelligence";
import {
  connectorHealth,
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
