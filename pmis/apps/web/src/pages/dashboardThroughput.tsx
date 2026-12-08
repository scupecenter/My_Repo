import { useTranslation } from "react-i18next";
import { useDashboardThroughput, type ThroughputSeries } from "@/api/dashboardThroughput";
import type { DashboardQuery } from "@/api/dashboard";
import { QueryFallback } from "@/components/States";
import { fmtDate } from "@/lib/time";
import { Card } from "./dashboardBits";

const W = 240;
const H = 48;

function Bars({ s, name }: { s: ThroughputSeries; name: string }) {
  const max = Math.max(1, ...s.weeks.map((w) => w.n));
  const bw = W / s.weeks.length;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="h-12 w-full" role="img" aria-label={name} data-testid={`dash-throughput-bars-${s.milestone}`}>
      {s.weeks.map((w, i) => {
        const h = (w.n / max) * (H - 2);
        return <rect key={w.week} x={i * bw + 1} y={H - h} width={bw - 2} height={h} fill="currentColor" opacity={w.partial ? 0.45 : 0.9}><title>{`${fmtDate(w.week)}: ${w.n}`}</title></rect>;
      })}
    </svg>
  );
}

/** Weekly throughput (SC-09): sites that achieved each milestone per week, last 12 weeks. Read only, off by default. */
export function ThroughputCard({ q }: { q: DashboardQuery }) {
  const { t, i18n } = useTranslation();
  const ar = i18n.language === "ar";
  const r = useDashboardThroughput(q, 12);
  const v = r.data;
  return (
    <Card title={t("dash.throughput.title")} testid="dash-throughput" className="print:break-inside-avoid">
      {!v ? (
        <QueryFallback queries={[r]} testid="dash-throughput-loading" />
      ) : v.series.length === 0 ? (
        <p className="text-sm text-mute" data-testid="dash-throughput-empty">{t("dash.throughput.empty")}</p>
      ) : (
        <div className="space-y-3">
          <p className="text-xs text-mute" title={t("dash.throughput.hint")}>{t("dash.throughput.legend", { weeks: v.weeks })}</p>
          {v.series.map((s) => {
            const name = (ar && s.milestone_name_ar) || s.milestone_name || s.milestone;
            const total = s.weeks.reduce((n, w) => n + w.n, 0);
            const last = s.weeks[s.weeks.length - 1]?.n ?? 0;
            return (
              <section key={s.milestone} data-testid={`dash-throughput-${s.milestone}`}>
                <div className="flex items-baseline justify-between gap-2 text-sm">
                  <h3 className="font-semibold">{name}</h3>
                  <span className="text-xs text-mute tnum" title={t("dash.throughput.hint_total")} data-testid={`dash-throughput-sum-${s.milestone}`}>{t("dash.throughput.summary", { total, last })}</span>
                </div>
                <Bars s={s} name={t("dash.throughput.chart", { name })} />
              </section>
            );
          })}
        </div>
      )}
    </Card>
  );
}
