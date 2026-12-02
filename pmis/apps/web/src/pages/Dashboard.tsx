import { CardToolsHost } from "@/components/CardTools";
import { ChangeChip, PeriodCompareSelect } from "./dashboardPeriod";
import { changeOf, compareRefDate, parseCompare } from "@/lib/periodCompare";
import { Sparkline } from "./dashboardSpark";
import { ActivityCalendarCard } from "./dashboardActivity";
import { PipelineFunnelBody, SitesTreemapBody } from "./dashboardCharts";
import { PIPE_STYLES, PipelineFlow, PipelineList, effectivePipeStyle, isPhoneWidth, type PipeStyle } from "./dashboardPipelineStyles";
import { Check, ChevronDown, Download, Link2, MonitorPlay, PencilLine, Printer, RotateCcw, Share2 } from "lucide-react";
import { loadPref, savePref } from "@/lib/localPref";
import { useDashPrefs } from "@/lib/dashPrefs";
import { DashViewMenu } from "@/components/DashViewMenu";
import { useDownloadGate } from '@/lib/downloadGate';
import { useDashPrintSettings } from "@/api/dashPrint";
import { filterSummary } from "@/lib/dashPrint";
import { useDashKeyboardSettings } from "@/api/dashKeyboard";
import { useDashCardKeys, useDashStill } from "@/lib/dashKeys";
import { useDashCompareAllSettings } from "@/api/dashCompareAll";
import { DefaultFilterBar, useApplyDefaultFilter } from "./dashboardDefaultFilter";
import { useDashDefaultFilterSettings } from "@/api/dashDefaultFilter";
import { useDashEmptyStateSettings } from "@/api/dashEmptyState";
import { useDashNumberFormatSettings } from "@/api/dashNumberFormat";
import { setDashFormat, na } from "@/lib/dashFormat";
import { useEffect, useMemo, useState, type ComponentProps, type ReactNode, Fragment } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { fmtDate } from "@/lib/time";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { useMe } from "@/api/hooks";
import {
  downloadDashboard,
  useDashboard,
  useDashboardExtras,
  useDashboardOps,
  useSparklines,
  useProjectStatusByPhase,
  useIssuesTrend,
  useProjectStatusSnapshots,
  type Dashboard as Dash,
  type DashboardExtras,
  type DashboardQuery,
  type ExportFormat,
} from "@/api/dashboard";
import type { PipelineNode } from "@/api/types";
import { useRegions } from "@/api/sites";
import { useRegionHealth } from "@/api/x";
import { EChart, type Palette } from "@/components/EChart";
import { errText } from "@/components/FormDialog";
import { Pipeline } from "@/components/Pipeline";
import { SiteMap } from "@/components/SiteMap";
import { CustomWidgetCard } from "./dashboardCustomWidget";
import { ScreenSettingsLink } from "@/components/ScreenSettingsLink";
import { DashboardSkeleton } from "./DashboardSkeleton";
import { DashboardAlertsStrip } from "./DashboardAlertsStrip";
import { EmptyState } from "@/components/States";
import { useToast } from "@/components/Toast";
import { streamName } from "@/lib/streams";
import { tripoliToday } from "@/lib/today";
import { effectiveLayout, effectiveSpan, orderedVisible, type TabLayout } from "./dashboardLayout";
import { CardFrame, DashboardWidgets } from "./dashboardWidgets";
import { useMyDashboardLayouts } from "@/api/dashboardWidgets";
import {
  Bar,
  Card,
  Kpi,
  MiniShare,
  MoreLine,
  num,
  pct,
  signed,
} from "./dashboardBits";
import { OpsProcurementCard } from "./dashboardOps";
import { PsDetailTable } from "./dashboardPsTable";
import { WarehouseStockCard } from "./dashboardStock";
import { OpsPhaseCard } from "./dashboardPhase";
import { pareto, paretoOption, PARETO_MARKER, trendOption } from "./dashboardPareto";
import { PinnedViewsCard } from "./dashboardPins";
import { OpsScurveCard } from "./dashboardScurve";
import { OpsPermitsCard } from "./dashboardPermits";
import { OpsReadinessCard } from "./dashboardReadiness";
import { KpiDisciplinesCard } from "./dashboardKpis";
import { OpsScorecardCard } from "./dashboardScorecard";
import { OpsQualityCard } from "./dashboardQuality";
import { OpsApprovalsCard } from "./dashboardApprovals";
import { OpsChangesCard } from "./dashboardChanges";
import { OpsInvoicesCard, OpsStaleCard, OpsWarehouseCard } from "./dashboardL4";
import { HubCardsCard } from "./dashboardHubCards";
import { OpsFinanceCard } from "./dashboardFinance";
import { OpsCompareCard } from "./dashboardCompare";
import { QuickSiteFilters } from "./dashboardQuickFilters";
import { useDashboardSettings, useProgressRag } from "@/api/dashboardSettings";
import { RAG_CLASS, ragTone } from "@/lib/progressRag";
import { GoalsPanel } from "@/components/GoalsPanel";
import { SavedViews } from "@/components/SavedViews";
import { UnifiedFilter } from "@/components/UnifiedFilter";
import { decodeFilter, encodeFilter, type FilterTree } from "@/api/views";
import {
  DASH_TABS,
  readRemembered,
  resolveTab,
  allowedTabs,
  clampTab,
  tabView,
  teamTabs,
  writeRemembered,
  type DashTab,
} from "./dashboardTabs";
import { DateInput } from '@/components/DateInput';
import { ShareDashboardButton } from "@/components/DashboardShare";
import { NoAccess } from "./dashboardNoAccess";
import { useDashCtx } from "./dashboardCtx";
import { dashboardCards } from "./dashboardCards";
import { DashMilestone, STATUSES, STATUS_TONE, BAND_TONE, FONT, BAND_CELL, COUNTER_TONE, DASH_VIEW_EMPTY, REGION_HEALTH_TONE, type DashStream, type DelayItem, delayName } from "./dashboardShared";

/** What a saved view of the dashboard keeps (0.15.49): the quick parameters; the filter tree is the key `advanced`. */

export function Dashboard() {
  const ctx = useDashCtx();
  const { gate, t, i18n, ar, emptyCfg, issuesBy, setIssuesBy, nav, sp, dashPrefs, today, userId, tabsAllowed, dashSettings, myLayouts, savedCodes, widthDraft, setWidthDraft, customizing, setCustomizing, rag, cmp, barSticky, setBarSticky, advTree, refDate, dash, d, pd, dashPrint, cmpAll, cmpChip, prevRegion, prevStream, extras, ops, issuesTrend, sparks, snaps, psByPhase, exporting, linkCopied, setLinkCopied, format, setFormat, shareOpen, setShareOpen, preview, setPreview, pipeDefault, canExport, setParam, defFilter, selectTab, activeFilters, name, sites, doExport, statusRing, streamBars, slaBars, ownerBars, catPareto, reasonPareto, catBars, reasonBars, trendBars, delayBars, gauge, delayLabel, byCode, ms, regionName, ps, spiTone, gapTone, fc, basis, basisNote, mileKpi, printFilter, errorView, loadingView, nodes, pipeSetting, pipeStyle, q, tab } = ctx;
  if (ctx.loadingView) return ctx.loadingView;
  if (ctx.errorView) return ctx.errorView;
  return (
    <div className="space-y-4" data-testid="page-dashboard" data-dash-density={dashPrefs.density}>
      {dashPrint.filter_header && (
        <p className="hidden print:block" data-print-filter="1" data-testid="dash-print-filter">{printFilter}</p>
      )}
      {userId && <CardToolsHost userId={userId} filterText={dashPrint.filter_header ? printFilter : undefined} csv={dashPrint.card_csv} />}
      <header>
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="text-2xl font-bold">{t("dash.title")}</h1>
          {basis && (
            <span
              className={`chip ${basis.source === "live" ? "bg-doneBg text-doneInk" : "bg-waitBg text-waitInk"}`}
              data-testid="dash-basis"
              data-source={basis.source}
            >
              {t(`dash.basis.${basis.source}`, { date: basis.ref_date })}
            </span>
          )}
          {dash.isFetching && (
            <span className="text-sm text-mute" role="status">
              {t("common.loading")}
            </span>
          )}
          <span className="ms-auto print:hidden"><ScreenSettingsLink screen="dashboard" /></span>
        </div>
        <p className="text-mute">{t("dash.subtitle")}</p>
      </header>
      <DashboardAlertsStrip />

      {/* F6: the three sections, as tabs (the tab sets the view filter) */}
      <div
        role="tablist"
        aria-label={t("dash.tabs.label")}
        className="flex flex-wrap gap-2 print:hidden"
        data-testid="dash-tabs"
      >
        {DASH_TABS.filter((k) => tabsAllowed.includes(k)).map((k) => {
          const on = tab === k;
          const available =
            k === "pmo" ||
            !d ||
            (d.filters.views ?? []).some((v) => v.code === tabView(k));
          return (
            <button
              key={k}
              role="tab"
              aria-selected={on}
              disabled={!available}
              title={available ? undefined : t("dash.tabs.unavailable")}
              className={`btn ${on ? "btn-primary" : ""}`}
              data-testid={`dash-tab-${k}`}
              onClick={() => selectTab(k)}
            >
              {t(`dash.tabs.${k}`)}
            </button>
          );
        })}
      </div>

      {/* filters, reference date, export */}
      <div
        role="toolbar"
        aria-label={t("dash.filters.label")}
        className={`card flex flex-wrap items-end gap-3 p-3 print:hidden ${barSticky ? "sticky top-14 z-20 shadow" : ""}`}
        data-testid="dash-filters"
        data-sticky={barSticky ? "true" : "false"}
      >
        {/* 0.15.49: saved views of the dashboard keep the filter tree and the quick parameters (region, cluster, scenario, stream, view); the reference date is not saved */}
        <SavedViews
          screen="dashboard"
          value={{ region_id: q.region_id ?? "", cluster_code: q.cluster_code ?? "", scenario: q.scenario ?? "", project_phase: q.project_phase ?? "", stream: q.stream ?? "", view: tab === "pmo" ? (q.view ?? "") : "", ...(advTree ? { advanced: advTree } : {}) }}
          empty={DASH_VIEW_EMPTY}
          onApply={(v) => {
            const r = v as Record<string, unknown>;
            setParam({
              region_id: String(r.region_id ?? ""),
              cluster_code: String(r.cluster_code ?? ""),
              scenario: String(r.scenario ?? ""),
              project_phase: String(r.project_phase ?? ""),
              stream: String(r.stream ?? ""),
              ...(tab === "pmo" ? { view: String(r.view ?? "") } : {}),
              adv: encodeFilter(r.advanced as FilterTree | undefined),
            });
          }}
        />
        <div className="text-sm">
          <div>
            <UnifiedFilter
              screen="dashboard"
              value={advTree}
              onChange={(tree) => setParam({ adv: encodeFilter(tree) })}
              onClearAll={() => setParam({ adv: "", region_id: "", cluster_code: "", scenario: "", project_phase: "" })}
              extras={[
                { key: "region_id", label: t("dash.filters.region"), kind: "text", hidden: true, value: q.region_id ?? "", set: (v) => setParam({ region_id: v }), chip: `${t("dash.filters.region")}: ${(d?.filters.regions ?? []).map((r) => (String(r.id) === q.region_id ? (ar && r.name_ar ? r.name_ar : r.name_en) : "")).join("") || q.region_id}` },
                { key: "cluster_code", label: t("dash.filters.cluster"), kind: "text", hidden: true, value: q.cluster_code ?? "", set: (v) => setParam({ cluster_code: v }), chip: `${t("dash.filters.cluster")}: ${q.cluster_code}` },
                { key: "scenario", label: t("dash.filters.scenario"), kind: "text", hidden: true, value: q.scenario ?? "", set: (v) => setParam({ scenario: v }), chip: `${t("dash.filters.scenario")}: ${q.scenario ? t(`scenario.${q.scenario}`) : ""}` },
                { key: "project_phase", label: t("dash.filters.phase"), kind: "text", hidden: true, value: q.project_phase ?? "", set: (v) => setParam({ project_phase: v }), chip: `${t("dash.filters.phase")}: ${q.project_phase}` },
              ]}
            />
          </div>
        </div>
        <label className="text-sm font-semibold" title={t("dash.filters.phase_hint")}>
          {t("dash.filters.phase")}
          <select
            className="input mt-1 w-auto font-normal"
            data-testid="dash-filter-phase"
            value={q.project_phase}
            onChange={(e) => setParam({ project_phase: e.target.value })}
          >
            <option value="">{t("dash.filters.all_phases")}</option>
            {(d?.filters.phases ?? []).map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </select>
        </label>
        <label className="text-sm font-semibold">
          {t("dash.filters.stream")}
          <select
            className="input mt-1 w-auto font-normal"
            data-testid="dash-filter-stream"
            value={q.stream}
            onChange={(e) => setParam({ stream: e.target.value })}
          >
            <option value="">{t("dash.filters.all_streams")}</option>
            {(d?.filters.streams ?? []).map((s) => (
              <option key={s.code} value={s.code}>
                {streamName(t, i18n.language, s)}
              </option>
            ))}
          </select>
        </label>
        <label className="text-sm font-semibold">
          {t("dash.filters.view")}
          <select
            className="input mt-1 w-auto font-normal"
            data-testid="dash-filter-view"
            disabled={tab !== "pmo"}
            value={q.view}
            onChange={(e) => setParam({ view: e.target.value })}
          >
            <option value="">{t("dash.filters.all_views")}</option>
            {(d?.filters.views ?? []).map((v) => (
              <option key={v.code} value={v.code}>
                {name(v)}
              </option>
            ))}
          </select>
        </label>
        <QuickSiteFilters tree={advTree} onChange={(tree) => setParam({ adv: encodeFilter(tree) })} />
        <label className="text-sm font-semibold">
          {t("dash.ref_date")}
          <DateInput
            className="input mt-1 w-auto font-normal"
            data-testid="dash-ref-date"
            max={today}
            value={refDate}
            onChange={(e) =>
              setParam({
                ref_date:
                  e.target.value && e.target.value < today
                    ? e.target.value
                    : "",
              })
            }
          />
        </label>
        <PeriodCompareSelect value={cmp} onChange={(v) => { if (cmpAll.remember && userId) savePref(`dash.compare.${userId}`, v); setParam({ cmp: v }); }} />
        <DashViewMenu />
        <button
          type="button"
          className="btn"
          data-testid="dash-bar-sticky"
          aria-pressed={barSticky}
          title={t("dash.compare.sticky_hint")}
          onClick={() => { const n = !barSticky; setBarSticky(n); savePref("dash.filtersSticky", n); }}
        >
          {t(barSticky ? "dash.compare.sticky_on" : "dash.compare.sticky_off")}
        </button>
        <button
          className="btn"
          data-testid="dash-today"
          disabled={!q.ref_date}
          onClick={() => setParam({ ref_date: "" })}
        >
          {t("dash.today")}
        </button>
        <span className="ms-auto flex flex-wrap items-center gap-2">
          {defFilter.enabled && userId && <DefaultFilterBar user={userId} sp={sp} banner={defFilter.banner} onClear={() => setParam({ region_id: "", cluster_code: "", scenario: "", project_phase: "", adv: "", stream: "", view: "" })} />}
          {activeFilters > 0 && (
            <button
              className="btn"
              data-testid="dash-reset"
              onClick={() =>
                setParam({
                  ref_date: "",
                  region_id: "",
                  cluster_code: "",
                  scenario: "",
                  project_phase: "",
                  adv: "",
                  stream: "",
                  view: "",
                  cmp: "",
                })
              }
            >
              <RotateCcw size={16} />
              {t("dash.reset")}
            </button>
          )}
          {/* P2: the six output buttons live in one menu; the controls and their test ids are unchanged, only closed (hidden, not removed) */}
          <span className="relative print:hidden" data-testid="dash-share-wrap">
            <button
              type="button"
              className="btn"
              data-testid="dash-share"
              aria-haspopup="true"
              aria-expanded={shareOpen}
              onClick={() => setShareOpen((o) => !o)}
            >
              <Share2 size={16} />
              {t("dash.share_menu")}
              <ChevronDown size={14} aria-hidden />
            </button>
            <div
              role="group"
              aria-label={t("dash.share_menu")}
              data-testid="dash-share-panel"
              className={`${shareOpen ? "flex" : "hidden"} absolute end-0 top-full z-30 mt-1 min-w-56 flex-col gap-1 rounded-lg border border-line bg-surface p-2 shadow-lg`}
            >
              <ShareDashboardButton sp={sp} inMenu />
              <Link className="btn justify-start" data-testid="dash-tv" to={`/dashboard?${new URLSearchParams([...sp.entries(), ["tv", "1"]]).toString()}`}>
                <MonitorPlay size={16} />
                {t("dash.tv")}
              </Link>
              <button
                className="btn justify-start"
                data-testid="dash-copy-link"
                title={t("dash.copy_link_hint")}
                onClick={() => {
                  // the address already carries the tab and every filter; it opens after the normal sign-in and the reader's own permissions apply
                  void navigator.clipboard?.writeText(window.location.href).then(() => {
                    setLinkCopied(true);
                    window.setTimeout(() => setLinkCopied(false), 2000);
                  });
                }}
              >
                {linkCopied ? <Check size={16} /> : <Link2 size={16} />}
                {linkCopied ? t("dash.link_copied") : t("dash.copy_link")}
              </button>
              <Link
                className="btn justify-start"
                to="/dashboard/manual-items"
                data-testid="dash-manual-link"
              >
                <PencilLine size={16} />
                {t("dash.manual_link")}
              </Link>
              {canExport && (
                <>
                  <label className="flex items-center justify-between gap-2 px-1 text-sm text-mute">
                    {t("dash.export_format")}
                    <select
                      className="input w-auto"
                      aria-label={t("dash.export_format")}
                      data-testid="dash-export-format"
                      value={format}
                      onChange={(e) => {
                        setFormat(e.target.value as ExportFormat);
                        savePref("dash.exportFormat", e.target.value);
                      }}
                    >
                      {(["xlsx", "csv"] as const).map((f) => (
                        <option key={f} value={f}>
                          {t(`dash.format.${f}`)}
                        </option>
                      ))}
                    </select>
                  </label>
                  <button
                    className="btn justify-start print:hidden"
                    data-testid="dash-print"
                    disabled={gate.exportLocked}
                    title={gate.note(gate.exportLocked)}
                    onClick={() => window.print()}
                  >
                    <Printer size={16} />
                    {t("dash.print")}
                  </button>
                  <button
                    className="btn btn-primary justify-start"
                    data-testid="dash-export"
                    disabled={exporting || !d}
                    onClick={doExport}
                  >
                    <Download size={16} />
                    {t("dash.export")}
                  </button>
                </>
              )}
            </div>
          </span>
        </span>
        {!!basis?.snapshot_dates?.length && (
          <div
            className="flex w-full flex-wrap items-center gap-2 text-sm"
            data-testid="dash-snapshots"
          >
            <span className="text-mute">{t("dash.snapshots")}</span>
            {basis.snapshot_dates.slice(0, 6).map((s) => {
              const kind = basis.snapshot_kinds?.find(
                (k) => k.date === s,
              )?.kind;
              return (
                <button
                  key={s}
                  className={`chip border border-line ${refDate === s ? "bg-accentSoft text-accentText" : "bg-card"}`}
                  data-testid={`dash-snapshot-${s}`}
                  data-kind={kind ?? ""}
                  onClick={() => setParam({ ref_date: s })}
                >
                  <span className="mono">{s}</span>
                  {kind && (
                    <span
                      className="ms-1 text-mute"
                      data-testid={`dash-snapshot-kind-${s}`}
                    >
                      · {t(`dash.snapshot_kind.${kind}`)}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {basis?.note && (
        <p
          role="note"
          className="rounded-md border border-line bg-waitBg p-3 text-sm text-waitInk"
          data-testid="dash-basis-note"
        >
          {t(`dash.basis_note.${basis.source}`, { date: basis.ref_date })}
        </p>
      )}
      {d && (d.meta.central_items_hidden ?? 0) > 0 && (
        <p
          role="note"
          className="text-sm text-mute"
          data-testid="dash-central-hidden"
        >
          {t("dash.central_hidden", { n: d.meta.central_items_hidden })}
        </p>
      )}
      {dashSettings.data && (
        <DashboardWidgets
          tab={tab}
          cards={dashSettings.data.catalogue.cards.map((c) => ({
            code: c.code,
            label: (i18n.language === "ar" && c.label_ar) || c.label_en,
          }))}
          personal={myLayouts.data}
          versions={Object.fromEntries(
            Object.entries(myLayouts.data ?? {}).map(([k, v]) => [k, v.version]),
          )}
          global={dashSettings.data.tabs}
          draftWidths={widthDraft}
          onDraftWidths={setWidthDraft}
          onOpenChange={setCustomizing}
        />
      )}
      {d && d.headline.sites_total === 0 && (
        <EmptyState
          title={emptyCfg.empty_actions && activeFilters > 0 ? t("dash.empty_filtered") : t("dash.empty_no_sites")}
          action={emptyCfg.empty_actions && activeFilters > 0 ? (
            <button className="btn" data-testid="dash-empty-clear" onClick={() => setParam({ ref_date: "", region_id: "", cluster_code: "", scenario: "", project_phase: "", adv: "", stream: "", view: "", cmp: "" })}>
              <RotateCcw size={16} />
              {t("dash.reset")}
            </button>
          ) : undefined}
        />
      )}

      {!d ? (
        <p className="text-mute" role="status" data-testid="dash-loading">
          {t("common.loading")}
        </p>
      ) : (
        <>
          {/* F20 (owner default 2026-11-15): the counters card is on the PMO tab only, until the tab's layout is saved in the settings. */}
          <div className="grid grid-cols-1 gap-4 md:grid-cols-6" data-testid="dash-card-grid">
          {orderBlocks(
            effectiveLayout(tab, myLayouts.data, dashSettings.data?.tabs),
            dashboardCards(ctx),
            {
              widths: widthDraft ?? myLayouts.data?.[tab]?.widths,
              editing: customizing,
              labelOf: Object.fromEntries((dashSettings.data?.catalogue.cards ?? []).map((c) => [c.code, (i18n.language === "ar" && c.label_ar) || c.label_en])),
              onSpan: (code, n) => setWidthDraft({ ...(widthDraft ?? myLayouts.data?.[tab]?.widths ?? {}), [code]: n }),
            },
          )}
          </div>
        </>
      )}
    </div>
  );
}

/** Item 12 (0.15.241): the region health card — the current-week Weekly-status health of every visible region, with the missing-update flag. */
/** F20: the dashboard blocks of one tab in the order and visibility of the saved settings (a block the layout hides is not rendered). */
function orderBlocks(
  layout: TabLayout | undefined,
  blocks: Record<string, ReactNode>,
  frame: { widths: Record<string, number> | undefined; editing: boolean; labelOf: Record<string, string>; onSpan: (code: string, span: number) => void },
): ReactNode[] {
  const codes = orderedVisible(layout, Object.keys(blocks));
  const half = layout?.half ?? [];
  const sections = layout?.sections ?? {};
  const spanFor = (code: string) => effectiveSpan(frame.widths, half, code);
  // One width model: a card spans 2, 3, 4 or 6 of the 6 columns; DB-R half-width cards are spans of 3 and a section heading spans the row. Without half cards,
  // spans or headings the blocks render as before, each in its frame.
  const grouped = codes.some((c) => half.includes(c) || sections[c]);
  const cards = codes.map((code) => {
    const frameEl = (
      <CardFrame key={code} code={code} label={frame.labelOf[code] ?? code} span={spanFor(code)} editing={frame.editing} onSpan={(n) => frame.onSpan(code, n)}>
        {blocks[code]}
      </CardFrame>
    );
    if (!grouped) return frameEl;
    return (
      <Fragment key={code}>
        {sections[code] && (
          <h2 className="mt-2 text-lg font-semibold md:col-span-6" data-testid={`dash-section-${code}`}>
            {sections[code]}
          </h2>
        )}
        <div className="contents" data-testid={`dash-cell-${code}`} data-width={spanFor(code) === 6 ? "full" : "half"}>
          {frameEl}
        </div>
      </Fragment>
    );
  });
  return grouped ? [<div key="half-grid" className="contents" data-testid="dash-half-grid">{cards}</div>] : cards;
}
