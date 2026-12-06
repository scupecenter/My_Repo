import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useDashboardProgressGroups, type DashboardQuery } from "@/api/dashboard";
import { EChart, type Palette } from "@/components/EChart";
import { Card, MiniShare, pct } from "./dashboardBits";

const FONT = "Cairo, system-ui, sans-serif";
const MAX_LINES = 6;

/**
 * R2-3 (contract 0.15.950): planned against earned progress per region or per contractor. Reads
 * GET /dashboard/progress-groups only; nothing is stored or recomputed here. The table lists every group (worst plan
 * index first) and the chart draws the earned curve of the first groups. Shown, hidden and ordered per tab from
 * Settings > Dashboard (card code ops_progress_groups).
 */
export function OpsProgressGroupsCard({ q }: { q: DashboardQuery }) {
  const { t } = useTranslation();
  const [pick, setPick] = useState<"region" | "contractor" | null>(null);
  const { data } = useDashboardProgressGroups(q, pick);
  const group = pick ?? data?.group ?? "region";
  const groups = useMemo(() => data?.groups ?? [], [data]);
  const nameOf = (g: { group_key: string; name: string }) => (g.name === "" && group === "contractor" ? t("dash.progress_groups.no_contractor") : g.name);
  const shown = useMemo(() => groups.filter((g) => g.points.length > 0).slice(0, MAX_LINES), [groups]);
  const unbaselined = groups.reduce((s, g) => s + g.unbaselined, 0);
  const dates = useMemo(() => [...new Set(shown.flatMap((g) => g.points.map((p) => p.date)))].sort(), [shown]);

  const build = useMemo(
    () => (p: Palette, rtl: boolean) => ({
      textStyle: { fontFamily: FONT },
      aria: { enabled: true },
      tooltip: { trigger: "axis", valueFormatter: (v: unknown) => (typeof v === "number" ? pct(v) : "–") },
      legend: { top: 0, textStyle: { color: p.mute } },
      grid: { left: 16, right: 16, top: 32, bottom: 8, containLabel: true },
      xAxis: { type: "category", data: dates, axisLabel: { color: p.mute, hideOverlap: true }, axisLine: { lineStyle: { color: p.line } } },
      yAxis: { type: "value", min: 0, max: 100, position: rtl ? "right" : "left", axisLabel: { color: p.mute, formatter: "{value}%" }, splitLine: { lineStyle: { color: p.line } } },
      series: shown.map((g) => {
        const byDate = new Map(g.points.map((pt) => [pt.date, pt.earned_pct]));
        let last: number | null = null;
        return {
          name: nameOf(g),
          type: "line",
          smooth: true,
          symbol: "none",
          data: dates.map((d) => {
            if (byDate.has(d)) last = byDate.get(d) ?? null;
            return d > (g.points[g.points.length - 1]?.date ?? "") ? null : last;
          }),
        };
      }),
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [shown, dates, group, t],
  );

  return (
    <Card
      title={t("dash.progress_groups.title")}
      testid="dash-progress-groups"
      aside={
        <div className="flex gap-1" role="group" aria-label={t("dash.progress_groups.group")}>
          {(["region", "contractor"] as const).map((g) => (
            <button
              key={g}
              type="button"
              className={`rounded border px-2 py-0.5 text-sm ${group === g ? "border-accent text-accent" : "border-line text-mute"}`}
              aria-pressed={group === g}
              onClick={() => setPick(g)}
              data-testid={`dash-progress-groups-${g}`}
            >
              {t(g === "region" ? "dash.progress_groups.by_region" : "dash.progress_groups.by_contractor")}
            </button>
          ))}
        </div>
      }
      className="print:break-inside-avoid"
    >
      <p className="mb-3 text-sm text-mute">{t("dash.progress_groups.hint")}</p>
      {groups.length === 0 ? (
        <p className="py-6 text-center text-sm text-mute" data-testid="dash-progress-groups-empty">
          {t("dash.progress_groups.empty")}
        </p>
      ) : (
        <>
          <div className="overflow-x-auto">
            <table className="w-full text-sm" data-testid="dash-progress-groups-table">
              <thead>
                <tr className="text-start text-mute">
                  <th className="py-1 pe-3 text-start font-medium">{t("dash.progress_groups.group")}</th>
                  <th className="px-2 text-end font-medium">{t("dash.progress_groups.sites")}</th>
                  <th className="px-2 text-end font-medium">{t("dash.progress_groups.planned")}</th>
                  <th className="px-2 text-end font-medium">{t("dash.progress_groups.earned")}</th>
                  <th className="ps-2 text-end font-medium">{t("dash.progress_groups.spi")}</th>
                </tr>
              </thead>
              <tbody>
                {groups.map((g) => (
                  <tr key={g.group_key} className="border-t border-line">
                    <td className="py-1 pe-3">
                      {nameOf(g)}
                      <MiniShare part={g.earned_pct ?? 0} total={100} />
                    </td>
                    <td className="tnum px-2 text-end">{g.sites}</td>
                    <td className="tnum px-2 text-end">{pct(g.planned_pct)}</td>
                    <td className="tnum px-2 text-end">{pct(g.earned_pct)}</td>
                    <td className="tnum ps-2 text-end">{g.spi === null ? "–" : g.spi.toFixed(2)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {shown.length > 0 && (
            <EChart
              build={build}
              height={240}
              label={t("dash.progress_groups.chart_label", { list: shown.map((g) => `${nameOf(g)} ${pct(g.earned_pct)}`).join(", ") })}
              testid="dash-progress-groups-chart"
            />
          )}
          {unbaselined > 0 && <p className="mt-2 text-xs text-mute">{t("dash.progress_groups.unbaselined", { n: unbaselined })}</p>}
        </>
      )}
    </Card>
  );
}
