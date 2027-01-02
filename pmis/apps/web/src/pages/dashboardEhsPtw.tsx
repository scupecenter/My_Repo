import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { useDashboardEhsPtw } from "@/api/dashboard";
import { ApiError } from "@/api/client";
import { Bar, Card } from "./dashboardBits";
import { NoAccess } from "./dashboardNoAccess";

/**
 * EHS / Permit to Work (contract 0.15.4136, ISDP-06): the live card of the permit_to_work, ehs_certificates and
 * ppe_issues registers. Every figure comes from GET /dashboard/ehs-ptw, counted on the server inside the caller's
 * scope; nothing is written by hand here. A register the caller cannot view shows no figures for its part, and a
 * caller who can view none of the three sees the no-access line. Read only; ordered and hidden per tab from
 * Settings > Dashboard, like every card.
 */
export function EhsPtwCard() {
  const { t } = useTranslation();
  const q = useDashboardEhsPtw();
  if (q.error instanceof ApiError && q.error.status === 403) return null;
  const d = q.data;
  const status = d?.ptw_by_status ?? [];
  const maxStatus = Math.max(1, ...status.map((r) => r.count));
  const chips: { key: string; value: number | null | undefined; warn?: boolean }[] = [
    { key: "active", value: d?.ptw_active },
    { key: "stop_work", value: d?.ptw_stop_work, warn: (d?.ptw_stop_work ?? 0) > 0 },
    { key: "expired_open", value: d?.ptw_expired_open, warn: (d?.ptw_expired_open ?? 0) > 0 },
    { key: "extensions", value: d?.ptw_extensions },
    { key: "expiring_7d", value: d?.ptw_expiring_7d, warn: (d?.ptw_expiring_7d ?? 0) > 0 },
    { key: "certificates_expiring", value: d?.certificates_expiring_30d, warn: (d?.certificates_expiring_30d ?? 0) > 0 },
    { key: "certificates_expired", value: d?.certificates_expired, warn: (d?.certificates_expired ?? 0) > 0 },
    { key: "ppe_due", value: d?.ppe_inspection_due_30d, warn: (d?.ppe_inspection_due_30d ?? 0) > 0 },
  ];
  return (
    <Card
      title={t("dash.ehs_ptw.title")}
      testid="dash-ehs-ptw"
      className="print:break-inside-avoid"
      aside={
        <Link to="/registers/permit_to_work" className="text-sm text-accent underline">
          {t("dash.ehs_ptw.open_register")}
        </Link>
      }
    >
      <p className="mb-3 text-sm text-mute">{t("dash.ehs_ptw.hint")}</p>
      {!d ? (
        <p className="text-mute" role="status" data-testid="dash-ehs-ptw-loading">
          {q.isError ? t("dash.ehs_ptw.error") : t("common.loading")}
        </p>
      ) : !d.available ? (
        <NoAccess testid="dash-ehs-ptw-unavailable" reason={t("dash.ehs_ptw.unavailable")} />
      ) : (
        <>
          <div className="mb-3 flex flex-wrap gap-2 text-sm">
            {chips
              .filter((c) => c.value !== null && c.value !== undefined)
              .map((c) => (
                <span key={c.key} className="chip border border-line" data-testid={`dash-ehs-ptw-${c.key}`}>
                  {t(`dash.ehs_ptw.${c.key}`)}{" "}
                  <b className={`ms-1 tnum ${c.warn ? "text-lateInk" : ""}`}>{c.value}</b>
                </span>
              ))}
          </div>
          {d.ptw_by_status !== null &&
            (status.length === 0 ? (
              <p className="text-sm text-mute" data-testid="dash-ehs-ptw-empty">
                {t("dash.ehs_ptw.empty")}
              </p>
            ) : (
              <ul className="space-y-1" data-testid="dash-ehs-ptw-status-list">
                {status.map((r) => (
                  <li key={r.status} className="flex items-center gap-2 text-sm" data-testid={`dash-ehs-ptw-status-${r.status}`}>
                    <span className="w-24 shrink-0 truncate text-xs text-mute">{r.status}</span>
                    <span className="flex-1">
                      <Bar value={(r.count / maxStatus) * 100} />
                    </span>
                    <span className="w-8 text-end tnum">{r.count}</span>
                  </li>
                ))}
              </ul>
            ))}
        </>
      )}
    </Card>
  );
}
