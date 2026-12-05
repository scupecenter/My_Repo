import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { fmtHours, useTimeCard, weekDays } from "@/api/timeTracking";
import { Card } from "./dashboardBits";

/**
 * Logged hours (contract 0.15.1520, WH-16 / ENG-12 follow-up, catalogue code `time_hours`): the signed-in person's own current week, per day and in total.
 * The card is in the dashboard catalogue but in no default layout: it shows only where a person adds it. While time tracking is off it hides itself.
 */
export function TimeHoursCard() {
  const { t, i18n } = useTranslation();
  const q = useTimeCard();
  if (!q.data || q.data.enabled === false) return null;
  const days = q.data.week_start ? weekDays(q.data.week_start) : [];
  const minutesOf = (d: string) => q.data?.days?.find((x) => x.day === d)?.minutes ?? 0;
  const max = Math.max(1, ...days.map(minutesOf));
  const dayName = (d: string) => new Intl.DateTimeFormat(i18n.language, { weekday: "short", timeZone: "UTC" }).format(new Date(`${d}T00:00:00Z`));
  return (
    <Card title={t("dash.time.title")} testid="dash-time" className="print:break-inside-avoid">
      <p className="mb-3 text-sm text-mute">{t("dash.time.hint")}</p>
      <div className="mb-3 flex flex-wrap items-center gap-2 text-sm">
        <span className="chip border border-line" data-testid="dash-time-total">{t("dash.time.total")} <b className="ms-1 tnum">{fmtHours(q.data.total_minutes ?? 0)}</b></span>
        <Link to="/my-work/timesheet" className="btn ms-auto" data-testid="dash-time-link" title={t("dash.time.open_hint")}>
          {t("dash.time.open")}
        </Link>
      </div>
      <div className="flex items-end gap-2" data-testid="dash-time-days" role="group" aria-label={t("dash.time.title")}>
        {days.map((d) => (
          <div key={d} className="flex min-w-8 flex-1 flex-col items-center gap-1" data-testid={`dash-time-day-${d}`}>
            <span className="tnum text-xs">{fmtHours(minutesOf(d))}</span>
            <span aria-hidden className="w-full rounded bg-accent" style={{ height: `${Math.round((minutesOf(d) / max) * 48)}px`, opacity: minutesOf(d) ? 0.3 + (minutesOf(d) / max) * 0.7 : 0.12 }} />
            <span className="text-xs text-mute">{dayName(d)}</span>
          </div>
        ))}
      </div>
    </Card>
  );
}
