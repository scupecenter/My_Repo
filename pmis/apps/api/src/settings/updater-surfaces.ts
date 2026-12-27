/**
 * Package 34 point 9 surfaces: a read-only Mobile summary and a Report
 * Center aggregate for Updater/Support over the real recorded state (the
 * `updater.feed` Settings document and the existing `support_cases` table).
 * Pure whitelist projections, same pattern as the connector surfaces in
 * carrier #4504: host, feed/support URLs, secrets, case titles/descriptions
 * and raw error text never leave through these surfaces; only enabled/
 * configured flags and whole-table totals (counted in SQL, never capped by
 * a page size) plus a sanitized recent log.
 */
type Json = Record<string, unknown>;
const obj = (v: unknown): Json => (v && typeof v === "object" && !Array.isArray(v) ? v as Json : {});
const rows = (v: unknown): Json[] =>
  Array.isArray(v) ? v.filter((x): x is Json => !!x && typeof x === "object") : [];
const str = (v: unknown): string | null => (typeof v === "string" && v ? v : null);
const num = (v: unknown): number => {
  const n = typeof v === "string" ? Number(v) : v;
  return typeof n === "number" && Number.isFinite(n) ? n : 0;
};
const configured = (v: unknown): boolean => typeof v === "string" && v.trim().length > 0;
const groups = (v: unknown): { key: string; count: number }[] =>
  rows(v).map((r) => ({ key: str(r.key) ?? "unknown", count: num(r.count) }))
    .sort((a, b) => b.count - a.count || a.key.localeCompare(b.key));

export function updaterMobileSummary(feedRaw: unknown, totalsRaw: unknown) {
  const feed = obj(feedRaw); const t = obj(totalsRaw);
  return {
    surface: "mobile" as const, connector: "updater_support", read_only: true,
    enabled: feed.enabled === true,
    host_configured: configured(feed.host),
    feed_configured: configured(feed.feed_url),
    support_centre_configured: configured(feed.support_centre_url),
    cases_total: num(t.cases_total),
    cases_open: num(t.cases_open),
    cases_breached: num(t.cases_breached),
    cases_resolved: num(t.cases_resolved),
    last_case_at: str(t.last_case_at),
  };
}

export function updaterReportCenter(
  feedRaw: unknown, totalsRaw: unknown, byStatusRaw: unknown, bySeverityRaw: unknown, recentRaw: unknown,
) {
  const mobile = updaterMobileSummary(feedRaw, totalsRaw);
  return {
    surface: "report_center" as const, connector: "updater_support", read_only: true,
    enabled: mobile.enabled,
    host_configured: mobile.host_configured,
    feed_configured: mobile.feed_configured,
    support_centre_configured: mobile.support_centre_configured,
    totals: {
      cases: mobile.cases_total, open: mobile.cases_open,
      breached: mobile.cases_breached, resolved: mobile.cases_resolved,
    },
    by_status: groups(byStatusRaw),
    by_severity: groups(bySeverityRaw),
    recent: rows(recentRaw).slice(0, 20).map((c) => ({
      id: str(c.id), status: str(c.status), severity: str(c.severity),
      opened_at: str(c.opened_at), resolved_at: str(c.resolved_at), breached: c.breached === true,
    })),
  };
}

/** Package descriptor: tab/settings/report/outbox, OFF by default. */
export const UPDATER_PACKAGE = {
  key: "updater_support", tab: 8, tabKey: "platform",
  settingsKey: "updater.feed", reportKey: "connector_updater_support",
  outbox: "automation_event_outbox", direction: "two_way",
  conflictPolicy: "manual", fieldMapping: true, defaultEnabled: false,
  labelEn: "Updater & Support", labelAr: "المحدّث والدعم",
  pagination: "cursor", retry: { maxAttempts: 5, backoff: "exponential" },
} as const;

/** Delivery status for the one outbox: 2xx done, retryable pending, else dead. */
export function updaterDeliveryStatus(httpStatus: number, attempt: number): "done" | "pending" | "dead" {
  if (httpStatus >= 200 && httpStatus < 300) return "done";
  const retryable = httpStatus === 0 || httpStatus === 408 || httpStatus === 429 || httpStatus >= 500;
  return retryable && attempt < 5 ? "pending" : "dead";
}
