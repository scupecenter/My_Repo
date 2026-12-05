import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { useProjectStatusSnapshots } from "@/api/dashboard";
import { useForecastMethod } from "@/api/dashboardSettings";
import { forecastFull, weeklyVelocity, type ForecastMethod } from "@/lib/scurve";
import { useCurvePoints } from "@/lib/useCurvePoints";

const DAY = 86_400_000;
const days = (a: string, b: string) => Math.round((new Date(`${b}T00:00:00Z`).getTime() - new Date(`${a}T00:00:00Z`).getTime()) / DAY);

/**
 * Affected-preview of the forecast window (SL-7): the date the progress curve reaches 100 % with the saved number of weeks and with the proposed one, worked out in the browser from the same points
 * the dashboard card uses. Read only; nothing is sent and nothing is stored.
 */
export function ForecastImpact({ saved, proposed }: { saved: number; proposed: number }) {
  const { t, i18n } = useTranslation();
  const snaps = useProjectStatusSnapshots(true);
  const points = useCurvePoints(snaps.data);
  const m = useForecastMethod().data?.method;
  const method: ForecastMethod = m === "linear" ? "linear" : "mean";
  const r = useMemo(() => {
    const f = (w: number) => forecastFull(points, weeklyVelocity(points, w, method));
    return { now: f(saved), after: f(proposed) };
  }, [points, saved, proposed, method]);
  if (snaps.isPending) return <p className="text-sm text-mute" role="status" data-testid="impact-loading">{t("impact.loading")}</p>;
  if (snaps.isError) return <p className="text-sm text-mute" role="status" data-testid="impact-unavailable">{t("impact.unavailable")}</p>;
  const fmt = (iso: string | null) => (iso ? new Date(`${iso}T00:00:00Z`).toLocaleDateString(i18n.language === "ar" ? "ar" : "en-GB", { timeZone: "UTC", year: "numeric", month: "short", day: "numeric" }) : t("forecastWindow.impact_none"));
  const diff = r.now && r.after ? days(r.now, r.after) : null;
  return (
    <div className="space-y-1 rounded border border-line p-3 text-sm" aria-live="polite" data-testid="impact-forecast">
      <h3 className="font-semibold">{t("impact.title")}</h3>
      <p data-testid="impact-forecast-now">{t("forecastWindow.impact_now", { weeks: saved, date: fmt(r.now) })}</p>
      <p data-testid="impact-forecast-after">{t("forecastWindow.impact_after", { weeks: proposed, date: fmt(r.after) })}</p>
      {diff !== null && <p data-testid="impact-forecast-diff">{t("forecastWindow.impact_diff", { diff: `${diff > 0 ? "+" : ""}${diff}` })}</p>}
      <p className="text-xs text-mute">{t("impact.note")}</p>
    </div>
  );
}
