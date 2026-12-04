import { useTranslation } from "react-i18next";
import { useDashboardSlips } from "@/api/dashboardSlips";
import type { DashboardQuery } from "@/api/dashboard";
import { QueryFallback } from "@/components/States";
import { fmtDate } from "@/lib/time";
import { Card } from "./dashboardBits";

/** Biggest slips (SC-18): the milestones achieved after their baseline or still open past it, largest slip first. Read only, off by default. */
export function SlipsCard({ q }: { q: DashboardQuery }) {
  const { t, i18n } = useTranslation();
  const ar = i18n.language === "ar";
  const s = useDashboardSlips(q, 20);
  const v = s.data;
  return (
    <Card title={t("dash.slips.title")} testid="dash-slips" className="print:break-inside-avoid">
      {!v ? (
        <QueryFallback queries={[s]} testid="dash-slips-loading" />
      ) : v.items.length === 0 ? (
        <p className="text-sm text-mute" data-testid="dash-slips-empty">{t("dash.slips.empty")}</p>
      ) : (
        <div className="space-y-2">
          <p className="text-xs text-mute" title={t("dash.slips.hint")} data-testid="dash-slips-total">{t("dash.slips.total", { shown: v.items.length, total: v.total })}</p>
          <div className="overflow-x-auto" tabIndex={0} role="group" aria-label={t("dash.slips.title")}>
            <table className="w-full text-sm">
              <thead>
                <tr className="text-start text-xs text-mute">
                  <th className="text-start" title={t("dash.slips.hint_site")}>{t("dash.slips.site")}</th>
                  <th className="text-start">{t("dash.slips.region")}</th>
                  <th className="text-start">{t("dash.slips.milestone")}</th>
                  <th className="text-start">{t("dash.slips.baseline")}</th>
                  <th className="text-start">{t("dash.slips.actual")}</th>
                  <th className="text-end" title={t("dash.slips.hint")}>{t("dash.slips.slip")}</th>
                </tr>
              </thead>
              <tbody>
                {v.items.map((i) => (
                  <tr key={`${i.site_id}-${i.milestone}`} data-testid={`dash-slips-row-${i.site_code}-${i.milestone}`}>
                    <td>{i.site_code}</td>
                    <td>{(ar && i.region_name_ar) || i.region_name}</td>
                    <td>{(ar && i.milestone_name_ar) || i.milestone_name || i.milestone}</td>
                    <td className="tnum">{fmtDate(i.baseline)}</td>
                    <td className="tnum">{i.actual ? fmtDate(i.actual) : t("dash.slips.open")}</td>
                    <td className="tnum text-end"><b>{i.slip_days}</b></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </Card>
  );
}
