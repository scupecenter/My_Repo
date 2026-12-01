import { useTranslation } from "react-i18next";
import { useCustomWidgetValue } from "@/api/customWidgets";
import { Fig } from "@/components/AnimatedNumber";
import { QueryFallback } from "@/components/States";
import { Card } from "./dashboardBits";

/** One custom metric widget (contract 0.15.594): a number (count, share or average days) and, if chosen, a bar or donut by state. Read only. */
export function CustomWidgetCard({ code, title }: { code: string; title: string }) {
  const { t } = useTranslation();
  const q = useCustomWidgetValue(code);
  const v = q.data;
  const total = v ? v.by_state.reduce((n, x) => n + x.count, 0) : 0;
  let acc = 0;
  const slices = v?.by_state.map((x, i) => {
    const from = total ? (100 * acc) / total : 0;
    acc += x.count;
    return `hsl(${(i * 67) % 360} 55% 50%) ${from}% ${total ? (100 * acc) / total : 0}%`;
  });
  return (
    <Card title={title} testid={`dash-custom-${code}`} className="print:break-inside-avoid">
      {!v ? (
        <QueryFallback queries={[q]} testid={`dash-custom-${code}-loading`} />
      ) : !v.available ? (
        <p className="text-sm text-mute" data-testid={`dash-custom-${code}-na`}>{t(`dash.custom.na.${v.reason ?? "register_unavailable"}`)}</p>
      ) : (
        <div className="space-y-3">
          <p title={t(`dash.custom.hint.${v.measure}`)}>
            <b className="tnum text-3xl" data-testid={`dash-custom-${code}-value`}>
              <Fig v={v.value === null ? "-" : v.unit === "pct" ? `${v.value}%` : v.value} k={`dash-custom-${code}`} />
            </b>
            {v.unit === "days" && v.value !== null && <span className="ms-1 text-sm text-mute">{t("dash.custom.days")}</span>}
          </p>
          <p className="text-xs text-mute">{t("dash.custom.of", { matching: v.matching, total: v.total })}</p>
          {v.chart === "donut" && total > 0 && (
            <div className="h-28 w-28 rounded-full" role="img" aria-label={t("dash.custom.by_state")} data-testid={`dash-custom-${code}-donut`}
              style={{ background: `conic-gradient(${slices!.join(",")})`, mask: "radial-gradient(circle 32px at center, transparent 98%, #000 100%)" }} />
          )}
          {v.chart !== "none" && (
            <ul className="space-y-1 text-sm" data-testid={`dash-custom-${code}-states`}>
              {v.by_state.map((x) => (
                <li key={x.state} className="flex items-center gap-2" title={`${x.state}: ${x.count}`}>
                  <span className="w-28 truncate">{x.state}</span>
                  {v.chart === "bar" && <span className="h-2 rounded bg-accent" style={{ width: `${total ? (100 * x.count) / total : 0}%`, minWidth: 2 }} />}
                  <b className="tnum"><Fig v={x.count} k="dash-customwidget-1" /></b>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </Card>
  );
}
