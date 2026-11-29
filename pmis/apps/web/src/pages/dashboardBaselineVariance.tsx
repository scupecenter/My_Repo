import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useDashboardBaselineVariance, type DashboardQuery } from "@/api/dashboard";
import { Card, num } from "./dashboardBits";

/**
 * R2-2 (contract 0.15.951): baseline against actual per region or contractor and milestone, in working days. Reads
 * GET /dashboard/baseline-variance only (the plan as frozen when the baseline version was approved). Shown, hidden and
 * ordered per tab from Settings > Dashboard (card code ops_baseline_variance).
 */
export function OpsBaselineVarianceCard({ q }: { q: DashboardQuery }) {
  const { t, i18n } = useTranslation();
  const [pick, setPick] = useState<"region" | "contractor" | null>(null);
  const { data } = useDashboardBaselineVariance(q, pick);
  const group = pick ?? data?.group ?? "region";
  const groups = data?.groups ?? [];
  const base = data?.baseline ?? null;
  const date = base?.approved_at ? new Intl.DateTimeFormat(i18n.language, { dateStyle: "medium" }).format(new Date(base.approved_at)) : "–";
  const nameOf = (g: { name: string }) => (g.name === "" && group === "contractor" ? t("dash.baseline_variance.no_contractor") : g.name);
  return (
    <Card
      title={t("dash.baseline_variance.title")}
      testid="dash-baseline-variance"
      aside={
        <div className="flex gap-1" role="group" aria-label={t("dash.baseline_variance.group")}>
          {(["region", "contractor"] as const).map((g) => (
            <button
              key={g}
              type="button"
              className={`rounded border px-2 py-0.5 text-sm ${group === g ? "border-accent text-accent" : "border-line text-mute"}`}
              aria-pressed={group === g}
              onClick={() => setPick(g)}
              data-testid={`dash-baseline-variance-${g}`}
            >
              {t(g === "region" ? "dash.progress_groups.by_region" : "dash.progress_groups.by_contractor")}
            </button>
          ))}
        </div>
      }
      className="print:break-inside-avoid"
    >
      <p className="mb-1 text-sm text-mute">{t("dash.baseline_variance.hint")}</p>
      <p className="mb-3 text-xs text-mute" data-testid="dash-baseline-variance-basis">
        {base ? t("dash.baseline_variance.baseline", { version: base.version, date }) : t("dash.baseline_variance.no_baseline")}
      </p>
      {groups.length === 0 ? (
        <p className="py-6 text-center text-sm text-mute" data-testid="dash-baseline-variance-empty">
          {t("dash.baseline_variance.empty")}
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm" data-testid="dash-baseline-variance-table">
            <thead>
              <tr className="text-mute">
                <th className="py-1 pe-3 text-start font-medium">{t("dash.baseline_variance.group")}</th>
                <th className="px-2 text-start font-medium">{t("dash.baseline_variance.milestone")}</th>
                <th className="px-2 text-end font-medium">{t("dash.baseline_variance.units")}</th>
                <th className="px-2 text-end font-medium">{t("dash.baseline_variance.achieved")}</th>
                <th className="px-2 text-end font-medium">{t("dash.baseline_variance.on_time")}</th>
                <th className="px-2 text-end font-medium">{t("dash.baseline_variance.overdue")}</th>
                <th className="px-2 text-end font-medium">{t("dash.baseline_variance.avg")}</th>
                <th className="ps-2 text-end font-medium">{t("dash.baseline_variance.worst")}</th>
              </tr>
            </thead>
            <tbody>
              {groups.flatMap((g) =>
                g.milestones.map((m, i) => (
                  <tr key={`${g.group_key}-${m.milestone_code}`} className={i === 0 ? "border-t border-line" : ""}>
                    <td className="py-1 pe-3">{i === 0 ? nameOf(g) : ""}</td>
                    <td className="px-2">{m.milestone_code}</td>
                    <td className="tnum px-2 text-end">{num(m.units)}</td>
                    <td className="tnum px-2 text-end">{num(m.achieved)}</td>
                    <td className="tnum px-2 text-end">{num(m.on_time)}</td>
                    <td className="tnum px-2 text-end">{num(m.overdue_open)}</td>
                    <td className="tnum px-2 text-end">{m.avg_variance_wd === null ? "–" : num(m.avg_variance_wd)}</td>
                    <td className="tnum ps-2 text-end">{m.max_overdue_wd === null ? "–" : num(m.max_overdue_wd)}</td>
                  </tr>
                )),
              )}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}
