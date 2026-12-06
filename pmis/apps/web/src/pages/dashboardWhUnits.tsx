import { useTranslation } from "react-i18next";
import { useDashboardWhUnits } from "@/api/dashboardWhUnits";
import { QueryFallback } from "@/components/States";
import { Card } from "./dashboardBits";

/** WH Complete Units (PX-07): per need unit and group, Need, Dispatched, Remaining, Available and Shortfall. Project-wide (the dashboard filters do not apply). Read only, off by default. */
export function WhUnitsCard() {
  const { t } = useTranslation();
  const w = useDashboardWhUnits();
  const v = w.data;
  return (
    <Card title={t("dash.whunits.title")} testid="dash-whunits" className="print:break-inside-avoid">
      {!v ? (
        <QueryFallback queries={[w]} testid="dash-whunits-loading" />
      ) : v.items.length === 0 ? (
        <p className="text-sm text-mute" data-testid="dash-whunits-empty">{t("dash.whunits.empty")}</p>
      ) : (
        <div className="overflow-x-auto" tabIndex={0} role="group" aria-label={t("dash.whunits.title")}>
          <p className="text-xs text-mute mb-1">{t("dash.whunits.project_wide")}</p>
          <table className="w-full text-sm">
            <thead>
              <tr className="text-xs text-mute">
                <th className="text-start" title={t("dash.whunits.hint")}>{t("dash.whunits.unit")}</th>
                <th className="text-end" title={t("dash.whunits.hint_need")}>{t("dash.whunits.need")}</th>
                <th className="text-end" title={t("dash.whunits.hint_dispatched")}>{t("dash.whunits.dispatched")}</th>
                <th className="text-end" title={t("dash.whunits.hint_remaining")}>{t("dash.whunits.remaining")}</th>
                <th className="text-end" title={t("dash.whunits.hint_available")}>{t("dash.whunits.available")}</th>
                <th className="text-end" title={t("dash.whunits.hint_shortfall")}>{t("dash.whunits.shortfall")}</th>
              </tr>
            </thead>
            <tbody>
              {v.items.map((i) => (
                <tr key={`${i.need_group}|${i.need_unit}`} data-testid={`dash-whunits-row-${i.need_unit}`}>
                  <td title={i.pending_sites > 0 ? t("dash.whunits.pending", { n: i.pending_sites }) : undefined}>{i.need_unit}{i.need_group ? ` (${i.need_group})` : ""}</td>
                  <td className="tnum text-end">{i.need}</td>
                  <td className="tnum text-end">{i.dispatched}</td>
                  <td className="tnum text-end">{i.remaining}</td>
                  <td className="tnum text-end">{i.available}</td>
                  <td className={`tnum text-end ${i.shortfall > 0 ? "text-bad font-semibold" : ""}`}>{i.shortfall}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}
