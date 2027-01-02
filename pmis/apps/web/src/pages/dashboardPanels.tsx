// Dashboard panels split out of Dashboard.tsx (SKILLS-FIX-20261218-26): counters, F13 sections,
// region health and pipeline-by-style. No behaviour change; Dashboard.tsx imports them back.
import { NoAccess } from "@/components/NoAccess";
import { PipelineFunnelBody, SitesTreemapBody } from "./dashboardCharts";
import { PipelineFlow, PipelineList, type PipeStyle } from "./dashboardPipelineStyles";
import { useState, type ComponentProps, type ReactNode, Fragment } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { Link } from "react-router-dom";
import { type Dashboard as Dash, type DashboardExtras } from "@/api/dashboard";
import { useRegions } from "@/api/sites";
import { useRegionHealth } from "@/api/x";
import { Pipeline } from "@/components/Pipeline";
import { cellClass, orderedVisible, type TabLayout } from "./dashboardLayout";
import { Card } from "./dashboardBits";
import { LoadingSkeleton } from '@/components/States';
import { Table } from '@/components/Table';
import { useDataGapSummary } from '@/api/dataGaps';

export type DashMilestone = Dash["pipeline"]["nodes"][number];
export const STATUSES = [
  "not_started",
  "in_progress",
  "on_hold",
  "completed",
  "cancelled",
] as const;
export const STATUS_TONE: Record<string, string> = {
  completed: "bg-doneBg text-doneInk",
  in_progress: "bg-openBg text-openInk",
  on_hold: "bg-waitBg text-waitInk",
  not_started: "bg-lockBg text-lockInk",
  cancelled: "bg-lateBg text-lateInk",
};
export const BAND_TONE: Record<string, string> = {
  green: "bg-doneBg text-doneInk",
  amber: "bg-waitBg text-waitInk",
  red: "bg-lateBg text-lateInk",
};
export const FONT = "Cairo, system-ui, sans-serif";


const BAND_CELL: Record<string, string> = {
  low: "bg-doneBg text-doneInk",
  medium: "bg-waitBg text-waitInk",
  high: "bg-lateBg text-lateInk",
  critical: "bg-lateBg text-lateInk font-bold",
};

/** F13 (owner decisions 2026-11-15): the sections added to the dashboard. Read only; each figure links to the grid it counts. */
/** F20 (contract 0.15.24): the counters, coloured by the saved KPI thresholds (dashboard settings). */
const COUNTER_TONE: Record<string, string> = {
  green: "bg-doneBg text-doneInk",
  amber: "bg-waitBg text-waitInk",
  red: "bg-lateBg text-lateInk",
  none: "text-mute",
};

export function CountersPanel({ ex }: { ex: DashboardExtras | undefined }) {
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
          <Table className="w-full text-sm" data-testid="dash-counters-stages">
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
          </Table>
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

export function F13Panel({
  ex,
  sitesLink,
}: {
  ex: DashboardExtras | undefined;
  sitesLink: (extra?: Record<string, string>) => string;
}) {
  const { t } = useTranslation();
  if (!ex)
    return (
      <LoadingSkeleton rows={3} testid="dash-f13-loading" height={683} />
    );
  const rm = ex.risk_matrix;
  const dq = ex.data_quality;
  const sw = ex.swap_relocation;
  const dec = ex.decisions;
  return (
    <div
      className="grid grid-cols-1 gap-3 print:gap-2 md:grid-cols-2 xl:grid-cols-4"
      data-testid="dash-f13"
    >
      <Card
        title={t("dash.f13.risk_title")}
        testid="dash-risk-matrix"
        className="min-w-0 xl:col-span-2 print:break-inside-avoid"
        aside={
          rm.available && (
            <Link
              to="/registers/risks"
              className="text-sm text-accent underline"
            >
              {t("dash.f13.open_risks_link")}
            </Link>
          )
        }
      >
        {!rm.available ? (
          <NoAccess testid="dash-f13-risk-no-access" reason={t("dash.f13.risk_unavailable")} />
        ) : (
          <>
            <p className="mb-2 text-xs text-mute">{t("dash.f13.risk_hint")}</p>
            <div className="overflow-x-auto">
            <Table
              className="w-full min-w-[18rem] table-fixed text-center text-sm"
              data-testid="dash-risk-grid"
            >
              <caption className="sr-only">{t("dash.f13.risk_title")}</caption>
              <thead>
                <tr>
                  <th className="p-1 text-start text-xs text-mute">
                    {t("dash.f13.probability")} / {t("dash.f13.impact")}
                  </th>
                  {[1, 2, 3, 4, 5].map((i) => (
                    <th key={i} className="p-1 text-xs text-mute">
                      {i}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {[5, 4, 3, 2, 1].map((p) => (
                  <tr key={p}>
                    <th className="p-1 text-start text-xs text-mute">{p}</th>
                    {[1, 2, 3, 4, 5].map((i) => {
                      const c = (rm.cells ?? []).find(
                        (x) => x.probability === p && x.impact === i,
                      );
                      return (
                        <td
                          key={i}
                          className={`h-9 rounded-sm tnum ${BAND_CELL[c?.band ?? "low"]}`}
                          data-testid={`dash-risk-cell-${p}-${i}`}
                          data-band={c?.band}
                          title={`${p} x ${i} = ${p * i}`}
                        >
                          {c?.count ?? 0}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </Table>
            </div>
            <div className="mt-2 flex flex-wrap gap-2 text-xs">
              {(rm.bands ?? []).map((b) => (
                <span key={b.band} className={`chip ${BAND_CELL[b.band]}`}>
                  {t(`dash.f13.band.${b.band}`)}: {b.count}
                </span>
              ))}
            </div>
            <p className="mt-2 text-sm" data-testid="dash-risk-open">
              {t("dash.f13.open_total", { n: rm.open_total ?? 0 })}
              {(rm.invalid_total ?? 0) > 0 && (
                <> · {t("dash.f13.invalid", { n: rm.invalid_total })}</>
              )}
            </p>
            <h3 className="mt-3 mb-1 text-sm font-semibold">
              {t("dash.f13.top_risks")}
            </h3>
            {(rm.top_open_risks ?? []).length === 0 ? (
              <p className="text-sm text-mute">{t("dash.f13.no_risks")}</p>
            ) : (
              <ol className="space-y-1 text-sm" data-testid="dash-risk-top">
                {(rm.top_open_risks ?? []).map((r) => (
                  <li
                    key={r.risk_code}
                    className="flex flex-wrap items-center gap-2"
                    data-testid="dash-risk-item"
                  >
                    <span className="font-mono text-xs">{r.risk_code}</span>
                    <span className="flex-1">{r.statement}</span>
                    <span className={`chip ${BAND_CELL[r.band]}`}>
                      {t(`dash.f13.band.${r.band}`)} {r.score}
                    </span>
                    {r.risk_owner && (
                      <span className="text-xs text-mute">
                        {t("dash.f13.owner", { owner: r.risk_owner })}
                      </span>
                    )}
                  </li>
                ))}
              </ol>
            )}
          </>
        )}
      </Card>

      <Card
        title={t("dash.f13.dq_title")}
        testid="dash-data-quality"
        className="print:break-inside-avoid"
      >
        {!dq.available ? (
          <NoAccess testid="dash-f13-dq-no-access" reason={t("dash.f13.dq_unavailable")} />
        ) : (
          <>
            <dl className="grid grid-cols-3 gap-2 text-center">
              <div>
                <dt className="text-xs text-mute">
                  {t("dash.f13.dq_checked")}
                </dt>
                <dd className="text-2xl font-bold tnum">
                  <Link to={sitesLink()}>{dq.sites_checked}</Link>
                </dd>
              </div>
              <div>
                <dt className="text-xs text-mute">
                  {t("dash.f13.dq_with_gaps")}
                </dt>
                <dd
                  className="text-2xl font-bold tnum"
                  data-testid="dash-dq-with-gaps"
                >
                  {dq.sites_with_gaps}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-mute">{t("dash.f13.dq_gaps")}</dt>
                <dd
                  className="text-2xl font-bold tnum"
                  data-testid="dash-dq-gaps"
                >
                  {dq.gaps_total}
                </dd>
              </div>
            </dl>
            {(dq.by_kind ?? []).length === 0 ? (
              <p className="mt-2 text-sm text-mute">{t("dash.f13.dq_none")}</p>
            ) : (
              <ul className="mt-2 space-y-1 text-sm">
                {(dq.by_kind ?? []).map((k) => (
                  <li
                    key={`${k.kind}|${k.field ?? ""}`}
                    className="flex justify-between gap-2"
                  >
                    <span>
                      {k.kind === "missing_field"
                        ? t("dash.f13.dq_missing_field", {
                            field: k.field ?? "",
                          })
                        : t("dash.f13.dq_missing_date")}
                    </span>
                    <b className="tnum">{k.count}</b>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </Card>

      <Card
        title={t("dash.f13.decisions_title")}
        testid="dash-decisions"
        className="print:break-inside-avoid"
      >
        {!dec.available ? (
          <NoAccess testid="dash-f13-decisions-no-access" reason={t("dash.f13.decisions_unavailable")} />
        ) : (
          <>
            {(dec.items ?? []).length === 0 ? (
              <p className="text-sm text-mute">{t("dash.f13.no_decisions")}</p>
            ) : (
              <ul
                className="space-y-2 text-sm"
                data-testid="dash-decision-list"
              >
                {(dec.items ?? []).map((d) => (
                  <li
                    key={d.risk_code}
                    className="flex flex-wrap items-start gap-2"
                    data-testid="dash-decision-item"
                    data-tag={d.tag}
                  >
                    <span
                      className={`chip ${d.tag === "act_now" ? "bg-lateBg text-lateInk" : "bg-waitBg text-waitInk"}`}
                    >
                      {t(`dash.f13.${d.tag}`)}
                    </span>
                    <span className="flex-1">{d.statement}</span>
                  </li>
                ))}
              </ul>
            )}
            <p className="mt-2 text-xs text-mute">
              {t("dash.f13.decisions_note")}
            </p>
          </>
        )}
      </Card>

      <Card
        title={t("dash.f13.sw_title")}
        testid="dash-swap"
        className="min-w-0 xl:col-span-2 print:break-inside-avoid"
      >
        {!sw.available ? (
          <NoAccess testid="dash-f13-sw-no-access" reason={t("dash.f13.sw_unavailable")} />
        ) : (
          <>
            <div className="overflow-x-auto" role="region" aria-label={t("dash.f13.sw_title")}>
            <Table className="w-full text-sm" data-testid="dash-swap-table">
              <caption className="sr-only">{t("dash.f13.sw_title")}</caption>
              <thead>
                <tr className="text-start text-mute">
                  <th className="text-start">{t("dash.f13.sw_scenario")}</th>
                  <th className="text-end">{t("dash.f13.sw_total")}</th>
                  <th className="text-end">
                    {t("dash.f13.overall.in_progress")}
                  </th>
                  <th className="text-end">
                    {t("dash.f13.overall.completed")}
                  </th>
                  <th className="text-end">{t("dash.f13.overall.on_hold")}</th>
                  <th className="text-end">
                    {t("dash.f13.overall.cancelled")}
                  </th>
                </tr>
              </thead>
              <tbody>
                {(sw.rows ?? []).map((r) => (
                  <tr
                    key={r.scenario}
                    className="border-t border-line"
                    data-testid="dash-swap-row"
                    data-scenario={r.scenario}
                  >
                    <td>{t(`dash.f13.scen.${r.scenario}`)}</td>
                    <td className="text-end tnum">
                      <Link
                        to={sitesLink({ scenario: r.scenario })}
                        className="underline"
                      >
                        {r.sites_total}
                      </Link>
                    </td>
                    <td className="text-end tnum">
                      {r.by_overall_status.in_progress}
                    </td>
                    <td className="text-end tnum">
                      {r.by_overall_status.completed}
                    </td>
                    <td className="text-end tnum">
                      {r.by_overall_status.on_hold}
                    </td>
                    <td className="text-end tnum">
                      {r.by_overall_status.cancelled}
                    </td>
                  </tr>
                ))}
              </tbody>
            </Table>
            </div>
            {(sw.unscenarioed ?? 0) > 0 && (
              <p className="mt-2 text-xs text-waitInk">
                {t("dash.f13.sw_unscenarioed", { n: sw.unscenarioed })}
              </p>
            )}
          </>
        )}
      </Card>
    </div>
  );
}

/** What a saved view of the dashboard keeps (0.15.49): the quick parameters; the filter tree is the key `advanced`. */

const REGION_HEALTH_TONE: Record<string, string> = { on_track: "bg-openBg text-openInk", at_risk: "bg-waitBg text-waitInk", off_track: "bg-lateBg text-lateInk" };

/** Item 12 (0.15.241): the region health card — the current-week Weekly-status health of every visible region, with the missing-update flag. */
export function RegionHealthCard({ d }: { d: Dash }) {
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

/** F20: the dashboard blocks of one tab in the order and visibility of the saved settings (a block the layout hides is not rendered). */
export function orderBlocks(
  layout: TabLayout | undefined,
  blocks: Record<string, ReactNode>,
  wrap?: (code: string, node: ReactNode) => ReactNode,
  pinFor?: (code: string) => ReactNode,
): ReactNode[] {
  const codes = orderedVisible(layout, Object.keys(blocks));
  const half = new Set(layout?.half ?? []);
  const sections = layout?.sections ?? {};
  const renderBlock = (code: string) => (wrap ? wrap(code, blocks[code]) : blocks[code]);
  // DB-R: without half-width cards or section headings the blocks render exactly as before; with them, two columns, a full-width card or a heading spans both
  if (!codes.some((c) => half.has(c) || sections[c]))
    return codes.map((code) =>
      pinFor ? (
        <div key={code} className="relative">
          {pinFor(code)}
          {renderBlock(code)}
        </div>
      ) : (
        <Fragment key={code}>{renderBlock(code)}</Fragment>
      ),
    );
  return [
    <div key="half-grid" className="grid gap-4 md:grid-cols-2" data-testid="dash-half-grid">
      {codes.map((code) => (
        <Fragment key={code}>
          {sections[code] && (
            <h2 className="mt-2 text-lg font-semibold md:col-span-2" data-testid={`dash-section-${code}`}>
              {sections[code]}
            </h2>
          )}
          <div className={`${cellClass(half.has(code))} relative`} data-testid={`dash-cell-${code}`} data-width={half.has(code) ? "half" : "full"}>
            {pinFor?.(code)}
            {renderBlock(code)}
          </div>
        </Fragment>
      ))}
    </div>,
  ];
}

/** Decision 36 item 5: the collapsed blocks of one user, remembered in this browser per user (view preference only). */
export const collapsedKey = (userId: string | undefined) => `dash.collapsed.${userId ?? "anon"}`;

export type DashStream = NonNullable<Dash["streams"]["items"][number]["counts"]>;
export type DelayItem = Dash["delay"]["items"][number];

/** A delay row in words: the period's party (or its named external party); unattributed days with their suggested party (Q7) or a data gap (Q181). */
export function delayName(t: TFunction, r: DelayItem): string {
  if (r.kind === "unattributed") {
    if (r.data_gap) return t("dash.delay.data_gap");
    const sug = r.suggested_party;
    if (!sug) return t("dash.delay.unattributed");
    const name =
      sug.kind === "default_type"
        ? t(`dash.delay.type.${sug.name}`, { defaultValue: sug.name })
        : sug.name;
    return `${t("dash.delay.unattributed")} (${t("dash.delay.suggested", { name })})`;
  }
  if (r.kind === "unassigned") return t("dash.delay.unassigned");
  if (r.kind === "default_type")
    return t(`dash.delay.type.${r.party}`, { defaultValue: r.party });
  if (r.kind === "period" && !r.external_party_id && r.period_party)
    return t(`dash.delay.period.${r.period_party}`, { defaultValue: r.party });
  return r.party;
}

/** DB-M: the body of the Pipeline card in the chosen style. Rings and Track are the Pipeline component; the others are in dashboardPipelineStyles. */
export function PipelineByStyle({
  style,
  d,
  nodes,
  label,
  onSelect,
  stats,
}: {
  style: PipeStyle;
  d: Dash;
  nodes: ComponentProps<typeof Pipeline>["nodes"];
  label: (m: ComponentProps<typeof Pipeline>["nodes"][number]) => string;
  onSelect: (code: string) => void;
  stats: (m: ComponentProps<typeof Pipeline>["nodes"][number]) => ReactNode;
}) {
  if (style === "funnel") return <PipelineFunnelBody d={d} />;
  if (style === "list") return <PipelineList nodes={nodes} label={label} onSelect={onSelect} stats={stats} />;
  if (style === "flow") return <PipelineFlow nodes={nodes} label={label} onSelect={onSelect} stats={stats} lateShare={(m) => { const n = d.pipeline.nodes.find((x) => x.code === m.code); return n && n.sites_total > 0 && n.overdue_open != null ? n.overdue_open / n.sites_total : null; }} />;
  return <Pipeline nodes={nodes} variant={style} label={label} onSelect={onSelect} stats={stats} />;
}

/** 202701021245: data gaps summary card — open findings by severity, SLA breaches and mine, linking to Settings > Data > Data gaps. */
export function DataGapsPanel() {
  const { t } = useTranslation();
  const summary = useDataGapSummary();
  if (!summary.data) return null;
  const open = (summary.data.by_status?.open ?? 0) + (summary.data.by_status?.acknowledged ?? 0);
  return (
    <Card title={t('dataGaps.title')} testid="dash-data-gaps">
      <div className="flex flex-wrap gap-2 text-sm">
        <span>{t('dataGaps.status_open')}: <strong>{open}</strong></span>
        <span>{t('dataGaps.severity_critical')}: <strong>{summary.data.by_severity?.critical ?? 0}</strong></span>
        <span>{t('dataGaps.severity_high')}: <strong>{summary.data.by_severity?.high ?? 0}</strong></span>
        <span>{t('dataGaps.sla_breached')}: <strong>{summary.data.sla_breached}</strong></span>
        <span>{t('dataGaps.mine_open')}: <strong>{summary.data.mine_open}</strong></span>
        <Link className="underline" to="/settings/data/data-gaps">{t('dataGaps.findings')}</Link>
      </div>
    </Card>
  );
}
