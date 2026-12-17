/* N-025/N-055: split out of Dashboard.tsx as a pure move; behaviour unchanged. */
import { ChangeChip } from "./dashboardPeriod";
import { changeOf, compareRefDate, parseCompare } from "@/lib/periodCompare";
import { effectivePipeStyle, isPhoneWidth, type PipeStyle } from "./dashboardPipelineStyles";
import { loadPref, savePref } from "@/lib/localPref";
import { useDashPrefs } from "@/lib/dashPrefs";
import { useDownloadGate } from '@/lib/downloadGate';
import { useDashPrintSettings } from "@/api/dashPrint";
import { filterSummary } from "@/lib/dashPrint";
import { useDashKeyboardSettings } from "@/api/dashKeyboard";
import { useDashCardKeys, useDashStill } from "@/lib/dashKeys";
import { useDashCompareAllSettings } from "@/api/dashCompareAll";
import { useApplyDefaultFilter } from "./dashboardDefaultFilter";
import { useDashDefaultFilterSettings } from "@/api/dashDefaultFilter";
import { useDashEmptyStateSettings } from "@/api/dashEmptyState";
import { useDashNumberFormatSettings } from "@/api/dashNumberFormat";
import { setDashFormat, na } from "@/lib/dashFormat";
import { useEffect, useMemo, useRef, useState } from "react";
import { useFlowSettings } from "@/api/dashboardFlow";
import { useTranslation } from "react-i18next";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { useMe } from "@/api/hooks";
import { downloadDashboard, useDashboard, useDashboardExtras, useDashboardOps, useSparklines, useProjectStatusByPhase, useIssuesTrend, useProjectStatusSnapshots, type DashboardQuery, type ExportFormat } from "@/api/dashboard";
import type { PipelineNode } from "@/api/types";
import { EChart, type Palette } from "@/components/EChart";
import { errText } from "@/components/FormDialog";
import { ScreenSettingsLink } from "@/components/ScreenSettingsLink";
import { DashboardSkeleton } from "./DashboardSkeleton";
import { EmptyState } from "@/components/States";
import { useToast } from "@/components/Toast";
import { streamName } from "@/lib/streams";
import { tripoliToday } from "@/lib/today";
import { useMyDashboardLayouts } from "@/api/dashboardWidgets";
import { Kpi, pct, signed } from "./dashboardBits";
import { pareto, paretoOption, PARETO_MARKER, trendOption } from "./dashboardPareto";
import { useDashboardSettings, useProgressRag } from "@/api/dashboardSettings";
import { ragTone } from "@/lib/progressRag";
import { decodeFilter, encodeFilter } from "@/api/views";
import { DASH_TABS, readRemembered, resolveTab, allowedTabs, clampTab, tabView, teamTabs, writeRemembered, type DashTab } from "./dashboardTabs";
import { DashMilestone, STATUSES, FONT, type DashStream, type DelayItem, delayName } from "./dashboardShared";
import { makeSetParams } from "@/lib/searchParams";
import type { OpsCompare } from "./dashboardL4";

/** Decision 36 item 5: the collapsed blocks of one user, remembered in this browser per user (view preference only). */
const collapsedKey = (userId: string | undefined) => `dash.collapsed.${userId ?? "anon"}`;

export function useDashCtx() {
  const gate = useDownloadGate();
  // DB-P12: one number format for every figure of the page (Settings > Screens > Dashboard)
  const numFmt = useDashNumberFormatSettings();
  const { t, i18n } = useTranslation();
  const ar = i18n.language === "ar";
  const emptyCfg = useDashEmptyStateSettings();
  setDashFormat({ grouping: numFmt.grouping, arabicDigits: numFmt.arabic_digits, na: emptyCfg.na_label ? t("dash.na_short") : "" });
  const [issuesBy, setIssuesBy] = useState<"owner" | "category" | "reason" | "trend">("owner");
  const toast = useToast();
  const nav = useNavigate();
  const [sp, setSp] = useSearchParams();
  const me = useMe(true);
  const { prefs: dashPrefs, set: setDashPrefs, reset: resetDashPrefs } = useDashPrefs();
  const today = tripoliToday();
  const userId = me.data?.user?.id;
  // F6: the tab (PMO, CW, TE) is the view filter; an explicit ?tab= wins, then the team, then the last tab used
  // 0163: the role limits the tabs (Settings > Roles); a tab outside them is not shown and cannot be reached by the URL either
  const tabsAllowed = allowedTabs(me.data?.effective.dashboard_tabs);
  const tab: DashTab = clampTab(
    resolveTab(
      sp.get("tab"),
      readRemembered(userId),
      teamTabs((me.data?.assignments ?? []).map((a) => a.team)),
    ),
    tabsAllowed,
  );
  const shownTabs = DASH_TABS.filter((k) => tabsAllowed.includes(k));
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);
  /* DB-T: the tablist keyboard pattern (WAI tabs): the arrows move between the tabs (in RTL the other way), Home and End jump to the ends;
     the focused tab is chosen with Enter or Space (the buttons keep their click), so an arrow pass does not refetch the dashboard. */
  const onTabsKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) return;
    const i = shownTabs.findIndex((_, n) => tabRefs.current[n] === e.target);
    if (i < 0) return;
    e.preventDefault();
    const forward = i18n.dir() === "rtl" ? e.key === "ArrowLeft" : e.key === "ArrowRight";
    const j = e.key === "Home" ? 0 : e.key === "End" ? shownTabs.length - 1 : forward ? (i + 1) % shownTabs.length : (i - 1 + shownTabs.length) % shownTabs.length;
    tabRefs.current[j]?.focus();
  };
  const dashSettings = useDashboardSettings();
  const myLayouts = useMyDashboardLayouts();
  // DB-N: the cards the caller (or the global layout) has listed in the tab's saved order; only those show a no-access line when withheld
  const savedLayout = myLayouts.data?.[tab] ?? dashSettings.data?.tabs?.[tab];
  const savedCodes = new Set<string>(savedLayout?.order ?? []);
  const rag = useProgressRag().data?.items;
  const q: DashboardQuery = {
    ref_date: sp.get("ref_date") ?? "",
    region_id: sp.get("region_id") ?? "",
    cluster_code: sp.get("cluster_code") ?? "",
    scenario: sp.get("scenario") ?? "",
    project_phase: sp.get("project_phase") ?? "",
    stream: sp.get("stream") ?? "",
    view: tab === "pmo" ? (sp.get("view") ?? "") : tabView(tab),
    // 0.15.45: the unified filter tree (screen `dashboard`) goes to every dashboard endpoint as `filter`
    filter: encodeFilter(decodeFilter(sp.get("adv"))),
  };
  const cmp = parseCompare(sp.get("cmp"));
  // N-066: the filter bar can stay in view while the cards scroll (a choice of this browser)
  const [barSticky, setBarSticky] = useState<boolean>(() => loadPref<boolean>("dash.filtersSticky", false));
  const advTree = decodeFilter(sp.get("adv"));
  const refDate = q.ref_date || today;
  const dash = useDashboard(q);
  const flowSettings = useFlowSettings();
  const [pipelineTab, setPipelineTab] = useState<"pipeline" | "flow">("pipeline");
  const d = dash.data;
  // N-066: the same view for an earlier reference date, only read while a comparison is chosen
  const prevDash = useDashboard({ ...q, ref_date: cmp ? compareRefDate(refDate, cmp) : "" }, !!cmp && !!d);
  const pd = cmp ? prevDash.data : undefined;
  // DB-P15: the filter written on printed pages and cards, and the one-card CSV
  const dashPrint = useDashPrintSettings();
  // DB-P14: J / K between the cards, and a still page (the existing reduced-motion rule, only while this page is open)
  const dashKb = useDashKeyboardSettings();
  useDashCardKeys(dashKb.card_keys);
  useDashStill(dashKb.still);
  // DB-P10: the one period of the filter bar also shows its change on the other cards (option all_cards), and can be remembered (option remember)
  const cmpAll = useDashCompareAllSettings();
  const cmpChip = (testid: string, cur: number | null | undefined, prev: number | null | undefined, unit = "", goodUp?: boolean) =>
    cmpAll.all_cards && cmp ? (
      <>
        {" "}
        <ChangeChip testid={testid} mode={cmp} unit={unit} goodUp={goodUp} delta={changeOf(cur, prev)} />
      </>
    ) : null;
  // DB-P10b: the earlier figure of a row of a table is the row with the same key in the earlier response (no chip when the row or the figure is missing)
  const prevRegion = (id: string | number) => pd?.regions.items.find((x) => String(x.region_id) === String(id));
  const prevStream = (code: string) => pd?.streams.items.find((x) => x.code === code);
  const extras = useDashboardExtras(q, !!d);
  const ops = useDashboardOps(q, !!d);
  // DB-P10b: the finance and operations cards read the same ops endpoint for the earlier day, only while a period is chosen and the option all_cards is on
  const opsCmpOn = !!cmp && cmpAll.all_cards;
  const opsPrev = useDashboardOps(q, opsCmpOn && !!d, opsCmpOn && cmp ? compareRefDate(refDate, cmp) : "");
  const opsCompare: OpsCompare | undefined = opsCmpOn
    ? { prev: opsPrev.data, chip: (testid, cur, prev, goodUp) => cmpChip(testid, cur, prev, "", goodUp) }
    : undefined;
  const issuesTrend = useIssuesTrend(12, !!d && issuesBy === "trend");
  const sparks = useSparklines(!!d);
  const snaps = useProjectStatusSnapshots(!!d);
  const psByPhase = useProjectStatusByPhase(q, !!d);
  const [exporting, setExporting] = useState(false);
  const [linkCopied, setLinkCopied] = useState(false);
  const [format, setFormat] = useState<ExportFormat>(() => (loadPref<string>("dash.exportFormat", "xlsx") === "csv" ? "csv" : "xlsx"));
  const [shareOpen, setShareOpen] = useState(false);
  // the collapsed blocks of this user ("*" = all blocks, "!code" = one block opened again after "collapse all")
  const ckey = collapsedKey(userId);
  const [ownCollapsed, setOwnCollapsed] = useState<{ key: string; list: string[] } | null>(null);
  const collapsed: string[] = ownCollapsed && ownCollapsed.key === ckey ? ownCollapsed.list : loadPref<string[]>(ckey, []);
  const setCollapsedSaved = (next: string[]) => { setOwnCollapsed({ key: ckey, list: next }); savePref(ckey, next); };
  const isCollapsed = (code: string) => collapsed.includes(code) || (collapsed.includes("*") && !collapsed.includes(`!${code}`));
  const toggleBlock = (code: string) => {
    if (collapsed.includes("*")) setCollapsedSaved(collapsed.includes(`!${code}`) ? collapsed.filter((c) => c !== `!${code}`) : [...collapsed, `!${code}`]);
    else setCollapsedSaved(collapsed.includes(code) ? collapsed.filter((c) => c !== code) : [...collapsed, code]);
  };
  const blockLabel = (code: string) => {
    const c = dashSettings.data?.catalogue.cards.find((x) => x.code === code);
    return c ? (ar && c.label_ar) || c.label_en : code;
  };
  // the Share / Export menu closes on Escape and on a click outside it
  useEffect(() => {
    if (!shareOpen) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setShareOpen(false); };
    const onDown = (e: MouseEvent) => { if (!(e.target as HTMLElement | null)?.closest?.('[data-testid="dash-share-wrap"]')) setShareOpen(false); };
    document.addEventListener("keydown", onKey);
    document.addEventListener("mousedown", onDown);
    return () => { document.removeEventListener("keydown", onKey); document.removeEventListener("mousedown", onDown); };
  }, [shareOpen]);
  // Q116: a local preview of the other pipeline style; the style in force is the setting (meta.pipeline_variant)
  const [preview, setPreview] = useState<PipeStyle | null>(null);
  // DB-M: the style shown is a preview if one is chosen, else List on a phone, else the setting in force (Rings by default)
  const pipeSetting: "A" | "B" = d?.meta.pipeline_variant === "B" ? "B" : "A";
  const pipeDefault = effectivePipeStyle(null, pipeSetting, isPhoneWidth());
  const pipeStyle: PipeStyle = preview ?? pipeDefault;
  const canExport =
    !!me.data &&
    (!!me.data.is_system_admin ||
      me.data.effective.grants.some(
        (g) =>
          g.module_key === "dashboard" && (g.action as string) === "export",
      ));
  const setParam = makeSetParams(setSp);
  // DB-P9: the default filter of this user (this browser), applied when the page opens without a filter
  const defFilter = useDashDefaultFilterSettings();
  const [, bump] = useState(0);
  useEffect(() => { const f = () => bump((n) => n + 1); window.addEventListener("storage", f); return () => window.removeEventListener("storage", f); }, []);
  const cmpKey = `dash.compare.${userId ?? ""}`;
  useEffect(() => {
    if (!cmpAll.remember || !userId || sp.get("cmp")) return;
    const v = parseCompare(loadPref<string>(cmpKey, ""));
    if (v) setParam({ cmp: v });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cmpAll.remember, userId]);
  useApplyDefaultFilter({ on: defFilter.enabled, user: userId, sp, apply: (f) => setParam({ ...f }) });
  const selectTab = (next: DashTab) => {
    writeRemembered(userId, next);
    setParam({ tab: next });
  };
  const activeFilters =
    ["region_id", "cluster_code", "scenario", "project_phase", "stream", "view"].filter((k) =>
      sp.get(k),
    ).length + (q.ref_date ? 1 : 0) + (advTree ? 1 : 0);
  const name = (x: { name_en: string; name_ar?: string | null }) =>
    ar && x.name_ar ? x.name_ar : x.name_en;

  /** Link to the Site Register with the filters of this view and the given ones (the register reads region_id, cluster_code, scenario, overall_status, stage_code, bucket and stream). */
  const sites = (extra: Record<string, string> = {}): string => {
    const p = new URLSearchParams();
    for (const k of ["region_id", "cluster_code", "scenario", "stream", "view"] as const)
      if (q[k]) p.set(k, q[k] as string);
    // the dashboard tree is a sites tree: a card opens the Site Master with the same tree
    if (q.filter) p.set("adv", q.filter);
    for (const [k, v] of Object.entries(extra)) if (v) p.set(k, v);
    // 0.15.33 (audit E section 2): a card's own set (derived status, milestone reached) is counted as of the dashboard's reference date
    if ((extra.dashboard_status || extra.milestone_reached) && q.ref_date) p.set("ref_date", q.ref_date);
    const s = p.toString();
    return `/sites${s ? `?${s}` : ""}`;
  };

  const doExport = () => {
    setExporting(true);
    downloadDashboard(q, format)
      .then(
        () => toast(t("dash.export_done")),
        (e) => toast(errText(e, t), "err"),
      )
      .finally(() => setExporting(false));
  };

  // ---- charts (memoised on the data; EChart redraws on theme and direction changes)
  const statusRing = useMemo(
    () => (p: Palette) => ({
      textStyle: { fontFamily: FONT },
      tooltip: { trigger: "item" },
      series: [
        {
          type: "pie",
          radius: ["58%", "82%"],
          avoidLabelOverlap: true,
          label: { show: false },
          itemStyle: { borderColor: p.card, borderWidth: 2 },
          data: STATUSES.filter((s) => s !== "cancelled").map((s) => ({
            name: t(`status.${s}`),
            status: s,
            value: d?.headline.by_overall_status[s] ?? 0,
            itemStyle: {
              color: {
                completed: p.done,
                in_progress: p.open,
                on_hold: p.wait,
                not_started: p.lock,
              }[s],
            },
          })),
        },
      ],
    }),
    [d, t],
  );

  const streamBars = useMemo(
    () => (p: Palette, rtl: boolean) => {
      const items = d?.streams.items ?? [];
      const s = (key: string, color: string, f: (c: DashStream) => number) => ({
        name: t(`dash.streams.${key}`),
        type: "bar",
        stack: "n",
        itemStyle: { color },
        emphasis: { focus: "series" },
        data: items.map((x) => f(x.counts)),
      });
      return {
        textStyle: { fontFamily: FONT },
        aria: { enabled: true },
        tooltip: { trigger: "axis", axisPointer: { type: "shadow" } },
        legend: { top: 0, textStyle: { color: p.mute } },
        grid: { left: 16, right: 16, top: 32, bottom: 8, containLabel: true },
        xAxis: {
          type: "value",
          inverse: rtl,
          axisLabel: { color: p.mute },
          splitLine: { lineStyle: { color: p.line } },
        },
        yAxis: {
          type: "category",
          inverse: true,
          position: rtl ? "right" : "left",
          data: items.map((x) => streamName(t, i18n.language, x)),
          axisLabel: {
            color: p.ink,
            align: rtl ? "left" : "right",
            margin: 10,
          },
        },
        series: [
          s("done", p.done, (c) => c.done ?? 0),
          s("in_progress", p.open, (c) => c.in_progress ?? 0),
          s("waiting", p.lock, (c) => (c.not_due ?? 0) + (c.not_started ?? 0)),
        ],
      };
    },
    [d, t, i18n.language],
  );

  const slaBars = useMemo(
    () => (p: Palette, rtl: boolean) => {
      const rows = d?.sla.by_stage ?? [];
      const s = (
        key: string,
        color: string,
        f: (r: (typeof rows)[number]) => number,
      ) => ({
        name: t(`dash.sla.${key}`),
        type: "bar",
        stack: "n",
        itemStyle: { color },
        data: rows.map(f),
      });
      return {
        textStyle: { fontFamily: FONT },
        tooltip: { trigger: "axis", axisPointer: { type: "shadow" } },
        legend: { top: 0, textStyle: { color: p.mute } },
        grid: { left: 8, right: 8, top: 32, bottom: 24, containLabel: true },
        xAxis: {
          type: "category",
          inverse: rtl,
          data: rows.map((r) => r.stage_code),
          axisLabel: { color: p.mute },
        },
        yAxis: {
          type: "value",
          position: rtl ? "right" : "left",
          axisLabel: { color: p.mute },
          splitLine: { lineStyle: { color: p.line } },
        },
        series: [
          s("on_time", p.done, (r) => r.open_on_time),
          s("at_risk", p.wait, (r) => r.open_at_risk),
          s("late", p.late, (r) => r.open_late),
        ],
      };
    },
    [d, t],
  );

  const ownerBars = useMemo(
    () => (p: Palette, rtl: boolean) => {
      const rows = d?.issues?.by_owner.slice(0, 8) ?? [];
      return {
        textStyle: { fontFamily: FONT },
        tooltip: { trigger: "axis", axisPointer: { type: "shadow" } },
        grid: { left: 16, right: 24, top: 8, bottom: 8, containLabel: true },
        xAxis: {
          type: "value",
          inverse: rtl,
          minInterval: 1,
          axisLabel: { color: p.mute },
          splitLine: { lineStyle: { color: p.line } },
        },
        yAxis: {
          type: "category",
          inverse: true,
          position: rtl ? "right" : "left",
          data: rows.map((r) => r.owner_name ?? t("dash.issues.no_owner")),
          axisLabel: {
            color: p.ink,
            width: ar ? 160 : 100,
            overflow: "truncate",
            ellipsis: "…",
            align: rtl ? "left" : "right",
            margin: 10,
          },
        },
        series: [
          {
            type: "bar",
            itemStyle: { color: p.open },
            data: rows.map((r) => r.count),
            label: {
              show: true,
              position: rtl ? "left" : "right",
              color: p.ink,
            },
          },
        ],
      };
    },
    [d, t, ar],
  );

  // 0.15.869: Pareto view of the category and reason bars: biggest first, cumulative share line with the 80 % marker (computed over all rows, not only the 8 shown)
  const catPareto = useMemo(() => pareto(d?.issues?.by_category ?? []), [d]);
  const reasonPareto = useMemo(() => pareto(d?.issues?.by_reason ?? []), [d]);
  const paretoTexts = useMemo(
    () => ({ cum: t("dash.issues.pareto_cum"), count: t("dash.issues.pareto_count"), marker: t("dash.issues.pareto_marker", { n: PARETO_MARKER }) }),
    [t],
  );
  const catBars = useMemo(
    () => (p: Palette, rtl: boolean) =>
      paretoOption(p, rtl, FONT, catPareto, (r) => (ar && r.label_ar ? r.label_ar : r.label_en) ?? t("dash.issues.no_category"), paretoTexts, ar),
    [catPareto, paretoTexts, t, ar],
  );
  const reasonBars = useMemo(
    () => (p: Palette, rtl: boolean) =>
      paretoOption(p, rtl, FONT, reasonPareto, (r) => (ar && r.label_ar ? r.label_ar : r.label_en) ?? t("dash.issues.no_reason"), paretoTexts, ar),
    [reasonPareto, paretoTexts, t, ar],
  );
  const trendBars = useMemo(
    () => (p: Palette, rtl: boolean) =>
      trendOption(p, rtl, FONT, issuesTrend.data?.items ?? [], { opened: t("dash.issues.trend_opened"), closed: t("dash.issues.trend_closed"), open: t("dash.issues.trend_open") }),
    [issuesTrend.data, t],
  );

  const delayBars = useMemo(
    () => (p: Palette, rtl: boolean) => {
      const rows = d?.delay.items.slice(0, 8) ?? [];
      const label = (r: DelayItem) => delayName(t, r);
      return {
        textStyle: { fontFamily: FONT },
        tooltip: { trigger: "axis", axisPointer: { type: "shadow" } },
        grid: { left: 16, right: 24, top: 8, bottom: 8, containLabel: true },
        xAxis: {
          type: "value",
          inverse: rtl,
          axisLabel: { color: p.mute },
          splitLine: { lineStyle: { color: p.line } },
        },
        yAxis: {
          type: "category",
          inverse: true,
          position: rtl ? "right" : "left",
          data: rows.map(label),
          axisLabel: {
            color: p.ink,
            width: ar ? 170 : 110,
            overflow: "truncate",
            ellipsis: "…",
            align: rtl ? "left" : "right",
            margin: 10,
          },
        },
        series: [
          {
            type: "bar",
            itemStyle: { color: p.late },
            data: rows.map((r) => r.late_working_days),
          },
        ],
      };
    },
    [d, t, ar],
  );

  const gauge = useMemo(
    () => (p: Palette) => {
      const h = d?.health;
      const band = h?.bands ?? { green: 85, amber: 70 };
      return {
        textStyle: { fontFamily: FONT },
        series: [
          {
            type: "gauge",
            min: 0,
            max: 100,
            radius: "95%",
            startAngle: 200,
            endAngle: -20,
            pointer: { show: true, length: "60%", width: 4 },
            axisLine: {
              lineStyle: {
                width: 12,
                color: [
                  [band.amber / 100, p.late],
                  [band.green / 100, p.wait],
                  [1, p.done],
                ],
              },
            },
            axisTick: { show: false },
            splitLine: { show: false },
            axisLabel: { show: false },
            detail: {
              valueAnimation: false,
              formatter: (v: number) =>
                h?.score === null || h?.score === undefined
                  ? na()
                  : `${Math.round(v)}`,
              fontSize: 26,
              fontWeight: 700,
              color: p.ink,
              offsetCenter: [0, "55%"],
            },
            data: [{ value: h?.score ?? 0 }],
          },
        ],
      };
    },
    [d],
  );

  const delayLabel = (r: DelayItem): string => delayName(t, r);

  const loadingView = dash.isLoading && !d ? <DashboardSkeleton /> : null;

  const errorView = !loadingView && dash.isError && !d ? (
      <div data-testid="page-dashboard">
        <div className="mb-3 flex flex-wrap items-center gap-2"><h1 className="text-2xl font-bold">{t("dash.title")}</h1><span className="ms-auto"><ScreenSettingsLink screen="dashboard" /></span></div>
        <EmptyState
          title={
            dash.error instanceof Error &&
            "status" in dash.error &&
            (dash.error as { status: number }).status === 403
              ? t("dash.forbidden")
              : t("dash.error")
          }
          action={
            <button
              className="btn"
              data-testid="dash-retry"
              onClick={() => void dash.refetch()}
            >
              {t("errors.retry")}
            </button>
          }
        />
      </div>
    ) : null;

  const nodes: PipelineNode[] = (d?.pipeline.nodes ?? []).map((m) => ({
    code: m.code,
    kind: "milestone",
    name_en: m.name_en,
    name_ar: m.name_ar,
    state:
      m.sites_total === 0
        ? "na"
        : m.completed >= m.sites_total
          ? "done"
          : (m.late ?? 0) > 0
            ? "late"
            : m.completed > 0 || m.in_progress > 0 || (m.blocked ?? 0) > 0
              ? "current"
              : "planned",
    progress: m.sites_total > 0 ? m.completed / m.sites_total : 0,
  }));
  const byCode = new Map<string, DashMilestone>(
    (d?.pipeline.nodes ?? []).map((m) => [m.code, m]),
  );
  const ms = (code: string) =>
    d?.headline.milestones.find((m) => m.code === code);
  const regionName = (r: {
    region_id: number;
    region_name: string;
    region_name_ar?: string | null;
  }) => (ar && r.region_name_ar ? r.region_name_ar : r.region_name);
  const ps = d?.headline.project_status;
  // contract 0.15.432: the colours of the SPI and of the progress against plan, only for the figures an admin turned on (`rag` is read at the top of the component)
  const spiValue = ps?.progress_vs_plan_index ?? ps?.spi ?? null;
  const spiTone = ragTone(rag, "spi", spiValue === null ? null : Number(spiValue));
  const gapTone = ragTone(rag, "progress_gap", ps?.progress_pct != null && ps?.planned_pct != null ? ps.progress_pct - ps.planned_pct : null);
  const fc = d?.headline.final_closure;
  const basis = d?.basis;
  /** The data basis of a card. The headline, pipeline and stream figures come from a snapshot when one exists; SLA, issues, delay and health are computed as of the date. */
  const basisNote = (group: "headline" | "dated"): string | undefined => {
    if (!basis) return undefined;
    const kind =
      basis.source === "live"
        ? "live"
        : group === "headline" && basis.source === "snapshot"
          ? "snapshot"
          : "computed";
    return t(`dash.card_basis.${kind}`, { date: basis.ref_date });
  };
  const mileKpi = (code: string, key: string) => {
    const m = ms(code);
    return (
      <Kpi
        key={code}
        testid={`dash-kpi-${key}`}
        title={m ? name(m) : code}
        to={sites({ milestone_reached: code })}
        value={m ? pct(m.done_pct) : na()}
        sub={
          m ? (
            <>
              {t("dash.pipeline.done_of", { done: m.done, app: m.applicable })}
              {(m as { weight_value?: number | null }).weight_value != null && (
                <>
                  {" "}
                  ·{" "}
                  <span data-testid={`dash-kpi-${key}-weight`}>
                    {t("dash.pipeline.milestone_weight", {
                      value: (m as { weight_value?: number | null }).weight_value,
                      sum: (m as { task_weight_sum?: number | null }).task_weight_sum ?? "—",
                    })}
                  </span>
                </>
              )}
              {cmpChip(`dash-kpi-${key}-change`, m.done_pct, pd?.headline.milestones.find((x) => x.code === code)?.done_pct, " pt", true)}
              {(m.plan ?? 0) > 0 && (
                <>
                  {" "}
                  ·{" "}
                  <span
                    className={m.vs_plan < 0 ? "font-semibold text-lateInk" : ""}
                  >
                    {t("dash.kpi.vs_plan", { n: signed(m.vs_plan) })}
                  </span>
                </>
              )}
            </>
          ) : undefined
        }
      />
    );
  };

  const regionRow = d?.regions.items.find((r) => String(r.region_id) === q.region_id);
  const regionLabel = regionRow ? (ar && regionRow.region_name_ar ? regionRow.region_name_ar : regionRow.region_name) : "";
  const printFilter = filterSummary([
    { label: t("dash.title"), value: t(`dash.tabs.${tab}`) },
    { label: t("dash.print_as_of"), value: refDate },
    { label: t("dash.print_region"), value: regionLabel },
    { label: t("dash.print_cluster"), value: q.cluster_code ?? "" },
    { label: t("dash.print_scenario"), value: q.scenario ?? "" },
    { label: t("dash.print_phase"), value: q.project_phase ?? "" },
    { label: t("dash.print_stream"), value: q.stream ?? "" },
    { label: t("dash.print_view"), value: q.view ?? "" },
    { label: t("dash.print_advanced"), value: advTree ? t("dash.print_yes") : "" },
    { label: t("dash.print_compare"), value: cmp ? t(`dash.compare.${cmp}`) : "" },
  ]);

  return { gate, numFmt, t, i18n, ar, emptyCfg, issuesBy, setIssuesBy, toast, nav, sp, setSp, me, dashPrefs, setDashPrefs, resetDashPrefs, today, userId, tabsAllowed, dashSettings, myLayouts, savedLayout, savedCodes, rag, cmp, barSticky, setBarSticky, advTree, refDate, dash, d, prevDash, pd, dashPrint, dashKb, cmpAll, cmpChip, prevRegion, prevStream, extras, ops, opsCompare, issuesTrend, sparks, snaps, psByPhase, exporting, setExporting, linkCopied, setLinkCopied, format, setFormat, shareOpen, setShareOpen, preview, setPreview, pipeDefault, canExport, setParam, defFilter, bump, cmpKey, selectTab, activeFilters, name, sites, doExport, statusRing, streamBars, slaBars, ownerBars, catPareto, reasonPareto, paretoTexts, catBars, reasonBars, trendBars, delayBars, gauge, delayLabel, loadingView, errorView, byCode, ms, regionName, ps, spiValue, spiTone, gapTone, fc, basis, basisNote, mileKpi, regionRow, regionLabel, printFilter, nodes, pipeSetting, pipeStyle, q, tab, shownTabs, tabRefs, onTabsKeyDown, flowSettings, pipelineTab, setPipelineTab, isCollapsed, toggleBlock, setCollapsedSaved, blockLabel };
}

export type DashCtx = ReturnType<typeof useDashCtx>;
