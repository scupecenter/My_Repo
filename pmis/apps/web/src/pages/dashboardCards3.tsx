/* N-025/N-055: split out of Dashboard.tsx as a pure move; behaviour unchanged. */
import type { DashCtx } from "./dashboardCtx";
import { Sparkline } from "./dashboardSpark";
import { SitesTreemapBody } from "./dashboardCharts";
import { na } from "@/lib/dashFormat";
import { useState, type ReactNode } from "react";
import { NoAccess } from "@/components/NoAccess";
import { useTranslation } from "react-i18next";
import { fmtDate } from "@/lib/time";
import { Link } from "react-router-dom";
import { useRegions } from "@/api/sites";
import { useRegionHealth } from "@/api/x";
import { GoalsPanel } from "@/components/GoalsPanel";
import { STATUSES, REGION_HEALTH_TONE } from "./dashboardShared";

import { type DashboardExtras } from "@/api/dashboard";
import { COUNTER_TONE } from "./dashboardShared";
import { type Dashboard as Dash } from "@/api/dashboard";
import { Bar, Card, MiniShare, num, pct } from "./dashboardBits";
import { RAG_TONE } from "@/lib/rag";
import { LoadingSkeleton } from '@/components/States';
export function card_counters(c: DashCtx): ReactNode {
  const { extras } = c;
  return <CountersPanel ex={extras.data} />;
}

export function card_goals(c: DashCtx): ReactNode {
  return <GoalsPanel />;
}

export function card_regions(c: DashCtx): ReactNode {
  const { t, i18n, dash, d, cmpChip, prevRegion, sparks, sites, regionName } = c;
  return (
                <>
                  {/* regions */}
                  <Card title={t("dash.regions.title")} testid="dash-regions">
                    <div className="overflow-x-auto">
                      <table className="w-full min-w-[640px] text-sm">
                        <thead>
                          <tr className="text-mute">
                            <th className="py-1 text-start">
                              {t("sites.region")}
                            </th>
                            <th className="px-2 text-end">
                              {t("dash.regions.sites")}
                            </th>
                            {STATUSES.slice(0, 4).map((s) => (
                              <th key={s} className="px-2 text-end">
                                {t(`status.${s}`)}
                              </th>
                            ))}
                            <th className="px-2 text-end">
                              {t("dash.regions.late")}
                            </th>
                            <th className="px-2 text-start">
                              {t("dash.regions.progress")}
                            </th>
                            <th className="px-2 text-end">
                              {t("dash.regions.forecast")}
                            </th>
                            <th className="px-2 text-end">
                              {t("dash.regions.health")}
                            </th>
                          </tr>
                        </thead>
                        <tbody>
                          {d.regions.items.map((r) => (
                            <tr
                              key={r.region_id}
                              className="border-t border-line"
                              data-testid={`dash-region-${r.region_id}`}
                            >
                              <td className="py-1">
                                {/* ENG-19 (0.15.4918): the worst site health of the region (null while every site-health context is off) */}
                                {r.site_health && r.site_health !== "null" && (
                                  <span
                                    className={`chip me-1 ${RAG_TONE[r.site_health]}`}
                                    data-testid={`dash-region-site-health-${r.region_id}`}
                                    data-colour={r.site_health}
                                    title={t("dash.regions.site_health_hint")}
                                  >
                                    {t("dash.regions.site_health")}
                                  </span>
                                )}
                                <Link
                                  className="font-semibold hover:underline"
                                  to={`/sites?region_id=${r.region_id}`}
                                >
                                  {regionName(r)}
                                </Link>
                              </td>
                              <td className="px-2 text-end tnum">
                                {num(r.sites_total)}
                                {cmpChip(`dash-region-${r.region_id}-sites-change`, r.sites_total, prevRegion(r.region_id)?.sites_total)}
                              </td>
                              {STATUSES.slice(0, 4).map((s) => (
                                <td key={s} className="px-2 text-end tnum">
                                  {num(r.by_overall_status?.[s] ?? 0)}
                                  {cmpChip(`dash-region-${r.region_id}-${s}-change`, r.by_overall_status?.[s] ?? 0, prevRegion(r.region_id) ? (prevRegion(r.region_id)?.by_overall_status?.[s] ?? 0) : null)}
                                  <MiniShare part={r.by_overall_status?.[s] ?? 0} total={r.sites_total} />
                                </td>
                              ))}
                              <td className="px-2 text-end tnum">
                                {num(r.late ?? 0)}
                                {cmpChip(`dash-region-${r.region_id}-late-change`, r.late ?? 0, prevRegion(r.region_id) ? (prevRegion(r.region_id)?.late ?? 0) : null, "", false)}
                                <MiniShare part={r.late ?? 0} total={r.sites_total} tone="bg-late" />
                              </td>
                              <td className="min-w-32 px-2">
                                <div className="flex items-center gap-2">
                                  <div className="flex-1">
                                    <Bar value={r.progress_pct} />
                                  </div>
                                  <span className="tnum">
                                    {pct(r.progress_pct)}
                                  </span>
                                  {cmpChip(`dash-region-${r.region_id}-progress-change`, r.progress_pct, prevRegion(r.region_id)?.progress_pct, " pt", true)}
                                  <Sparkline points={sparks.data?.regions.find((x) => x.region_id === Number(r.region_id))?.points} testid={`dash-spark-region-${r.region_id}`} width={56} />
                                </div>
                              </td>
                              <td className="px-2 text-end tnum" data-testid={`dash-region-forecast-${r.region_id}`}>
                                {fmtDate(r.forecast_date, i18n.language) || na()}
                              </td>
                              <td className="px-2 text-end tnum">
                                {r.health_score == null
                                  ? na()
                                  : num(Number(r.health_score.toFixed(0)))}
                                {cmpChip(`dash-region-${r.region_id}-health-change`, r.health_score == null ? null : Number(r.health_score.toFixed(0)), prevRegion(r.region_id)?.health_score == null ? null : Number((prevRegion(r.region_id)?.health_score ?? 0).toFixed(0)), "", true)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </Card>
                </>
              );
}

export function card_region_health(c: DashCtx): ReactNode {
  const { d } = c;
  return <RegionHealthCard d={d} />;
}

function RegionHealthCard({ d }: { d: Dash }) {
  const { t, i18n } = useTranslation();
  // DB-M: the treemap of sites by region and status is a style of this card
  const [style, setStyle] = useState<"list" | "treemap">("list");
  const q = useRegionHealth();
  const regions = useRegions();
  const name = (id: number) => { const r = regions.data?.find((x) => x.id === id); return (i18n.language === "ar" && r?.name_ar) || r?.name_en || String(id); };
  return (
    <Card
      title={t("dash.region_health.title")}
      testid="dash-region-health"
      aside={
        <span role="radiogroup" aria-label={t("dash.region_health.style")} className="inline-flex overflow-hidden rounded-md border border-line" data-testid="dash-region-health-style">
          {(["list", "treemap"] as const).map((v) => (
            <button
              key={v}
              type="button"
              role="radio"
              aria-checked={style === v}
              data-testid={`dash-region-health-style-${v}`}
              className={`px-2 py-1 text-xs ${style === v ? "bg-accentSoft text-accentText font-semibold" : "bg-card text-ink"}`}
              onClick={() => setStyle(v)}
            >
              {t(`dash.region_health.style_${v}`)}
            </button>
          ))}
        </span>
      }
    >
      {style === "treemap" ? (
        <div data-testid="dash-treemap">
          <SitesTreemapBody d={d} />
        </div>
      ) : !q.data ? (
        <LoadingSkeleton rows={3} testid="dash-region-health-loading" height={144} />
      ) : (
        <>
          <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {q.data.items.map((r) => (
              <li
                key={r.region_id}
                className="flex items-center gap-2 rounded-lg border border-line px-2 py-1"
                data-testid={`dash-region-health-${r.region_id}`}
                data-health={r.health ?? "missing"}
              >
                <span className="font-semibold">{name(r.region_id)}</span>
                {r.health ? (
                  <span className={`chip ${REGION_HEALTH_TONE[r.health]}`} data-testid={`dash-region-health-chip-${r.region_id}`}>
                    {t(`weekly.health_${r.health}`)}
                  </span>
                ) : (
                  <span className="chip bg-waitBg text-waitInk" data-testid={`dash-region-health-chip-${r.region_id}`}>
                    {t("weekly.missing_update")}
                  </span>
                )}
              </li>
            ))}
          </ul>
          <p className="mt-2 text-sm">
            <Link className="hover:underline" to="/status-updates" data-testid="dash-region-health-link">
              {t("dash.region_health.open")}
            </Link>
            <span className="text-mute"> · {t("dash.region_health.week", { date: q.data.week_start })}</span>
          </p>
        </>
      )}
    </Card>
  );
}

function CountersPanel({ ex }: { ex: DashboardExtras | undefined }) {
  const { t, i18n } = useTranslation();
  if (!ex)
    return (
      <LoadingSkeleton rows={3} testid="dash-counters-loading" height={206} />
    );
  const c = ex.counters;
  if (!c.available) {
    return (
      <Card
        title={t("dash.counters.title")}
        testid="dash-counters"
        className="print:break-inside-avoid"
      >
        <NoAccess />
      </Card>
    );
  }
  const kpis = c.kpis ?? [];
  const stages = c.sla_by_stage ?? [];
  const totals = c.sla_totals;
  const stageName = (s: { stage_name: string; stage_name_ar: string }) =>
    i18n.language.startsWith("ar") ? s.stage_name_ar : s.stage_name;
  const unitText = (k: { unit: string; value: number | null }) =>
    k.value === null
      ? t("dash.counters.pending")
      : k.unit === "pct"
        ? `${k.value}%`
        : k.unit === "days"
          ? `${k.value} ${t("dash.counters.days")}`
          : `${k.value}`;
  return (
    <Card
      title={t("dash.counters.title")}
      testid="dash-counters"
      className="xl:col-span-2 print:break-inside-avoid"
    >
      <p className="mb-3 text-sm text-mute">{t("dash.counters.hint")}</p>
      <ul className="grid gap-2 md:grid-cols-3" data-testid="dash-counter-kpis">
        {kpis.map((k) => (
          <li
            key={k.code}
            className={`rounded p-2 ${COUNTER_TONE[k.colour] ?? COUNTER_TONE.none}`}
            data-testid={`dash-counter-${k.code}`}
            data-colour={k.colour}
          >
            <div className="text-xs">{t(`dash.counters.kpi.${k.code}`)}</div>
            <div className="text-xl font-bold">{unitText(k)}</div>
            <div className="text-xs">
              {t("dash.counters.thresholds", {
                green: k.green,
                amber: k.amber,
                colour: t(`dash.counters.colour.${k.colour}`),
              })}
            </div>
          </li>
        ))}
      </ul>
      {totals && (
        <p className="mt-3 text-sm" data-testid="dash-counters-totals">
          {t("dash.counters.totals", {
            open: totals.open_tasks,
            breach: totals.breach,
            at_risk: totals.at_risk,
          })}
        </p>
      )}
      {stages.length > 0 && (
        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-sm" data-testid="dash-counters-stages">
            <caption className="sr-only">
              {t("dash.counters.stage_caption")}
            </caption>
            <thead>
              <tr className="text-mute">
                <th scope="col" className="text-start font-normal">
                  {t("dash.counters.stage")}
                </th>
                <th scope="col" className="font-normal">
                  {t("dash.counters.open")}
                </th>
                <th scope="col" className="font-normal">
                  {t("dash.counters.breach")}
                </th>
                <th scope="col" className="font-normal">
                  {t("dash.counters.at_risk")}
                </th>
              </tr>
            </thead>
            <tbody>
              {stages.map((s) => (
                <tr
                  key={s.stage_code}
                  data-testid={`dash-counter-stage-${s.stage_code}`}
                >
                  <th scope="row" className="text-start font-normal">
                    {stageName(s)}
                  </th>
                  <td className="text-center">{s.open_tasks}</td>
                  <td
                    className={`text-center ${s.breach > 0 ? COUNTER_TONE.red : ""}`}
                  >
                    {s.breach}
                  </td>
                  <td className="text-center">{s.at_risk}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {c.pending_kpis && c.pending_kpis.length > 0 && (
        <p
          className="mt-3 text-xs text-mute"
          data-testid="dash-counters-pending"
        >
          {t("dash.counters.pending_note", { n: c.pending_kpis.length })}
        </p>
      )}
    </Card>
  );
}
