import { useTranslation } from "react-i18next";
import { useDashboardWaiting } from "@/api/dashboardWaiting";
import type { DashboardQuery } from "@/api/dashboard";
import { QueryFallback } from "@/components/States";
import { Card } from "./dashboardBits";

/** Where sites wait (SC-21): for each next milestone, the sites waiting for readiness, in work, blocked, older than 30 days, behind baseline, with open issues, and the gate as the hint. Read only, off by default. */
export function WaitingCard({ q }: { q: DashboardQuery }) {
  const { t, i18n } = useTranslation();
  const ar = i18n.language === "ar";
  const w = useDashboardWaiting(q);
  const v = w.data;
  return (
    <Card title={t("dash.waiting.title")} testid="dash-waiting" className="print:break-inside-avoid">
      {!v ? (
        <QueryFallback queries={[w]} testid="dash-waiting-loading" />
      ) : v.items.length === 0 ? (
        <p className="text-sm text-mute" data-testid="dash-waiting-empty">{t("dash.waiting.empty")}</p>
      ) : (
        <div className="overflow-x-auto" tabIndex={0} role="group" aria-label={t("dash.waiting.title")}>
          <table className="w-full text-sm">
            <thead>
              <tr className="text-xs text-mute">
                <th className="text-start" title={t("dash.waiting.hint")}>{t("dash.waiting.next")}</th>
                <th className="text-end" title={t("dash.waiting.hint_sites")}>{t("dash.waiting.sites")}</th>
                <th className="text-end" title={t("dash.waiting.hint_waiting")}>{t("dash.waiting.waiting")}</th>
                <th className="text-end" title={t("dash.waiting.hint_in_work")}>{t("dash.waiting.in_work")}</th>
                <th className="text-end" title={t("dash.waiting.hint_blocked")}>{t("dash.waiting.blocked")}</th>
                <th className="text-end" title={t("dash.waiting.hint_older", { days: v.age_days })}>{t("dash.waiting.older", { days: v.age_days })}</th>
                <th className="text-end" title={t("dash.waiting.hint_behind")}>{t("dash.waiting.behind")}</th>
                <th className="text-end" title={t("dash.waiting.hint_issues")}>{t("dash.waiting.issues")}</th>
              </tr>
            </thead>
            <tbody>
              {v.items.map((i) => {
                const gate = (ar && i.gate_name_ar) || i.gate_name;
                return (
                  <tr key={i.milestone} data-testid={`dash-waiting-row-${i.milestone}`}>
                    <td title={gate ? t("dash.waiting.gate", { gate }) : undefined}>{(ar && i.milestone_name_ar) || i.milestone_name || i.milestone}</td>
                    <td className="tnum text-end"><b>{i.sites}</b></td>
                    <td className="tnum text-end">{i.waiting}</td>
                    <td className="tnum text-end">{i.in_work}</td>
                    <td className="tnum text-end">{i.blocked}</td>
                    <td className="tnum text-end">{i.older_30}</td>
                    <td className="tnum text-end">{i.behind_baseline}</td>
                    <td className="tnum text-end">{i.open_issues ?? t("dash.waiting.na")}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}
