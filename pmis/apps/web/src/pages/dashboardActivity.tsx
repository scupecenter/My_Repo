import { useState } from "react";
import { useTranslation } from "react-i18next";
import { QueryError } from "@/components/States";
import { EChart, type Palette } from "@/components/EChart";
import { useActivityCalendar } from "@/api/dashboard";
import { Card, num } from "./dashboardBits";

const KEYS = ["deliveries", "approvals", "issues"] as const;
type Key = (typeof KEYS)[number];

/** Item 9: the heat calendar of the last 12 months, one metric at a time (deliveries, approvals, issues). Every number is a count of real records. */
export function ActivityCalendarCard() {
  const { t } = useTranslation();
  const q = useActivityCalendar();
  const [key, setKey] = useState<Key>("deliveries");
  const data = q.data;
  const shown = KEYS.filter((k) => data?.visible[k]);
  const active: Key = shown.includes(key) ? key : (shown[0] ?? "deliveries");
  const days = data?.days;
  const from = data?.from ?? "";
  const to = data?.to ?? "";
  const rows = (days ?? []).map((d) => [d.date, d[active]] as [string, number]);
  const max = Math.max(1, ...rows.map((r) => r[1]));
  const build = (p: Palette) => ({
      tooltip: { formatter: (i: { value: [string, number] }) => `${i.value[0]}: ${t(`dash.activity.${active}`)} ${i.value[1]}` },
      visualMap: { min: 0, max, show: false, inRange: { color: [p.line, p.accent] } },
      calendar: { range: [from, to], top: 24, left: 36, right: 8, cellSize: ["auto", 14], itemStyle: { borderColor: p.card, borderWidth: 2, color: p.line }, splitLine: { show: false }, yearLabel: { show: false }, dayLabel: { color: p.mute, firstDay: 6 }, monthLabel: { color: p.mute } },
      series: [{ type: "heatmap", coordinateSystem: "calendar", data: rows }],
  });
  return (
    <Card title={t("dash.activity.title")} testid="dash-activity" aside={<span className="text-xs text-mute" title={t("dash.activity.hint")}>ⓘ</span>}>
      {q.isError ? (
        <QueryError error={q.error} onRetry={() => void q.refetch()} />
      ) : !data || shown.length === 0 ? (
        <p className="text-sm text-mute" data-testid="dash-activity-empty">{t("dash.activity.empty")}</p>
      ) : (
        <>
          <div className="mb-2 flex flex-wrap gap-2" role="group" aria-label={t("dash.activity.title")}>
            {shown.map((k) => (
              <button key={k} type="button" aria-pressed={active === k} data-testid={`dash-activity-${k}`} className={`btn ${active === k ? "btn-primary" : ""}`} onClick={() => setKey(k)}>
                {t(`dash.activity.${k}`)}: <span className="tnum">{num(data.totals[k])}</span>
              </button>
            ))}
          </div>
          <EChart build={build} height={170} label={t("dash.activity.label")} testid="dash-activity-chart" />
        </>
      )}
    </Card>
  );
}
