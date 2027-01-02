import { useTranslation } from "react-i18next";
import { useUpdaterMobileSummary, useUpdaterReportCenter } from "@/api/updaterRemote";

/** Package 34 point 9 Report Center surface: Updater/Support totals and sanitized log. Read only, no secrets or URLs. */
export function UpdaterReportPanel() {
  const { t } = useTranslation();
  const r = useUpdaterReportCenter();
  if (!r.data) return null;
  const d = r.data;
  return (
    <section className="card space-y-2 p-4" data-testid="updater-report-panel">
      <h2 className="font-bold">{t("updremote.report_title")}</h2>
      <p className="text-sm">
        {d.enabled ? t("updremote.on") : t("updremote.off")} · {t("updremote.cases")} {d.totals.cases} · {t("updremote.open")} {d.totals.open} · {t("updremote.breached")} {d.totals.breached} · {t("updremote.resolved")} {d.totals.resolved}
        {d.by_status.length ? ` · ${d.by_status.map((x) => `${x.key} ${x.count}`).join(", ")}` : ""}
        {d.by_severity.length ? ` · ${d.by_severity.map((x) => `${x.key} ${x.count}`).join(", ")}` : ""}
      </p>
      {!!d.recent.length && (
        <ul className="text-xs text-mute" data-testid="updater-report-recent">
          {d.recent.slice(0, 5).map((c) => <li key={c.id ?? ""}>{c.severity} · {c.status} · {c.opened_at}</li>)}
        </ul>
      )}
    </section>
  );
}

/** Package 34 point 9 Mobile surface: compact read-only Updater/Support state. */
export function UpdaterMobilePanel() {
  const { t } = useTranslation();
  const m = useUpdaterMobileSummary();
  if (!m.data) return null;
  const d = m.data;
  return (
    <section className="card mb-3 space-y-1 p-3 md:hidden" data-testid="updater-mobile-panel">
      <h2 className="text-sm font-bold">{t("updremote.mobile_title")}</h2>
      <p className="text-xs">
        {d.enabled ? t("updremote.on") : t("updremote.off")} · {t("updremote.cases")} {d.cases_total} · {t("updremote.open")} {d.cases_open} · {t("updremote.breached")} {d.cases_breached}
      </p>
    </section>
  );
}
