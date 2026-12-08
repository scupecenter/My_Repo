import { useTranslation } from "react-i18next";
import { useDashboardBurnup, type BurnupSeries } from "@/api/dashboardBurnup";
import type { DashboardQuery } from "@/api/dashboard";
import { QueryFallback } from "@/components/States";
import { fmtDate } from "@/lib/time";
import { Card } from "./dashboardBits";

const W = 320;
const H = 120;

function path(vals: (number | null | undefined)[], max: number): string {
  const n = Math.max(vals.length - 1, 1);
  let d = "";
  vals.forEach((v, i) => {
    if (v === null || v === undefined) return;
    d += `${d ? "L" : "M"}${((i / n) * W).toFixed(1)},${(H - (v / max) * H).toFixed(1)}`;
  });
  return d;
}

function Chart({ s }: { s: BurnupSeries }) {
  const { t } = useTranslation();
  const max = Math.max(1, s.applicable, ...s.weeks.map((w) => Math.max(w.baseline, w.actual ?? 0, w.forecast ?? 0)));
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="h-32 w-full" role="img" aria-label={t("dash.burnup.chart", { name: s.milestone_name || s.milestone })} data-testid={`dash-burnup-chart-${s.milestone}`}>
      <path d={path(s.weeks.map((w) => w.baseline), max)} fill="none" stroke="currentColor" strokeDasharray="4 3" opacity="0.55" strokeWidth="1.5" />
      <path d={path(s.weeks.map((w) => w.forecast), max)} fill="none" stroke="currentColor" strokeDasharray="1 3" opacity="0.8" strokeWidth="1.5" />
      <path d={path(s.weeks.map((w) => w.actual), max)} fill="none" stroke="currentColor" strokeWidth="2.5" />
    </svg>
  );
}

/** Baseline and actual by week with the forecast (OV-10, SC-08): RFI and On-Air. Read only, off by default. */
export function BurnupCard({ q }: { q: DashboardQuery }) {
  const { t, i18n } = useTranslation();
  const ar = i18n.language === "ar";
  const b = useDashboardBurnup(q);
  const v = b.data;
  return (
    <Card title={t("dash.burnup.title")} testid="dash-burnup" className="print:break-inside-avoid">
      {!v ? (
        <QueryFallback queries={[b]} testid="dash-burnup-loading" />
      ) : v.series.length === 0 || v.series.every((s) => s.applicable === 0) ? (
        <p className="text-sm text-mute" data-testid="dash-burnup-empty">{t("dash.burnup.empty")}</p>
      ) : (
        <div className="space-y-4">
          <p className="text-xs text-mute" title={t("dash.burnup.hint")}>{t("dash.burnup.legend")}</p>
          {v.series.filter((s) => s.applicable > 0).map((s) => (
            <section key={s.milestone} data-testid={`dash-burnup-${s.milestone}`}>
              <h3 className="text-sm font-semibold">{(ar && s.milestone_name_ar) || s.milestone_name || s.milestone}</h3>
              <Chart s={s} />
              <p className="text-xs text-mute" title={t("dash.burnup.hint_rate", { weeks: v.rate_weeks })} data-testid={`dash-burnup-sum-${s.milestone}`}>
                {t("dash.burnup.summary", { done: s.done, applicable: s.applicable, remaining: s.remaining, rate: s.rate })}
                {" · "}
                {s.ecd ? t("dash.burnup.ecd", { date: fmtDate(s.ecd) }) : s.remaining === 0 ? t("dash.burnup.complete") : t("dash.burnup.no_rate")}
              </p>
            </section>
          ))}
        </div>
      )}
    </Card>
  );
}
