import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { usePmoAlerts } from "@/api/pmoFoundation";
import { QueryFallback } from "@/components/States";

/** The PMO alerts bar (contract 0.15.9643, item 1l): the PMO project alerts of one portfolio plus the alerts strip. */
export function PmoAlertsBar({ portfolioId }: { portfolioId: string }) {
  const { t } = useTranslation();
  const q = usePmoAlerts(portfolioId);
  if (!q.data)
    return (
      <section className="card p-4" data-testid="pmo-alerts-loading">
        <QueryFallback queries={[q]} testid="pmo-alerts-loading" />
      </section>
    );
  const a = q.data;
  const onHold = Array.isArray(a.on_hold) ? a.on_hold.length : 0;
  const stalled = Array.isArray(a.stalled) ? a.stalled.length : 0;
  return (
    <section className="card space-y-2 p-4" data-testid="pmo-alerts-bar" aria-label={t("pmo.alerts_title")}>
      <h2 className="font-bold">{t("pmo.alerts_title")}</h2>
      <p className="text-sm" data-testid="pmo-alerts-summary">
        {t("pmo.alerts_summary", { onHold, stalled, unassigned: a.unassigned_sites ?? 0 })}
      </p>
      <p className="text-sm text-mute" data-testid="pmo-alerts-budget">
        {t("pmo.alerts_budget_unavailable")}
      </p>
      <p className="text-sm">
        <Link className="text-accent hover:underline" to="/admin/settings/alerts/rules" data-testid="pmo-alerts-link-rules">
          {t("pmo.alerts_link_rules")}
        </Link>
      </p>
    </section>
  );
}
