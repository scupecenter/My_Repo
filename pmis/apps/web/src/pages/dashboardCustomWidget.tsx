import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { useCustomWidgetValue } from "@/api/customWidgets";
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
            {/* LNK-22 (0.15.4092): the number drills down to the exact records behind it (the register list with the widget filter). */}
            <Link to={v.href} className="hover:underline" data-testid={`dash-custom-${code}-link`} title={t("dash.custom.view_records")}>
              <b className="tnum text-3xl" data-testid={`dash-custom-${code}-value`}>
                {v.value === null ? "-" : v.unit === "pct" ? `${v.value}%` : v.value}
              </b>
            </Link>
            {v.unit === "days" && v.value !== null && <span className="ms-1 text-sm text-mute">{t("dash.custom.days")}</span>}
          </p>
          <p className="text-xs text-mute">{t("dash.custom.of", { matching: v.matching, total: v.total })}</p>
          {v.chart === "donut" && total > 0 && (
            <div className="h-28 w-28 rounded-full" role="img" aria-label={t("dash.custom.by_state")} data-testid={`dash-custom-${code}-donut`}
              style={{ background: `conic-gradient(${slices!.join(",")})`, mask: "radial-gradient(circle 32px at center, transparent 98%, #000 100%)" }} />
          )}
          {v.chart === "list" && (
            <ul className="space-y-1 text-sm" data-testid={`dash-custom-${code}-rows`}>
              {(v.rows ?? []).length === 0 && <li className="text-mute">{t("dash.custom.no_rows")}</li>}
              {(v.rows ?? []).map((x) => (
                <li key={x.entity_id} className="flex items-center gap-2"><b className="mono">{x.site_code ?? "-"}</b><span className="chip">{x.state}</span><span className="text-mute">{x.updated_at.slice(0, 10)}</span></li>
              ))}
            </ul>
          )}
          {v.chart !== "none" && v.chart !== "list" && (
            <ul className="space-y-1 text-sm" data-testid={`dash-custom-${code}-states`}>
              {v.by_state.map((x) => (
                <li key={x.state} className="flex items-center gap-2" title={`${x.state}: ${x.count}`}>
                  <Link to={x.href} className="flex w-28 truncate hover:underline" data-testid={`dash-custom-${code}-state-${x.state}`}>{x.state}</Link>
                  {v.chart === "bar" && <span className="h-2 rounded bg-accent" style={{ width: `${total ? (100 * x.count) / total : 0}%`, minWidth: 2 }} />}
                  <b className="tnum">{x.count}</b>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </Card>
  );
}
