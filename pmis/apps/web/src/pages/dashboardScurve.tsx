import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { na } from "@/lib/dashFormat";
import { Link } from "react-router-dom";
import type { ProjectStatusSnapshot } from "@/api/dashboard";
import { EChart, type Palette } from "@/components/EChart";
import { useCurveSource, useForecastMethod, useForecastWindow, useProgressCurve, useProgressRag } from "@/api/dashboardSettings";
import { RAG_CLASS, ragTone } from "@/lib/progressRag";
import { AGILE_MODES, AgileView, type AgileMode } from "./dashboardAgile";
import { burndownSeries, forecastFull, scurveSeries, VELOCITY_WINDOW, weeklyVelocity, type ForecastMethod } from "@/lib/scurve";
import { Card, pct, signed } from "./dashboardBits";

const FONT = "Cairo, system-ui, sans-serif";

/**
 * The progress curve card (owner approval 2026-11-26, dashboard proposals item 2): planned against actual of the
 * saved weekly Project Status snapshots (their frozen values, `GET /project-status/snapshots`, contract 0.7.2), the
 * weekly velocity of the last real gaps and the date the actual curve reaches 100 % at that velocity. Read only; the
 * card uses the dormant snapshots endpoint, so nothing new is read and no figure is recomputed. Card primitives come
 * from dashboardBits (the same design system as the existing cards). Ordered and hidden per tab from Settings >
 * Dashboard, like every other card.
 */
export function OpsScurveCard({ snaps }: { snaps: { items?: ProjectStatusSnapshot[] } | undefined }) {
  const { t, i18n } = useTranslation();
  // contract 0.15.1190: with the curve source at tasks (or tasks plus daily reports) the points are computed from task data; typed values are not part of them
  const source = useCurveSource().data?.source;
  const fromTasks = source === "tasks" || source === "tasks_reports";
  const computed = useProgressCurve(fromTasks).data;
  const points = useMemo(
    () =>
      fromTasks && computed && computed.points.length > 0
        ? computed.points.map((p) => ({ date: p.date, actual: p.progress_pct, planned: p.planned_pct }))
        : (snaps?.items ?? [])
            .filter((s) => s.scope !== "region")
            .map((s) => ({ date: s.taken_on, actual: s.progress_pct ?? null, planned: s.planned_pct ?? null })),
    [snaps, fromTasks, computed],
  );
  const series = useMemo(() => scurveSeries(points), [points]);
  // contract 0.15.431: the number of weeks is the setting dashboard.forecast_window_weeks (default 4); until it is read the old fixed value is used
  const windowWeeks = useForecastWindow().data?.weeks ?? VELOCITY_WINDOW;
  // contract 0.15.474: the weekly pace is taken by the setting dashboard.forecast_method (mean, the default and the former behaviour, or a fitted straight line)
  const m = useForecastMethod().data?.method;
  const method: ForecastMethod = m === "linear" ? "linear" : "mean";
  const velocity = useMemo(() => weeklyVelocity(points, windowWeeks, method), [points, windowWeeks, method]);
  // contract 0.15.432: the velocity is coloured only when an admin turned it on in Settings > Dashboard
  const velTone = ragTone(useProgressRag().data?.items, "velocity", velocity);
  const forecast = useMemo(() => forecastFull(points, velocity), [points, velocity]);
  const [mode, setMode] = useState<"progress" | "burndown" | AgileMode>("progress");
  const burn = useMemo(() => burndownSeries(points, forecast), [points, forecast]);
  const last = series[series.length - 1];
  // the forecast is drawn as a dashed line from the last actual point to 100 % on the forecast date (only when it lies after the last point)
  const showForecast = forecast !== null && last !== undefined && last.actual < 100 && forecast > last.date;
  const dates = useMemo(() => (showForecast ? [...series.map((x) => x.date), forecast] : series.map((x) => x.date)), [series, showForecast, forecast]);
  const lastSnap = (snaps?.items ?? []).filter((s) => s.scope !== "region").sort((a, b) => (a.taken_on < b.taken_on ? 1 : -1))[0];
  const fmtDate = (iso: string | null) =>
    iso === null ? na() : new Intl.DateTimeFormat(i18n.language, { dateStyle: "medium" }).format(new Date(`${iso}T00:00:00Z`));

  const build = useMemo(
    () => (p: Palette, rtl: boolean) => ({
      textStyle: { fontFamily: FONT },
      aria: { enabled: true },
      tooltip: { trigger: "axis", valueFormatter: (v: unknown) => (typeof v === "number" ? pct(v) : na()) },
      legend: { top: 0, textStyle: { color: p.mute } },
      grid: { left: 16, right: 16, top: 32, bottom: 8, containLabel: true },
      xAxis: {
        type: "category",
        data: dates,
        axisLabel: { color: p.mute, hideOverlap: true },
        axisLine: { lineStyle: { color: p.line } },
      },
      yAxis: {
        type: "value",
        min: 0,
        max: 100,
        position: rtl ? "right" : "left",
        axisLabel: { color: p.mute, formatter: "{value}%" },
        splitLine: { lineStyle: { color: p.line } },
      },
      series: [
        {
          name: t("dash.scurve.planned"),
          type: "line",
          smooth: true,
          symbol: "none",
          lineStyle: { type: "dashed", color: p.mute, width: 2 },
          itemStyle: { color: p.mute },
          data: series.map((s) => s.planned),
          connectNulls: true,
        },
        {
          name: t("dash.scurve.actual"),
          type: "line",
          smooth: true,
          symbol: "circle",
          symbolSize: 5,
          lineStyle: { color: p.accent, width: 3 },
          itemStyle: { color: p.accent },
          areaStyle: { color: p.accent, opacity: 0.08 },
          data: series.map((s) => s.actual),
        },
        ...(showForecast
          ? [
              {
                name: t("dash.scurve.forecast"),
                type: "line",
                smooth: false,
                symbol: "none",
                lineStyle: { type: "dotted", color: p.accent, width: 2 },
                itemStyle: { color: p.accent },
                data: [...series.map((_, i) => (i === series.length - 1 ? series[i].actual : null)), 100],
                connectNulls: true,
              },
            ]
          : []),
      ],
    }),
    [series, dates, showForecast, t],
  );

  const buildBurn = useMemo(
    () => (p: Palette, rtl: boolean) => ({
      textStyle: { fontFamily: FONT },
      aria: { enabled: true },
      tooltip: { trigger: "axis", valueFormatter: (v: unknown) => (typeof v === "number" ? pct(v) : "–") },
      legend: { top: 0, textStyle: { color: p.mute } },
      grid: { left: 16, right: 16, top: 32, bottom: 8, containLabel: true },
      xAxis: { type: "category", data: burn.map((s) => s.date), axisLabel: { color: p.mute, hideOverlap: true }, axisLine: { lineStyle: { color: p.line } } },
      yAxis: { type: "value", min: 0, max: 100, inverse: false, position: rtl ? "right" : "left", axisLabel: { color: p.mute, formatter: "{value}%" }, splitLine: { lineStyle: { color: p.line } } },
      series: [
        { name: t("dash.scurve.ideal"), type: "line", symbol: "none", lineStyle: { type: "dashed", color: p.mute, width: 2 }, itemStyle: { color: p.mute }, data: burn.map((s) => s.ideal), connectNulls: true },
        { name: t("dash.scurve.remaining"), type: "line", symbol: "circle", symbolSize: 5, lineStyle: { color: p.accent, width: 3 }, itemStyle: { color: p.accent }, areaStyle: { color: p.accent, opacity: 0.08 }, data: burn.map((s) => s.remaining) },
        { name: t("dash.scurve.projected"), type: "line", symbol: "none", lineStyle: { type: "dotted", color: p.accent, width: 2 }, itemStyle: { color: p.accent }, data: burn.map((s) => s.projected), connectNulls: true },
      ],
    }),
    [burn, t],
  );

  return (
    <Card
      title={t(mode === "burndown" ? "dash.scurve.burndown_title" : AGILE_MODES.includes(mode as AgileMode) ? "dash.agile.title" : "dash.scurve.title")}
      testid="dash-scurve"
      aside={
        <Link to="/admin/settings/sla/weights" className="text-sm text-accent hover:underline">
          {t("dash.scurve.open_project_status")}
        </Link>
      }
      className="print:break-inside-avoid"
    >
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-mute">{t(mode === "burndown" ? "dash.scurve.burndown_hint" : AGILE_MODES.includes(mode as AgileMode) ? `dash.agile.hint_${mode}` : "dash.scurve.hint")}</p>
        <div role="group" aria-label={t("dash.scurve.view_label")} className="inline-flex flex-wrap overflow-hidden rounded-md border border-line text-sm" data-testid="dash-scurve-mode">
          {(["progress", "burndown", ...AGILE_MODES] as const).map((m) => (
            <button key={m} type="button" aria-pressed={mode === m} title={t(m === "progress" || m === "burndown" ? `dash.scurve.mode_${m}_hint` : `dash.agile.mode_${m}_hint`)} data-testid={`dash-scurve-mode-${m}`} className={`px-3 py-1 ${mode === m ? "bg-accent text-white" : "bg-card"}`} onClick={() => setMode(m)}>
              {t(m === "progress" || m === "burndown" ? `dash.scurve.mode_${m}` : `dash.agile.mode_${m}`)}
            </button>
          ))}
        </div>
      </div>
      {AGILE_MODES.includes(mode as AgileMode) ? (
        <AgileView mode={mode as AgileMode} windowWeeks={windowWeeks} />
      ) : series.length === 0 ? (
        <p className="py-6 text-center text-sm text-mute" data-testid="dash-scurve-empty">
          {t("dash.scurve.empty")}
        </p>
      ) : (
        <>
          <div className="mb-3 flex flex-wrap gap-2">
            <span className="card px-3 py-1.5 text-sm" data-testid="dash-scurve-actual">
              {t("dash.scurve.actual")} <b className="tnum">{pct(last?.actual ?? null)}</b>
            </span>
            <span className="card px-3 py-1.5 text-sm" data-testid="dash-scurve-planned">
              {t("dash.scurve.planned")} <b className="tnum">{pct(last?.planned ?? null)}</b>
            </span>
            <span className="card px-3 py-1.5 text-sm" data-testid="dash-scurve-spi">
              {t("dash.scurve.spi")} <b className="tnum">{lastSnap?.spi === null || lastSnap?.spi === undefined ? na() : lastSnap.spi.toFixed(3)}</b>
            </span>
            <span className={`card px-3 py-1.5 text-sm ${velTone ? RAG_CLASS[velTone] : ""}`} data-testid="dash-scurve-velocity" data-rag={velTone ?? undefined}>
              {t("dash.scurve.velocity")}{" "}
              <b className="tnum">
                {velocity === null ? na() : `${signed(Number(velocity.toFixed(1)))}${t("dash.scurve.per_week")}`}
              </b>
            </span>
            <span className="card px-3 py-1.5 text-sm" data-testid="dash-scurve-forecast">
              {t("dash.scurve.forecast")} <b className="tnum">{fmtDate(forecast)}</b>
            </span>
          </div>
          {mode === "progress" ? (
            <EChart
              build={build}
              height={260}
              label={t("dash.scurve.chart_label", {
                list: series.map((s) => `${s.date}: ${pct(s.actual)}`).join(", "),
              })}
              testid="dash-scurve-chart"
          />
          ) : (
            <EChart
              build={buildBurn}
              height={260}
              label={t("dash.scurve.burndown_chart_label", { list: burn.filter((s) => s.remaining !== null).map((s) => `${s.date}: ${pct(s.remaining)}`).join(", ") })}
              testid="dash-burndown-chart"
            />
          )}
          <p className="mt-2 text-xs text-mute" data-testid="dash-scurve-basis">
            {t("dash.scurve.basis", { n: series.length })}
          </p>
        </>
      )}
    </Card>
  );
}
