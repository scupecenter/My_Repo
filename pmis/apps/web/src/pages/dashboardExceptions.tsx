import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { useDashboardExceptions } from "@/api/dashboardExceptions";
import { QueryFallback } from "@/components/States";
import { Card } from "./dashboardBits";

/** Exceptions and Alerts (DB-05): Area, Indicator, Base, Count and % of Base, exceptions only; each row opens the list behind its count. Read only, off by default. */
export function ExceptionsCard() {
  const { t } = useTranslation();
  const q = useDashboardExceptions();
  const v = q.data;
  return (
    <Card title={t("dash.exceptions.title")} testid="dash-exceptions" className="print:break-inside-avoid">
      {!v ? (
        <QueryFallback queries={[q]} testid="dash-exceptions-loading" />
      ) : v.items.length === 0 ? (
        <p className="text-sm text-mute" data-testid="dash-exceptions-empty">{t("dash.exceptions.empty")}</p>
      ) : (
        <div className="overflow-x-auto" tabIndex={0} role="group" aria-label={t("dash.exceptions.title")}>
          <table className="w-full text-sm">
            <thead>
              <tr className="text-xs text-mute">
                <th className="text-start" title={t("dash.exceptions.hint_area")}>{t("dash.exceptions.area")}</th>
                <th className="text-start" title={t("dash.exceptions.hint_indicator", { expiry: v.rules.expiry_days, aged: v.rules.aged_days })}>{t("dash.exceptions.indicator")}</th>
                <th className="text-end" title={t("dash.exceptions.hint_base")}>{t("dash.exceptions.base")}</th>
                <th className="text-end" title={t("dash.exceptions.hint_count")}>{t("dash.exceptions.count")}</th>
                <th className="text-end" title={t("dash.exceptions.hint_pct")}>{t("dash.exceptions.pct")}</th>
              </tr>
            </thead>
            <tbody>
              {v.items.map((i) => (
                <tr key={i.key} data-testid={`dash-exceptions-row-${i.key}`}>
                  <td>{t(`dash.exceptions.area_${i.area}`)}</td>
                  <td><Link className="text-accentText hover:underline" to={i.link} data-testid={`dash-exceptions-link-${i.key}`}>{t(`dash.exceptions.ind_${i.indicator}`, { expiry: v.rules.expiry_days, aged: v.rules.aged_days })}</Link></td>
                  <td className="tnum text-end">{i.base}</td>
                  <td className="tnum text-end font-semibold">{i.count}</td>
                  <td className="tnum text-end">{i.pct === null ? "" : `${i.pct}%`}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}
