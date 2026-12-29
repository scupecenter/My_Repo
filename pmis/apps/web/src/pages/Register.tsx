import { makeSetParams } from "@/lib/searchParams";
import {
  ArrowRightLeft,
  BarChart3,
  Sigma,
  CalendarDays,
  CalendarRange,
  Columns3,
  Download,
  Grid3x3,
  Images,
  Rss,
  Lock,
  Map as MapIcon,
  Plus,
  RotateCcw,
  Table2,
  TableProperties,
  Unlock,
  Warehouse as WarehouseIcon,
  Ruler,
  FileSpreadsheet,
} from "lucide-react";
import { AskAboutRecordButton } from '@/components/AskAboutRecord';
import { RegisterRiskMatrix } from "@/components/RegisterRiskMatrix";
import { InitiationDraftsPanel } from "@/components/InitiationDraftsPanel";
import { useRagThresholds } from "@/api/ragThresholds";
import { ragContext } from "@/lib/rag";
import { lazy, Suspense, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import {
  Link,
  Navigate,
  useNavigate,
  useParams,
  useSearchParams,
} from "react-router-dom";
import * as Dialog from "@radix-ui/react-dialog";
import { useMe } from "@/api/hooks";
import { useSelectAllMax } from "@/api/display";
import {
  downloadTemplate,
  useColumnLock,
  useRecordLock,
  useRecordOp,
  useRegisterDefs,
  useRegisterRecord,
  useRegisterRecords,
  useRegisterTotals,
  useTemplates,
  useUpdateRecord,
  type RecordFilters,
} from "@/api/registers";
import { decodeFilter, encodeFilter, type FilterTree } from "@/api/views";
import { PIVOT_NONE } from "@/lib/pivot";
import { cellRule, DEFAULT_REVIEW_RULE, isClosedRisk, rowRule, TONE_STYLE, type RuleKind } from "@/lib/condFormat";
import { FormDialog } from "@/components/FormDialog";
import { ruleText, type FormatCol } from "@/components/FormatRulesEditor";
import { useRegions } from "@/api/sites";
import type { ExtraField } from "@/components/UnifiedFilter";
import type { RegisterDefinition, RegisterRecord } from "@/api/types";
import { TemplateExportMenu } from "@/components/TemplateExportMenu";
import { PmDuePanel } from "@/components/PmDuePanel";
import { IssueStoppedPanel } from "@/components/IssueStoppedPanel";
import { LayoutPanel, type ViewOption } from "@/components/LayoutPanel";
import { FieldHistory } from "@/components/logs/FieldHistory";
import { useExtra } from "@/lib/uiExtras";
import type { ChartKind } from "@/components/ChartView";
import { useRememberedView } from "@/lib/viewPreference";
import { useOpenRecordMode } from "@/lib/openRecordPref";
import { GridCellEditor, INLINE_TYPES } from "@/components/GridCellEditor";
import { FieldValue } from "@/components/FieldValue";
import { RegisterGrid } from "@/components/RegisterGrid";
import { SelectionStatusBar } from "@/components/SelectionStatusBar";
import { exportTotalsBlock, loadExportTotals } from "@/lib/selectionTotals";
import { useEngineVirtualizer, useTableEngine, type EngineCol, type EngineValue } from "@/components/TableEngine";
import { fmtTotal } from "@/lib/columnTotals";
import { RejectDialog } from "@/components/RejectDialog";
import { TemplateUploadDialog } from "@/components/TemplateUploadDialog";
import { Holders } from "@/components/HolderChip";
import {
  canEditColumns,
  useGridColumnMenu,
} from "@/components/GridColumnAdmin";
import { HlcLegacyDialog } from "@/components/P4cPanels";
import { setDuplicateSource, DUPLICATE_EVENT } from "@/lib/registerDuplicate";
import { fieldLabel, showValue } from "@/components/RegisterFields";
import { BulkSetFieldDialog } from "@/components/BulkSetFieldDialog";
import { BulkLinkDialog, commonSiteId } from "@/components/BulkLinkDialog";
import { useRegisterLinks } from "@/api/p4c";
import { RegisterQuickPreview } from "@/components/RegisterQuickPreview";
import { SplitNewButton } from "@/components/SplitNewButton";
import { WhatsNewHint } from "@/components/WhatsNewHint";
import { RegisterDrawer, RegisterRecordBody, STATE_TONE, TRIAGE_TONE } from "@/components/RegisterDrawer";
import { RecordProjects } from "@/pages/ProjectLinks";
import {
  ALL_CAP,
  BY_STATE,
  axisFields,
  defaultBoardBy,
  dateFields,
  layoutsOf,
  numericFields,
  RegisterChart,
  RegisterPivot,
  pivotAxes,
  pivotDrillTree,
  BY_REGION,
  RegisterBoard,
  RegisterFeed,
  RegisterCalendar,
  RegisterGallery,
  RegisterMap,
  RegisterTimeline,
  RegisterWide,
  statusFields,
  type RegisterLane,
  type RegisterLayout,
} from "@/components/RegisterViews";
import { useToast } from "@/components/Toast";
import { FindReplaceDialog } from "@/components/FindReplaceDialog";
import { BatchEditBar } from "@/components/BatchEditBar";
import { useBatchEdit } from "@/lib/useBatchEdit";
import { fmtDateTime } from "@/lib/time";
import { MoreMenu, PageHeader } from "@/components/PageHeader";
import { displayAttrs, PastedChip, ROWNO_COL, RowNo, SearchBox, ShownFooter, TableCount, TableToolbar } from "@/components/TableStandard";
import type { CountedPage } from "@/api/types";
import {
  ActiveChips,
  BulkBar,
  ColumnMenu,
  Empty,
  gxRow,
  HeaderRow,
  pin,
  rowPad,
  SelectBox,
  StatusChip,
  totalWidth,
  tracks,
  Trunc,
  useAutoFit,
  useTablePrefs,
} from "@/components/TableKit";
import type { ColDef, FitSample } from "@/lib/tablePrefs";
import {
  EmptyState,
  ErrorState,
  LoadingSkeleton,
  NoResults,
} from "@/components/States";
import { registerErrorMessage } from "@/lib/registerErrors";
import { isCustomKey, isLive, OWNER_NOTE } from "@/lib/registerForms";
import { Select } from '@/components/ui/Select';

const RF_KEYS = ["q", "region_id", "state", "record_type", "triage"] as const;
// W2: a saved view also keeps the layout (list, wide, board, map) and the board's grouping and swimlane, as #185 does for Site Master
const LAYOUT_KEYS = ["layout", "board_by", "lane", "calf", "chx", "chm", "chk", "tl", "tlp", "pvr", "pvc", "pvm"] as const;
type RegisterView = RecordFilters & {
  advanced?: FilterTree;
  layout?: string;
  board_by?: string;
  lane?: string;
  calf?: string;
  chx?: string;
  chm?: string;
  chk?: string;
  tl?: string;
  tlp?: string;
  pvr?: string;
  pvc?: string;
  pvm?: string;
};
const VIEW_EMPTY: RegisterView = {
  q: "",
  region_id: "",
  state: "",
  record_type: "",
  layout: "",
  board_by: "",
  lane: "",
  calf: "",
  chx: "",
  chm: "",
  chk: "",
  pvr: "",
  pvc: "",
  pvm: "",
};
// P10: the saved-views control (and its share dialog, people picker and role/group queries) loads on its own, after the records, so it never
// delays the first paint of the list.
const SavedViews = lazy(() =>
  import("@/components/SavedViews").then((m) => ({
    default: m.SavedViews<RegisterView>,
  })),
);
// F3 (0.15.31): the AND/OR filter builder loads with the saved views.
const UnifiedFilter = lazy(() =>
  import("@/components/UnifiedFilter").then((m) => ({ default: m.UnifiedFilter })),
);

function RegisterSoon({ name }: { name: string }) {
  const { t } = useTranslation();
  return (
    <div data-testid="page-register-soon">
      <h1 className="text-2xl font-bold">{name}</h1>
      <p className="card mt-3 p-6 text-mute">{t("registers.soon_body")}</p>
    </div>
  );
}

/** The time (ms) the undo of an edit ends: now plus the toast's 8 seconds (0 = now). */
const undoDeadline = (ms = 8000) => Date.now() + ms;
/** N-080: one row of the change-history panel (the last 10 saved edits of this screen, each with its revert). */
type UndoEntry = { id: number; text: string; at: number; until: number; used: boolean; run: () => void };

function RegisterList({ def }: { def: RegisterDefinition }) {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const nav = useNavigate();
  const [sp, setSp] = useSearchParams();
  const key = def.register_key;
  const recordId = sp.get("record");
  // Filters live in the URL beside `record`, so Back and shared links restore the view (plan F9).
  const f: RecordFilters = {
    q: sp.get("q") ?? "",
    region_id: sp.get("region_id") ?? "",
    state: sp.get("state") ?? "",
    record_type: sp.get("record_type") ?? "",
    triage: sp.get("triage") ?? "",
  };
  // F3 (0.15.31): the AND/OR filter tree lives in the URL as JSON (adv) and goes to the server as `filter`, which compiles it
  const adv = sp.get("adv") ?? "";
  const advTree = decodeFilter(adv);
  const activeFilters =
    Object.values(f).filter(Boolean).length + (advTree ? 1 : 0);
  const setParams = makeSetParams(setSp);
  const set = (k: keyof RecordFilters) => (v: string) => setParams({ [k]: v });
  const clearAll = () =>
    setParams({ ...Object.fromEntries(RF_KEYS.map((k) => [k, ""])), adv: "" });
  // The list ("vertical") is the only visible view (owner request 2026-11-22): the Excel-like Grid has no button any more and opens only when
  // `?view=grid` is in the URL (hidden).
  const view: "vertical" | "grid" = sp.get("view") === "grid" ? "grid" : "vertical";
  // W2 (plan 2026-11-23-next-ui-cleanup): the same view switcher as Site Master. The list is the default; the wide table and the board on every
  // register, the map only where the records carry a site. The layout lives in the URL (layout=wide|board|map) and in saved views.
  const layouts = layoutsOf(def);
  const layoutParam = sp.get("layout") ?? "";
  const layout: RegisterLayout = (layouts as string[]).includes(layoutParam)
    ? (layoutParam as RegisterLayout)
    : "list";
  const boardBy = sp.get("board_by") || defaultBoardBy(def);
  const lane: RegisterLane =
    sp.get("lane") === "region" ||
    (sp.get("lane") === "type" && !!def.record_types?.length)
      ? (sp.get("lane") as RegisterLane)
      : "none";
  // V4: the chart's axis (`chx`: empty = the approval state, else a list or yes/no field), measure (`chm`: empty = a count, else a number
  // field to sum) and kind (`chk`: bar by default, or pie), in the URL and the saved views
  const pvAxes = pivotAxes(def);
  const pvRow = pvAxes.includes(sp.get("pvr") ?? "") ? (sp.get("pvr") as string) : BY_STATE;
  // the default column field is the first list field (the status of the register), "none" is the plain one-column summary
  const pvColDefault = pvAxes.find((a) => a !== pvRow && a !== BY_STATE) ?? PIVOT_NONE;
  const pvCol = sp.get("pvc") === "none" ? PIVOT_NONE : pvAxes.includes(sp.get("pvc") ?? "") && sp.get("pvc") !== pvRow ? (sp.get("pvc") as string) : pvColDefault;
  const pvMeasure = numericFields(def).some((x) => x.code === sp.get("pvm")) ? (sp.get("pvm") as string) : "";
  const chAxis = sp.get("chx") ?? "";
  const chMeasure = sp.get("chm") ?? "";
  const chKind: ChartKind = sp.get("chk") === "pie" ? "pie" : "bar";
  const chAxisFields = axisFields(def);
  const chNumeric = numericFields(def);
  // V2: the calendar's date field (`calf` in the URL and the saved views); the register's first date field is the default
  const calDates = dateFields(def);
  const calParam = sp.get("calf") ?? "";
  const calField = calDates.find((x) => x.code === calParam) ?? calDates[0];
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const regions = useRegions();
  // F16: As-Built splits CW BOQ / TE BOQ and Dismantle splits CW / TE by record_type (the server filter); the first tab is the default.
  // The first tab (All, value '') is the default: every row of the register, as the Excel master shows it.
  const tabDefs =
    key === "as_built"
      ? [
          { value: "", label: t("registers.tab_all") },
          { value: "cw_part", label: t("registers.tab_asb_cw") },
          { value: "te_part", label: t("registers.tab_asb_te") },
        ]
      : key === "dismantle"
        ? [
            { value: "", label: t("registers.tab_all") },
            { value: "cw", label: t("registers.tab_dis_cw") },
            { value: "te", label: t("registers.tab_dis_te") },
          ]
        : [];
  const tab = f.record_type;
  const list = useRegisterRecords(key, {
    ...f,
    record_type: tab,
    ...(adv ? { filter: adv } : {}),
  });
  // C3-4: the server total over the filtered set, shown beside the local selection bar as the reference figure
  const serverTotals = useRegisterTotals(key, { ...f, record_type: tab, ...(adv ? { filter: adv } : {}) }, picked.size > 0);
  const save = useUpdateRecord(key);
  const batch = useBatchEdit<RegisterRecord>(key, true, () => toast(t("batchedit.resumed")));
  // 0.15.22: a System Admin edits a locked row or column (the database exempts admins too); everyone else sees it read-only.
  const me = useMe(true).data;
  const admin = !!me?.is_system_admin;
  // ENG-19 (0.15.4918): the band edges of the risk matrix view come from the risk_matrix context of the shared thresholds store.
  const ragItems = useRagThresholds().data?.items;
  const ragCtx = ragContext(ragItems, "risk_matrix");
  const riskTh = ragCtx?.enabled ? { green: ragCtx.green, amber: ragCtx.amber } : undefined;
  const [editing, setEditing] = useState<{ id: string; col: string } | null>(
    null,
  );
  const templates = useTemplates();
  const [uploading, setUploading] = useState(false);
  const [legacy, setLegacy] = useState(false); // 0063 (Q139): the one-time migration of the legacy HLC requests
  // The saved-views control mounts once the first page has settled; the list keeps its previous data, so a filter change does not unmount it.
  const viewsReady = !list.isPending;
  // The unified filter (owner request 2026-11-22): region and state are fields of the register list; the older URL parameters stay as chips so links and saved views keep working.
  const regionName = (id: string) => { const r = regions.data?.find((x) => x.id === Number(id)); return (i18n.language === "ar" && r?.name_ar) || r?.name_en || id; };
  const filterExtras: ExtraField[] = [
    { key: "region_id", label: t("sites.all_regions"), kind: "text", hidden: true, value: f.region_id, set: set("region_id"), chip: `${t("sites.region")}: ${f.region_id ? regionName(f.region_id) : ""}` },
    { key: "state", label: t("registers.all_states"), kind: "text", hidden: true, value: f.state, set: set("state"), chip: `${t("registers.state")}: ${f.state ? t(`regState.${f.state}`) : ""}` },
    ...(def.triage_enabled
      ? [{ key: "triage", label: t("registers.triage_all"), group: "fields", kind: "enum" as const, options: ["pending", "accepted", "deferred", "rejected", "merged"].map((x) => ({ value: x, label: t(`triageState.${x}`) })), value: f.triage ?? "", set: set("triage") }]
      : []),
    ...(def.record_types?.length && !tabDefs.length
      ? [{ key: "record_type", label: t("registers.record_type"), group: "fields", kind: "enum" as const, options: def.record_types.map((x) => ({ value: x, label: x.toUpperCase() })), value: f.record_type, set: set("record_type") }]
      : []),
  ];
  const items = useMemo(() => list.data?.pages.flatMap((p) => p.items) ?? [], [list.data]);
  // the board and the map show every record of the filters (their column counts and sites must not depend on paging), up to ALL_CAP records
  const needAll = view === "vertical" && (layout === "board" || layout === "map" || layout === "gallery" || layout === "timeline" || layout === "feed" || layout === "matrix");
  const { hasNextPage, isFetchingNextPage, fetchNextPage } = list;
  useEffect(() => {
    if (needAll && hasNextPage && !isFetchingNextPage && items.length < ALL_CAP)
      void fetchNextPage();
  }, [needAll, hasNextPage, isFetchingNextPage, items.length, fetchNextPage]);
  // W8 item 6 (0.15.68): the counts come from the server: every record of the register the caller may see, and those matching the filters and the search
  const first = list.data?.pages[0] as CountedPage<(typeof items)[number]> | undefined;
  const total = first?.counts?.filtered ?? first?.page.total ?? items.length;
  const screenTotal = first?.counts?.total ?? total;
  const noun = key === "issues" ? "issues" : "records";
  const real0 = items.filter((r) => !r.id.startsWith("tmp-"));
  const partial =
    needAll && !list.isFetchingNextPage && real0.length < total
      ? { shown: real0.length, total }
      : null;
  // The catalogue only lists fields the caller may see, so a permission-hidden field never becomes a column (plan G1).
  const fieldCols = def.fields.filter((x) => x.in_list);
  /** FT-22 (4262): the four audit values as read-only system columns, off by default, addable from the Columns menu. */
  const SYS_COLS = ["sys:created_by", "sys:created_at", "sys:updated_by", "sys:updated_at"] as const;
  const defs: ColDef[] = [
    ROWNO_COL,
    { id: "site", w: 100, min: 70, pinned: true },
    { id: "region", w: 110, min: 70, max: 240 },
    { id: "type", w: 80, min: 60 },
    ...fieldCols.map((c, i) => ({
      id: `f:${c.code}`,
      w: 150,
      min: 70,
      max: 320,
      off: i >= 4,
    })),
    { id: "state", w: 130, min: 90 },
    { id: "ball", w: 180, min: 90, max: 320 },
    ...SYS_COLS.map((id) => ({ id, w: 150, min: 90, off: true })),
  ];
  const tbl = useTablePrefs(`register-${key}`, defs);
  const grid = useGridColumnMenu(key, tbl); // header menu: hide and personal order for all, add, rename, delete and global order for the admin

  // contract 0.7.0: every register has its own approved template (Template.register_key)
  const tpl = templates.data?.find((x) => x.register_key === key);
  // V5: a click on a record opens it on its own page when the person chose so (Settings > Screens > Records); the drawer stays the
  // default, an explicit ?record= address still opens the drawer (a shared link keeps its meaning), and 'new' is always the drawer.
  const [openMode] = useOpenRecordMode();
  const setRecord = (id: string | null) => {
    if (id && id !== "new" && openMode === "page") { nav(`/registers/${key}/records/${encodeURIComponent(id)}`); return; }
    setSp(
      (p) => {
        const n = new URLSearchParams(p);
        if (id) n.set("record", id);
        else n.delete("record");
        return n;
      },
      { replace: true },
    );
  };
  // One View menu replaces the row of layout buttons: list, wide table, grid, board and (where the records carry a site) map. The choice is kept per
  // user and register on the server (lib/viewPreference).
  const viewOptions: ViewOption[] = [
    { id: "list", label: t("view.list"), hint: t("view.list_hint"), icon: <Table2 size={14} />, testid: "register-layout-list" },
    { id: "wide", label: t("sites.wide"), hint: t("view.wide_hint"), icon: <TableProperties size={14} />, testid: "register-layout-wide" },
    { id: "grid", label: t("view.grid"), hint: t("view.grid_hint"), icon: <Grid3x3 size={14} />, testid: "register-layout-grid" },
    { id: "board", label: t("board.board"), hint: t("view.board_hint"), icon: <Columns3 size={14} />, testid: "register-layout-board" },
    { id: "gallery", label: t("view.gallery"), hint: t("view.gallery_hint"), icon: <Images size={14} />, testid: "register-layout-gallery" },
    { id: "feed", label: t("view.feed"), hint: t("view.feed_hint"), icon: <Rss size={14} />, testid: "register-layout-feed" },
    ...(layouts.includes("map") ? [{ id: "map", label: t("sites.map"), hint: t("view.map_hint"), icon: <MapIcon size={14} />, testid: "register-layout-map" }] : []),
    { id: "chart", label: t("chartv.title"), hint: t("view.chart_hint"), icon: <BarChart3 size={14} />, testid: "register-layout-chart" },
    { id: "pivot", label: t("regviews.pivot_title"), hint: t("view.pivot_hint"), icon: <Sigma size={14} />, testid: "register-layout-pivot" },
    ...(layouts.includes("matrix") ? [{ id: "matrix", label: t("riskmx.title"), hint: t("view.matrix_hint"), icon: <Grid3x3 size={14} />, testid: "register-layout-matrix" }] : []),
    ...(layouts.includes("calendar") ? [{ id: "calendar", label: t("calview.title"), hint: t("view.calendar_hint"), icon: <CalendarDays size={14} />, testid: "register-layout-calendar" }] : []),
    ...(layouts.includes("timeline") ? [{ id: "timeline", label: t("timeline.title"), hint: t("view.timeline_hint"), icon: <CalendarRange size={14} />, testid: "register-layout-timeline" }] : []),
  ];
  const applyView = (id: string) => setParams({ view: id === "grid" ? "grid" : "", layout: id === "grid" || id === "list" ? "" : id });
  const remember = useRememberedView(
    `register-${key}`,
    sp.has("layout") || sp.has("view"),
    (l) => viewOptions.some((o) => o.id === l),
    applyView,
  );
  const pivotAxisLabel = (a: string) => a === BY_STATE ? t("analytics.by_state") : a === BY_REGION ? t("regviews.pivot_region") : fieldLabel(def.fields.find((x) => x.code === a)!, i18n.language);
  const pickView = (id: string) => { applyView(id); remember(id); };
  const rname = (id?: number | null) => {
    const r = regions.data?.find((x) => x.id === id);
    return (i18n.language === "ar" && r?.name_ar) || r?.name_en || "-";
  };
  const name = (i18n.language === "ar" && def.name_ar) || def.name_en;

  const down = (prefill: boolean) =>
    tpl &&
    downloadTemplate(tpl.template_id, {
      prefill,
      regionId: f.region_id || undefined,
    }).then(
      (n) => toast(t("grid.downloaded", { name: n })),
      (e) => toast(registerErrorMessage(t, e), "err"),
    );
  const inlineField = (cid: string) =>
    cid.startsWith("f:")
      ? fieldCols.find((x) => `f:${x.code}` === cid)
      : undefined;
  const histOn = useExtra("cell_history"); // R3-37: per-person switch, off by default
  const label = (id: string) => {
    const fc = fieldCols.find((c) => `f:${c.code}` === id);
    return fc
      ? fieldLabel(fc, i18n.language)
      : t(
          {
            rowno: "tstd.rowno",
            site: "sites.code",
            region: "sites.region",
            type: "registers.record_type",
            state: "registers.state",
            ball: "grid.ball",
            "sys:created_by": "registers.sys_created_by",
            "sys:created_at": "registers.sys_created_at",
            "sys:updated_by": "registers.sys_updated_by",
            "sys:updated_at": "registers.sys_updated_at",
          }[id] ?? id,
        );
  };
  const W = totalWidth(tbl.cols, true);
  const real = items.filter((r) => !r.id.startsWith("tmp-"));
  const flip = (id: string) =>
    setPicked((p) => {
      const n = new Set(p);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const allPicked = real.length > 0 && real.every((r) => picked.has(r.id));
  // The one table engine (TanStack) drives the list/grid row model of every register this screen serves: multi-sort
  // (Shift-click) with Arabic collation over the loaded rows, selection synced with the picked set the bulk actions
  // use, totals of the numeric fields, the selected-rows CSV scope and virtual scrolling. Search and the filter
  // tree stay server-side (the rows here are already only what the caller may see, fields only what the catalogue
  // lists for them), column order/visibility/width/density stay in the TableKit prefs the engine mirrors, and
  // server paging (load more / select-all-matching) is unchanged.
  // Stable column definitions (keyed by the register definition, language
  // and regions only) so the engine row models do not recompute on every
  // render of this heavy screen.
  const engineCols: EngineCol<RegisterRecord>[] = useMemo(() => {
    const fields = def.fields.filter((x) => x.in_list);
    const ids = ["rowno", "site", "region", "type", ...fields.map((c) => `f:${c.code}`), "state", "ball"];
    const regionNameOf = (id?: number | null) => {
      const r = regions.data?.find((x) => x.id === id);
      return (i18n.language === "ar" && r?.name_ar) || r?.name_en || "-";
    };
    const labelOf = (id: string) => {
      const fc = fields.find((c) => `f:${c.code}` === id);
      return fc
        ? fieldLabel(fc, i18n.language)
        : t(
            {
              rowno: "tstd.rowno",
              site: "sites.code",
              region: "sites.region",
              type: "registers.record_type",
              state: "registers.state",
              ball: "grid.ball",
            }[id] ?? id,
          );
    };
    return ids.map((id) => {
      const fc = id.startsWith("f:") ? fields.find((x) => `f:${x.code}` === id) : undefined;
      const raw = (r: RegisterRecord): EngineValue => {
        if (fc) {
          const v = r.data[fc.code];
          return typeof v === "number" || typeof v === "boolean" || typeof v === "string" ? v : v === null || v === undefined ? null : showValue(fc, v, i18n.language, t);
        }
        switch (id) {
          case "site": return r.site_code ?? null;
          case "region": return regionNameOf(r.region_id as number | null);
          case "type": return r.record_type ?? null;
          case "state": return t(`regState.${r.state}`);
          default: return null;
        }
      };
      return {
        id,
        label: labelOf(id),
        value: raw,
        text: (r) => {
          const v = raw(r);
          return v === null || v === undefined ? "" : String(v);
        },
        numeric: fc?.type === "number",
        sortable: id !== "rowno" && id !== "ball",
        filterable: false, // filtering is the server filter tree above, never a second client filter over one page
      };
    });
  }, [def, i18n.language, regions.data, t]);
  const engine = useTableEngine<RegisterRecord>({
    rows: items,
    cols: engineCols,
    rowId: (r) => r.id,
    lang: i18n.language,
    tbl,
    selected: picked,
    onSelectedChange: setPicked,
    enableRowSelection: (r) => !r.id.startsWith("tmp-"),
  });
  const sortedItems = useMemo(() => engine.sortedRows.map((r) => r.original), [engine.sortedRows]);
  const listScrollRef = useRef<HTMLDivElement>(null);
  const listVirt = useEngineVirtualizer({ count: sortedItems.length, scrollRef: listScrollRef, density: tbl.density });
  const numericVisible = tbl.cols.filter((c) => engineCols.find((x) => x.id === c.id)?.numeric);
  const engineTotals = engine.totals;
  const listTotals = useMemo(() => (numericVisible.length ? engineTotals("sum") : {}), [numericVisible.length, engineTotals]);
  // N-059: "Select all N matching rows": load the remaining pages of the filters (up to Settings > Screens > Tables > select-all limit) and pick them all, so
  // the bulk actions and the export run on the whole filtered set through the same loops as a hand-made selection
  const selectAllMax = useSelectAllMax();
  const [selectingAll, setSelectingAll] = useState(false);
  const selectAllMatching = async () => {
    setSelectingAll(true);
    try {
      const cap = Math.min(total, selectAllMax);
      let res: Awaited<ReturnType<typeof list.fetchNextPage>> | null = null;
      let have = real.length;
      let more = list.hasNextPage;
      while (more && have < cap) {
        res = await list.fetchNextPage();
        more = !!res.hasNextPage;
        have = (res.data?.pages.flatMap((p) => p.items) ?? []).filter((r) => !r.id.startsWith("tmp-")).length;
      }
      const all = (res?.data?.pages ?? list.data?.pages ?? []).flatMap((p) => p.items).filter((r) => !r.id.startsWith("tmp-"));
      setPicked(new Set(all.slice(0, cap).map((r) => r.id)));
      if (total > cap) toast(t("table.select_all_capped", { count: cap, total }), "err");
    } finally {
      setSelectingAll(false);
    }
  };
  // 0103 (0.15.22): lock, unlock and void. Lock and void take a reason; the database decides every row. A row that is not eligible or is refused is named, never skipped silently.
  const lockRec = useRecordLock(key);
  const lockCol = useColumnLock(key);
  const voidRec = useRecordOp(key);
  const [bulk, setBulk] = useState<null | "lock" | "unlock" | "void" | "reject">(null);
  const [pickOpen, setPickOpen] = useState(false);
  const [bulkSet, setBulkSet] = useState(false);
  const [bulkLink, setBulkLink] = useState(false); // L-A5
  const declaredLinks = useRegisterLinks(key).data ?? [];
  const [frOpen, setFrOpen] = useState(false); // N-058
  const [previewId, setPreviewId] = useState<string | null>(null);
  const [colDlg, setColDlg] = useState<null | {
    code: string;
    locked: boolean;
  }>(null);
  const [colPick, setColPick] = useState("");
  const colLabel = (code: string) => {
    const x = def.fields.find((c) => c.code === code);
    return x ? fieldLabel(x, i18n.language) : code;
  };
  /** The one bulk runner: each picked record through its own door; done/refused counted and named the same way. */
  const runBulkRows = async (act: (r: RegisterRecord) => Promise<boolean>) => {
    let done = 0;
    const notDone: string[] = [];
    for (const r of real.filter((x) => picked.has(x.id))) {
      try {
        if (await act(r)) done += 1;
        else notDone.push(r.site_code ?? r.id.slice(0, 8));
      } catch {
        notDone.push(r.site_code ?? r.id.slice(0, 8));
      }
    }
    toast(t("registers.bulk_result", { done, refused: notDone.length }));
    if (notDone.length) toast(t("registers.bulk_refused", { list: notDone.join(", ") }), "err");
  };
  const runBulk = async (kind: "lock" | "unlock" | "void" | "reject", reason: string) => {
    const eligible = (r: RegisterRecord) =>
      kind === "void" || kind === "reject"
        ? !!r.allowed_actions?.includes(kind)
        : (kind === "lock") !== !!r.locked;
    await runBulkRows(async (r) => {
      if (!eligible(r)) return false;
      if (kind === "void" || kind === "reject")
        await voidRec.mutateAsync({ record: r, op: kind, note: reason });
      else
        await lockRec.mutateAsync({
          record: r,
          locked: kind === "lock",
          reason,
        });
      return true;
    });
    setBulk(null);
  };
  // B14 (F12): bulk submit and approve. Each record goes through its own door (If-Match, level, self-approval and step-up checks); the ones the person may not move,
  // or the database refuses, are named. "Approve" is the approval of the level the record is at (review at L1, approve at L2).
  const runBulkDecide = async (kind: "submit" | "approve") => {
    await runBulkRows(async (r) => {
      const op = kind === "submit" ? (r.allowed_actions?.includes("submit") ? "submit" : null) : r.allowed_actions?.includes("approve") ? "approve" : r.allowed_actions?.includes("review") ? "review" : null;
      if (!op) return false;
      await voidRec.mutateAsync({ record: r, op });
      return true;
    });
  };
  const startCopy = (id: string) => {
    const src = real.find((x) => x.id === id);
    if (!src) return;
    setDuplicateSource(key, src);
    setRecord("new");
  };
  useEffect(() => {
    const on = (e: Event) => startCopy(String((e as CustomEvent<{ id: string }>).detail?.id ?? ""));
    window.addEventListener(DUPLICATE_EVENT, on);
    return () => window.removeEventListener(DUPLICATE_EVENT, on);
  });
  // The 8-second undo of the last saved edit (inline, bulk-free cell edit or board drag): the toast button and Ctrl+Z (outside text fields) run the same function once.
  const lastUndo = useRef<UndoEntry | null>(null);
  // N-080: the last 10 saved edits with their revert (the history panel below the toolbar); the 8-second limit is only for the toast and Ctrl+Z
  const [history, setHistory] = useState<UndoEntry[]>([]);
  const [showHistory, setShowHistory] = useState(false);
  const savedToast = (text: string, saved: RegisterRecord, code: string, before: unknown) => {
    const now = undoDeadline(0); // same clock as the undo deadline (module helper)
    const entry: UndoEntry = { id: now, text, at: now, used: false, until: undoDeadline(), run: () => undefined };
    entry.run = () => {
      if (entry.used) return;
      entry.used = true;
      setHistory((h) => h.map((x) => (x.id === entry.id ? { ...x, used: true } : x)));
      save.mutate(
        { record: saved, patch: { data: { [code]: before ?? null } } },
        {
          onSuccess: () => toast(t("registers.inline_undone")),
          onError: (e) => toast(registerErrorMessage(t, e), "err"),
        },
      );
    };
    lastUndo.current = entry;
    setHistory((h) => [entry, ...h].slice(0, 10));
    toast(text, "ok", { ms: 8000, action: { label: t("common.undo"), onClick: entry.run } });
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== "z" || !(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey) return;
      const el = e.target instanceof HTMLElement ? e.target : null;
      // a text field keeps its own Ctrl+Z
      if (el && (el.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName) || el.getAttribute("role") === "combobox")) return;
      const u = lastUndo.current;
      if (!u || u.used || undoDeadline(0) > u.until) return;
      e.preventDefault();
      u.run();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);
  // bulk edit: one field, one value, each record through the normal edit path (If-Match, locks, field rules); the refused ones are listed
  const runBulkSet = async (code: string, value: unknown) => {
    const fc = def.fields.find((x) => x.code === code);
    await runBulkRows(async (r) => {
      const ok = !!fc && !!r.allowed_actions?.includes("edit") && (admin || (!fc.locked && !r.locked));
      if (!ok) return false;
      await save.mutateAsync({ record: r, patch: { data: { [code]: value } } });
      return true;
    });
    setBulkSet(false);
    setBulkLink(false);
  };
  // export the selected rows as CSV (what the table shows, readable values; the UTF-8 mark keeps Arabic right in Excel)
  const exportPicked = () => {
    // engine scope: the visible columns, the picked rows, in the current sort order
    const q = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const pickedRows = real.filter((r) => picked.has(r.id));
    const lines: string[] = [];
    // C3-4: the totals travel with the export (device choice, on by default), labelled with their
    // scope in the file itself; only the columns this reader may see are totalled.
    if (loadExportTotals()) {
      const block = exportTotalsBlock(pickedRows, fieldCols.map((c) => ({ code: c.code, label: fieldLabel(c, i18n.language), type: c.type })),
        { scope: t("totals.export_scope_selected"), fn: (fn) => t(`totals.${fn}`) }, 2);
      for (const row of block) lines.push(row.map(q).join(","));
    }
    const csv = engine.exportCsv(true) + (lines.length ? "\r\n" + lines.join("\r\n") : "");
    const url = URL.createObjectURL(new Blob(["\ufeff" + csv], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `${key}-selected.csv`;
    a.click();
    URL.revokeObjectURL(url);
    toast(t("registers.bulk_exported", { count: picked.size }));
  };
  // a card dragged to another board column: the status field is saved through the normal edit path (If-Match); the server may still refuse; undo for 8 seconds
  const moveCard = (r: RegisterRecord, code: string, value: string | null) => {
    const before = r.data[code];
    save.mutate(
      { record: r, patch: { data: { [code]: value } } },
      {
        onError: (e) => toast(registerErrorMessage(t, e), "err"),
        onSuccess: (saved) => savedToast(t("regviews.moved"), saved, code, before),
      },
    );
  };
  // N-061: a record dragged to another day of the register calendar: the chosen date field is saved through the normal edit path (If-Match: a stale copy gets the
  // usual conflict message; locks, field rules and the audit row are the server's); undo for 8 seconds
  const moveDate = (r: RegisterRecord, date: string) => {
    if (!calField) return;
    const code = calField.code;
    const before = r.data[code];
    save.mutate(
      { record: r, patch: { data: { [code]: date } } },
      {
        onError: (e) => toast(registerErrorMessage(t, e), "err"),
        onSuccess: (saved) => savedToast(t("regviews.rescheduled", { date }), saved, code, before),
      },
    );
  };
  // a risk dragged to another cell of the matrix (N-077): probability and impact are saved together through the normal edit path; undo for 8 seconds
  const rateRisk = (r: RegisterRecord, probability: number, impact: number) => {
    const before = { probability: r.data.probability ?? null, impact: r.data.impact ?? null };
    save.mutate(
      { record: r, patch: { data: { probability, impact } } },
      {
        onError: (e) => toast(registerErrorMessage(t, e), "err"),
        onSuccess: (saved) =>
          toast(t("riskmx.moved", { probability, impact }), "ok", {
            ms: 8000,
            action: {
              label: t("common.undo"),
              onClick: () =>
                save.mutate(
                  { record: saved, patch: { data: before } },
                  {
                    onSuccess: () => toast(t("registers.inline_undone")),
                    onError: (e) => toast(registerErrorMessage(t, e), "err"),
                  },
                ),
            },
          }),
      },
    );
  };
  const colLock = (code: string, locked: boolean, reason: string) =>
    lockCol.mutate(
      { code, locked, reason },
      {
        onSuccess: () =>
          toast(
            t(
              locked
                ? "registers.column_locked_ok"
                : "registers.column_unlocked_ok",
            ),
          ),
        onError: (e) => toast(registerErrorMessage(t, e), "err"),
      },
    );
  const chips = [
    ...(f.q
      ? [
          {
            key: "q",
            label: t("table.filter_q", { v: f.q }),
            onRemove: () => set("q")(""),
          },
        ]
      : []),
    ...(f.region_id
      ? [
          {
            key: "region_id",
            label: t("table.filter_region", { v: rname(Number(f.region_id)) }),
            onRemove: () => set("region_id")(""),
          },
        ]
      : []),
    ...(f.state
      ? [
          {
            key: "state",
            label: t("table.filter_state", { v: t(`regState.${f.state}`) }),
            onRemove: () => set("state")(""),
          },
        ]
      : []),
    ...(f.record_type
      ? [
          {
            key: "record_type",
            label: t("table.filter_type", { v: f.record_type.toUpperCase() }),
            onRemove: () => set("record_type")(""),
          },
        ]
      : []),
  ];
  // The text each cell shows, for sizing the columns to their content (null = not measurable here, e.g. the people chips of the ball column).
  const fitText = (id: string, r: (typeof items)[number]): FitSample | null => {
    if (id.startsWith("f:")) {
      const c = fieldCols.find((x) => `f:${x.code}` === id);
      const txt = c ? showValue(c, r.data[c.code], i18n.language, t) : "";
      return txt === ", " ? null : txt;
    }
    switch (id) {
      case "rowno":
        return null;
      case "site":
        return r.site_code ?? null;
      case "region":
        return rname(r.region_id as number | null);
      case "type":
        return r.record_type ? r.record_type.toUpperCase() : null;
      case "state":
        return [t(`regState.${r.state}`), 24];
      case "sys:created_by":
        return r.created_by?.display_name ?? null;
      case "sys:updated_by":
        return r.updated_by?.display_name ?? null;
      case "sys:created_at":
        return r.created_at ? fmtDateTime(r.created_at, i18n.language) : null;
      case "sys:updated_at":
        return r.updated_at ? fmtDateTime(r.updated_at, i18n.language) : null;
      default:
        return null;
    }
  };
  useAutoFit(tbl, label, items, fitText, i18n.language);
  // Conditional formatting rules (decision 2026-11-28): the listed fields a rule can look at, and the rule a cell or a row meets
  const fmtKind = (ty: string): RuleKind => (ty === "number" || (ty as string) === "percentage" ? "number" : ty === "date" ? "date" : ty === "list" || ty === "yes_no" ? "list" : "text");
  const formatCols: FormatCol[] = fieldCols.map((c) => ({
    id: `f:${c.code}`, label: fieldLabel(c, i18n.language), kind: fmtKind(c.type),
    ...(c.type === "list" && c.options?.length ? { options: c.options.map((o) => ({ value: o.value, label: (i18n.language === "ar" && o.label_ar) || o.label_en })) } : {}),
  }));
  const fmtNow = new Date();
  // a rule on a column the screen does not offer (hidden from this reader, or gone from the register) never applies
  // Risks: until the person saves rules of their own, a past next review date shows red (built-in rule, RG-RSK)
  const builtIn = key === "risks" && !tbl.rules && formatCols.some((c) => c.id === DEFAULT_REVIEW_RULE.col);
  const liveRules = builtIn ? [DEFAULT_REVIEW_RULE] : tbl.rules?.filter((r) => formatCols.some((c) => c.id === r.col));
  const fmtOf = (r: (typeof items)[number], id: string) => {
    const c = fieldCols.find((x) => `f:${x.code}` === id);
    return c ? { v: r.data[c.code] as unknown, shown: showValue(c, r.data[c.code], i18n.language, t) } : { v: undefined, shown: undefined };
  };
  // ENG-19 (0.15.4918): a 'rag' rule colours through the shared thresholds store (the context the rule names, while it is on)
  const ragResolve = (code: string) => ragItems?.find((x) => x.code === code);
  const ragLabel = (code: string | undefined) => {
    const x = code ? ragItems?.find((y) => y.code === code) : undefined;
    return x ? (i18n.language === "ar" ? x.label_ar : x.label_en) : undefined;
  };
  const cellFmt = (id: string, r: (typeof items)[number]) => {
    const x = fmtOf(r, id);
    if (builtIn && isClosedRisk(r.data.status)) return undefined;
    return cellRule(liveRules, id, x.v, fmtNow, x.shown, ragResolve);
  };
  const rowFmt = (r: (typeof items)[number]) => rowRule(liveRules, (col) => fmtOf(r, col), fmtNow, ragResolve);
  const cell = (id: string, r: (typeof items)[number]) => {
    if (id.startsWith("f:")) {
      const c = fieldCols.find((x) => `f:${x.code}` === id);
      if (!c) return <Empty />;
      const txt = showValue(c, r.data[c.code], i18n.language, t);
      return txt === "-" ? <Empty /> : <FieldValue f={c} v={r.data[c.code]} colors={tbl.display.colors} testid={`reg-cell-${r.id}-${c.code}`} />;
    }
    switch (id) {
      case "site":
        return (
          <>
            <b className="mono">{r.site_code ?? "-"}</b>
            {r.locked && (
              <span
                data-testid="reg-locked-badge"
                className="ms-2 rounded bg-hover px-1.5 text-xs text-mute"
              >
                {t("registers.locked_badge")}
              </span>
            )}
          </>
        );
      case "region":
        return <Trunc text={rname(r.region_id as number | null)} />;
      case "type":
        return r.record_type ? (
          <span>{r.record_type.toUpperCase()}</span>
        ) : (
          <Empty />
        );
      case "sys:created_by":
        return r.created_by?.display_name ? (
          <span data-testid={`reg-cell-${r.id}-sys:created_by`}>{r.created_by.display_name}</span>
        ) : (
          <Empty />
        );
      case "sys:updated_by":
        return r.updated_by?.display_name ? (
          <span data-testid={`reg-cell-${r.id}-sys:updated_by`}>{r.updated_by.display_name}</span>
        ) : (
          <Empty />
        );
      case "sys:created_at": {
        const v = fmtDateTime(r.created_at, i18n.language);
        return v ? <span data-testid={`reg-cell-${r.id}-sys:created_at`}>{v}</span> : <Empty />;
      }
      case "sys:updated_at": {
        const v = fmtDateTime(r.updated_at, i18n.language);
        return v ? <span data-testid={`reg-cell-${r.id}-sys:updated_at`}>{v}</span> : <Empty />;
      }
      case "state":
        return (
          <>
            <StatusChip
              tone={STATE_TONE[r.state]}
              testid={`reg-state-${r.id}`}
              text={t(`regState.${r.state}`)}
            >
              {t(`regState.${r.state}`)}
            </StatusChip>
            {r.triage && (r.triage.state === "pending" || r.triage.state === "deferred") && (
              <StatusChip
                tone={TRIAGE_TONE[r.triage.state]}
                testid={`reg-triage-${r.id}`}
                text={t(`triageState.${r.triage.state}`)}
              >
                {t(`triageState.${r.triage.state}`)}
              </StatusChip>
            )}
          </>
        );
      default:
        return r.ball_in_court &&
          (r.state === "in_review" || r.state === "in_approval") ? (
          <Holders holders={r.ball_in_court.holders} />
        ) : (
          <Empty />
        );
    }
  };

  return (
    <div data-testid={`page-register-${key}`}>
      <PageHeader title={name} />
      {OWNER_NOTE[key] && (
        <p className="mb-3 text-mute" data-testid="register-owner-note">
          {t(OWNER_NOTE[key])}
        </p>
      )}
      {/* P8: the column-lock controls live in the More menu; this dialog picks the column, the reason dialog below asks why */}
      <FormDialog open={pickOpen} onClose={() => setPickOpen(false)} title={t("registers.column_lock")} description={t("registers.column_lock_select")} testid="register-column-locks" withReason={false} danger
        submitTestid="register-column-lock-continue" submitLabel={t("registers.column_lock")} disabled={!colPick} onSubmit={() => { setPickOpen(false); setColDlg({ code: colPick, locked: true }); }}>
        <Select className="input w-full" aria-label={t("registers.column_lock_select")} data-testid="register-column-lock-select" value={colPick} onInput={(e) => setColPick(e.currentTarget.value)} onChange={(e) => setColPick(e.target.value)}>          <option value="">{t("registers.column_lock_select")}</option>
          {def.fields.filter((x) => !x.read_only && !x.locked).map((x) => <option key={x.code} value={x.code}>{fieldLabel(x, i18n.language)}</option>)}
        </Select>
      </FormDialog>
      <RejectDialog
        open={colDlg !== null}
        title={
          colDlg
            ? t(
                colDlg.locked
                  ? "registers.column_title_lock"
                  : "registers.column_title_unlock",
                { field: colLabel(colDlg.code) },
              )
            : ""
        }
        onClose={() => setColDlg(null)}
        onSend={(reason) => {
          if (colDlg) colLock(colDlg.code, colDlg.locked, reason);
          setColDlg(null);
          setColPick("");
        }}
      />
      {tabDefs.length > 0 && (
        <div
          className="mb-3 flex gap-1"
          role="group"
          aria-label={name}
          data-testid="register-tabs"
        >
          {tabDefs.map((x) => (
            <button
              key={x.value}
              type="button"
              className={`btn ${tab === x.value ? "btn-accent" : ""}`}
              aria-pressed={tab === x.value}
              data-testid={`register-tab-${x.value || "all"}`}
              onClick={() => set("record_type")(x.value)}
            >
              {x.label}
            </button>
          ))}
        </div>
      )}
      <PmDuePanel registerKey={key} />
      {key === 'issues' && <IssueStoppedPanel />}
      {/* W8: the shared table toolbar of the site-data screens (registers that list sites) */}
      <TableToolbar
        testid="register-toolbar"
        views={viewsReady ? (
          <Suspense fallback={null}>
            <SavedViews
              screen={`register-${key}`}
              value={{
                ...f,
                layout: layout === "list" ? "" : layout,
                board_by: layout === "board" ? (sp.get("board_by") ?? "") : "",
                lane: layout === "board" ? (sp.get("lane") ?? "") : "",
                chx: layout === "chart" ? (sp.get("chx") ?? "") : "",
                chm: layout === "chart" ? (sp.get("chm") ?? "") : "",
                chk: layout === "chart" ? (sp.get("chk") ?? "") : "",
                pvr: layout === "pivot" ? (sp.get("pvr") ?? "") : "",
                pvc: layout === "pivot" ? (sp.get("pvc") ?? "") : "",
                pvm: layout === "pivot" ? (sp.get("pvm") ?? "") : "",
                calf: layout === "calendar" ? (sp.get("calf") ?? "") : "",
                tl: layout === "timeline" ? (sp.get("tl") ?? "") : "",
                tlp: layout === "timeline" ? (sp.get("tlp") ?? "") : "",
                ...(advTree ? { advanced: advTree } : {}),
              }}
              empty={VIEW_EMPTY}
              table={tbl}
              onApply={(v) =>
                setParams({
                  ...Object.fromEntries(
                    [...RF_KEYS, ...LAYOUT_KEYS].map((k) => [
                      k,
                      String((v as Record<string, unknown>)[k] ?? ""),
                    ]),
                  ),
                  adv: encodeFilter(v.advanced),
                })
              }
            />
          </Suspense>
        ) : undefined}
        search={<SearchBox testid="register-search" value={f.q} onChange={set("q")} placeholder={t("registers.search")} />}
        filter={viewsReady ? (
          <Suspense fallback={null}>
            <UnifiedFilter
              screen={`register-${key}`}
              value={advTree}
              onChange={(tree) => setParams({ adv: encodeFilter(tree) })}
              onClearAll={clearAll}
              extras={filterExtras}
            />
          </Suspense>
        ) : <span data-testid="register-filter-pending" />}
        extra={<PastedChip search={first?.search} />}
        count={
          <span className="flex items-center gap-2">
            {activeFilters > 0 && <span className="chip bg-accentSoft text-accentText" data-testid="toolbar-active-filters">{t("states.filters")} {activeFilters}</span>}
            <TableCount testid="register-count" noun={noun} total={screenTotal} filtered={total} active={activeFilters > 0} selected={picked.size} onClear={clearAll} />
            <button type="button" className="btn px-2 py-1 text-xs" data-testid="register-history-toggle" aria-expanded={showHistory} onClick={() => setShowHistory((v) => !v)}>
              <RotateCcw size={14} />{t("registers.history_title")}{history.length > 0 && <span className="chip bg-card text-ink">{history.length}</span>}
            </button>
          </span>
        }
        layout={
          /* V1: one Layout panel — the view switcher, the board's grouping and swimlanes while the board is on, and the Display options of the
             table layouts (list and wide table) */
          <LayoutPanel
            testid="register-view"
            views={{ value: view === "grid" ? "grid" : layout, options: viewOptions, onChange: pickView }}
            options={view === "vertical" && layout === "chart" ? (
              <>
                <label className="flex items-center gap-2 text-sm"><span className="text-mute">{t("chartv.axis")}</span>
                  <Select className="input w-auto py-1" data-testid="register-chart-axis" value={chAxis} onChange={(e) => setParams({ chx: e.target.value })}>
                    <option value="">{t("analytics.by_state")}</option>
                    {chAxisFields.map((x) => <option key={x.code} value={x.code}>{fieldLabel(x, i18n.language)}</option>)}
                  </Select>
                </label>
                <label className="flex items-center gap-2 text-sm"><span className="text-mute">{t("chartv.measure")}</span>
                  <Select className="input w-auto py-1" data-testid="register-chart-measure" value={chMeasure} onChange={(e) => setParams({ chm: e.target.value })}>
                    <option value="">{t("chartv.count")}</option>
                    {chNumeric.map((x) => <option key={x.code} value={x.code}>{fieldLabel(x, i18n.language)}</option>)}
                  </Select>
                </label>
                <label className="flex items-center gap-2 text-sm"><span className="text-mute">{t("chartv.kind")}</span>
                  <Select className="input w-auto py-1" data-testid="register-chart-kind" value={chKind} onChange={(e) => setParams({ chk: e.target.value === "bar" ? "" : e.target.value })}>
                    <option value="bar">{t("chartv.bar")}</option>
                    <option value="pie">{t("chartv.pie")}</option>
                  </Select>
                </label>
              </>
            ) : view === "vertical" && layout === "pivot" ? (
              <>
                <label className="flex items-center gap-2 text-sm"><span className="text-mute">{t("regviews.pivot_rows")}</span>
                  <Select className="input w-auto py-1" data-testid="register-pivot-rows" value={pvRow} onChange={(e) => setParams({ pvr: e.target.value === BY_STATE ? "" : e.target.value, ...(e.target.value === pvCol ? { pvc: "none" } : {}) })}>
                    {pvAxes.map((a) => <option key={a} value={a}>{pivotAxisLabel(a)}</option>)}
                  </Select>
                </label>
                <label className="flex items-center gap-2 text-sm"><span className="text-mute">{t("regviews.pivot_cols")}</span>
                  <Select className="input w-auto py-1" data-testid="register-pivot-cols" value={pvCol || "none"} onChange={(e) => setParams({ pvc: e.target.value === pvColDefault || (e.target.value === "none" && !pvColDefault) ? "" : e.target.value })}>
                    <option value="none">{t("regviews.pivot_no_cols")}</option>
                    {pvAxes.filter((a) => a !== pvRow).map((a) => <option key={a} value={a}>{pivotAxisLabel(a)}</option>)}
                  </Select>
                </label>
                <label className="flex items-center gap-2 text-sm"><span className="text-mute">{t("chartv.measure")}</span>
                  <Select className="input w-auto py-1" data-testid="register-pivot-measure" value={pvMeasure} onChange={(e) => setParams({ pvm: e.target.value })}>
                    <option value="">{t("chartv.count")}</option>
                    {numericFields(def).map((x) => <option key={x.code} value={x.code}>{t("chartv.sum_of", { field: fieldLabel(x, i18n.language) })}</option>)}
                  </Select>
                </label>
              </>
            ) : view === "vertical" && layout === "calendar" ? (
              <label className="flex items-center gap-2 text-sm"><span className="text-mute">{t("calview.field")}</span>
                <Select className="input w-auto py-1" data-testid="register-calendar-field" value={calField?.code ?? ""} onChange={(e) => setParams({ calf: e.target.value === calDates[0]?.code ? "" : e.target.value })}>
                  {calDates.map((x) => <option key={x.code} value={x.code}>{fieldLabel(x, i18n.language)}</option>)}
                </Select>
              </label>
            ) : view === "vertical" && layout === "board" ? (
              <>
                <label className="flex items-center gap-2 text-sm"><span className="text-mute">{t("regviews.board_by")}</span>
                  <Select className="input w-auto py-1" data-testid="register-board-by" value={boardBy} onChange={(e) => setParams({ board_by: e.target.value === defaultBoardBy(def) ? "" : e.target.value })}>
                    {statusFields(def).map((f) => <option key={f.code} value={f.code}>{fieldLabel(f, i18n.language)}</option>)}
                    <option value={BY_STATE}>{t("regviews.by_state")}</option>
                  </Select>
                </label>
                <label className="flex items-center gap-2 text-sm"><span className="text-mute">{t("board.swimlane")}</span>
                  <Select className="input w-auto py-1" data-testid="register-board-lane" value={lane} onChange={(e) => setParams({ lane: e.target.value === "none" ? "" : e.target.value })}>
                    {(def.record_types?.length ? ["none", "region", "type"] : ["none", "region"]).map((l) => <option key={l} value={l}>{l === "type" ? t("regviews.lane_type") : t(`board.lane_${l}`)}</option>)}
                  </Select>
                </label>
              </>
            ) : undefined}
            cards={view === "vertical" && layout === "board" ? { value: tbl.display.card, onChange: (v) => tbl.setDisplay({ card: v }) } : undefined}
            table={view === "vertical" && (layout === "list" || layout === "wide") ? tbl : undefined}
            formatCols={layout === "list" ? formatCols : undefined}
          />
        }
        primary={
          <SplitNewButton
            onNew={() => setRecord("new")}
            onImport={() => setUploading(true)}
            canImport={!!tpl}
          />
        }
        columns={view === "vertical" ? <ColumnMenu density={false} api={tbl} label={label} /> : undefined}
        exporter={
            <TemplateExportMenu
              testid="register-tools"
              exportTestid="register-export"
              source={key}
              hasTemplate={!!tpl}
              onBlank={() => void down(false)}
              onFilled={() => void down(true)}
              onUpload={() => setUploading(true)}
              onBatches={() => nav(`/templates?register=${key}`)}
              filters={Object.fromEntries(
                Object.entries({ ...f, ...(adv ? { filter: adv } : {}) }).filter(([, x]) => x),
              )}
              columns={[
                "site_code",
                "region",
                "record_type",
                "state",
                ...tbl.cols
                  .filter((c) => c.id.startsWith("f:"))
                  .map((c) => c.id.slice(2)),
              ]}
            />
        }
        more={
            <MoreMenu
              settings={key === 'gecol' ? 'register_gecol' : key === 'issues' ? 'register_issues' : key === 'contractors' ? 'register_contractors' : 'register'}
              items={[
                ...(key === "as_built"
                  ? [
                      {
                        id: "items",
                        label: t("asb.items_link"),
                        icon: <Ruler size={16} />,
                        testid: "register-asbuilt-items",
                        onSelect: () => nav("/as-built/items"),
                      },
                    ]
                  : []),
                ...(key === "hlc"
                  ? [
                      {
                        id: "hlc-legacy",
                        label: t("p4c.legacy_menu"),
                        icon: <ArrowRightLeft size={16} />,
                        testid: "register-hlc-legacy",
                        onSelect: () => setLegacy(true),
                      },
                    ]
                  : []),
                ...(key === "warehouse"
                  ? [
                      {
                        id: "wh",
                        label: t("wh.title"),
                        icon: <WarehouseIcon size={16} />,
                        testid: "register-warehouse-screen",
                        onSelect: () => nav("/warehouse"),
                      },
                    ]
                  : []),
                {
                  id: "col-lock",
                  label: t("registers.column_lock"),
                  icon: <Lock size={16} />,
                  testid: "register-column-lock",
                  onSelect: () => setPickOpen(true),
                },
                ...def.fields
                  .filter((x) => x.locked)
                  .map((x) => ({
                    id: `col-unlock-${x.code}`,
                    label: t("registers.column_unlock", { field: fieldLabel(x, i18n.language) }),
                    icon: <Unlock size={16} />,
                    testid: `register-column-unlock-${x.code}`,
                    onSelect: () => setColDlg({ code: x.code, locked: false }),
                  })),
                ...(canEditColumns(me) && !grid.admin
                  ? [
                      {
                        id: "col-settings",
                        label: t("settings.tab_register-columns"),
                        icon: <Columns3 size={16} />,
                        testid: "register-columns-settings",
                        onSelect: () => nav("/admin/settings/registers/columns"),
                      },
                    ]
                  : []),
                ...(grid.admin
                  ? [
                      {
                        id: "col-add",
                        label: t("regcols.add"),
                        icon: <Plus size={16} />,
                        testid: "register-column-add",
                        onSelect: grid.openAdd,
                      },
                      {
                        id: "col-manage",
                        label: t("regcols.manage"),
                        icon: <Columns3 size={16} />,
                        testid: "register-columns-manage",
                        onSelect: () =>
                          nav(
                            `/admin/settings/registers/columns?register=${key}`,
                          ),
                      },
                      {
                        id: "col-structure",
                        label: t("struct.edit_link"),
                        icon: <FileSpreadsheet size={16} />,
                        testid: "register-structure-edit",
                        onSelect: () =>
                          nav(
                            `/admin/settings/registers/columns?register=${key}&tab=structure`,
                          ),
                      },
                    ]
                  : []),
                {
                  id: "reset",
                  label: t("table.reset"),
                  icon: <RotateCcw size={16} />,
                  testid: "register-reset-cols",
                  onSelect: tbl.reset,
                },
              ]}
            />
        }
      />
      {showHistory && (
        <section className="card space-y-2 p-3" data-testid="register-history" aria-label={t("registers.history_title")}>
          <h2 className="text-sm font-bold">{t("registers.history_title")}</h2>
          {history.length === 0 ? (
            <p className="text-sm text-mute" data-testid="register-history-empty">{t("registers.history_empty")}</p>
          ) : (
            <ul className="divide-y divide-line">
              {history.map((h) => (
                <li key={h.id} className="flex items-center gap-2 py-1.5 text-sm" data-testid={`register-history-${h.id}`}>
                  <span className="min-w-0 flex-1 truncate">{h.text}</span>
                  <span className="shrink-0 text-xs text-mute">{new Date(h.at).toLocaleTimeString(i18n.language === "ar" ? "ar" : "en-GB", { hour: "2-digit", minute: "2-digit" })}</span>
                  {h.used ? (
                    <span className="chip bg-doneBg text-doneInk" data-testid={`register-history-used-${h.id}`}>{t("registers.history_undone")}</span>
                  ) : (
                    <button type="button" className="btn px-2 py-1 text-xs" data-testid={`register-history-revert-${h.id}`} onClick={h.run}>{t("common.undo")}</button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
      {tpl && (
        <TemplateUploadDialog
          open={uploading}
          onClose={() => setUploading(false)}
          templateId={tpl.template_id}
          templateName={`${name} · v${tpl.current_version}`}
          onDone={(b) => {
            setUploading(false);
            toast(t("grid.uploaded"));
            nav(`/registers/${key}/batches/${b.id}`);
          }}
        />
      )}
      {grid.dialogs}
      {key === "hlc" && (
        <HlcLegacyDialog open={legacy} onClose={() => setLegacy(false)} />
      )}
      <WhatsNewHint id="register-board-preview-2026-11">{t("whatsnew.register_traits")}</WhatsNewHint>
      <ActiveChips chips={chips} onClear={clearAll} />
      {engine.sorting.length > 0 && (
        <p className="mb-2 flex items-center gap-2 text-xs text-mute" data-testid="register-sort-scope">
          <span>{t("table.sort_loaded", { count: real.length })}</span>
          <button type="button" className="btn px-2 py-0.5 text-xs" data-testid="register-sort-clear" onClick={() => engine.setSorting([])}>{t("states.clear_filters")}</button>
        </p>
      )}
      {view === "grid" && (
        <RegisterGrid
          testid="register-grid"
          rows={sortedItems.filter((r) => !r.id.startsWith("tmp-"))}
          columns={[
            { id: "site", label: label("site") },
            { id: "region", label: label("region") },
            { id: "type", label: label("type") },
            ...fieldCols.map((c) => ({
              id: `f:${c.code}`,
              label: label(`f:${c.code}`),
            })),
            { id: "state", label: label("state") },
            { id: "ball", label: label("ball") },
            ...SYS_COLS.filter((id) => tbl.cols.some((c) => c.id === id)).map((id) => ({
              id,
              label: label(id),
            })),
          ]}
          cell={cell}
          onOpen={setRecord}
          canEdit={(cid, r) => {
            const fc = inlineField(cid);
            return (
              !!fc &&
              INLINE_TYPES.includes(fc.type) &&
              !fc.read_only &&
              (admin || (!fc.locked && !r.locked)) &&
              !!r.allowed_actions?.includes("edit")
            );
          }}
          editing={editing}
          onStartEdit={(id, col) => setEditing({ id, col })}
          renderEditor={(cid, r) => {
            const fc = inlineField(cid);
            if (!fc) return null;
            return (
              <GridCellEditor
                key={`${r.id}-${cid}`}
                field={fc}
                value={r.data[fc.code]}
                onClose={() => setEditing(null)}
                onSave={(v) => {
                  const before = r.data[fc.code];
                  save.mutate(
                    { record: r, patch: { data: { [fc.code]: v } } },
                    {
                      onError: (e) => toast(registerErrorMessage(t, e), "err"),
                      onSuccess: (saved) => savedToast(t("registers.inline_saved"), saved, fc.code, before),
                    },
                  );
                }}
              />
            );
          }}
        />
      )}
      {view === "vertical" && (
        <>
          {layout === "wide" && (
            <div className="mb-2 space-y-2">
              {!batch.on ? (
                <button type="button" className="btn" data-testid="batch-start" onClick={() => batch.setOn(true)}>{t("batchedit.start")}</button>
              ) : (
                <BatchEditBar
                  draft={batch.draft}
                  results={batch.results}
                  busy={batch.busy}
                  fieldLabel={(c) => { const f = def.fields.find((x) => x.code === c); return f ? fieldLabel(f, i18n.language) : c; }}
                  valueText={(_c, v) => (v === null || v === undefined ? "" : String(v))}
                  onSave={() => void batch.saveAll((id) => real.find((x) => x.id === id), (r, data) => save.mutateAsync({ record: r, patch: { data } }), (e) => registerErrorMessage(t, e)).then((out) => { const ok = out.filter((o) => o.status === "saved").length; if (ok) toast(t("batchedit.saved_n", { count: ok })); })}
                  onDiscard={batch.discard}
                  onExit={() => batch.setOn(false)}
                />
              )}
            </div>
          )}
          {layout === "wide" && (
            <RegisterWide
              def={def}
              records={real}
              admin={admin}
              regionName={(id) => rname(id as number | null)}
              onOpen={setRecord}
              pending={batch.on ? Object.fromEntries(Object.entries(batch.draft.changes).map(([id, r]) => [id, r.set])) : undefined}
              onSave={async (r, code, value) => {
                const before = r.data[code];
                if (batch.on) {
                  // batch mode: the edit waits in the draft; nothing is saved until Save all
                  batch.edit(r, r.site_code ?? r.id.slice(0, 8), code, before, value);
                  return null;
                }
                const saved = await save.mutateAsync({ record: r, patch: { data: { [code]: value } } });
                savedToast(t("registers.inline_saved"), saved, code, before);
                return saved;
              }}
              errorText={(e) => registerErrorMessage(t, e)}
              display={tbl.display}
              height={Math.max(320, (typeof window === "undefined" ? 800 : window.innerHeight) - 260)}
              current={recordId}
              picked={picked}
              onPick={flip}
              onPickAll={() =>
                setPicked(allPicked ? new Set() : new Set(real.map((r) => r.id)))
              }
              hasMore={false /* the "Load more" of the page below serves every layout */}
              loadingMore={list.isFetchingNextPage}
              onMore={() => void list.fetchNextPage()}
              loaded={list.isSuccess}
              filtered={activeFilters > 0}
              onClear={clearAll}
            />
          )}
          {layout === "board" && (
            <RegisterBoard
              def={def}
              records={real}
              by={boardBy}
              lane={lane}
              regionName={(id) => rname(id as number | null)}
              onOpen={setRecord}
              partial={partial}
              admin={admin}
              onMove={moveCard}
              onRefused={(why) => toast(why, "err")}
              onPreview={setPreviewId}
              size={tbl.display.card}
            />
          )}
          {layout === "gallery" && (
            <RegisterGallery
              def={def}
              records={real}
              regionName={(id) => rname(id as number | null)}
              onOpen={setRecord}
              partial={partial}
            />
          )}
          {layout === "matrix" && (
            <RegisterRiskMatrix def={def} records={real} onOpen={setRecord} partial={partial} admin={admin} onMove={rateRisk} onRefused={(why) => toast(why, "err")} riskTh={riskTh} />
          )}
          {layout === "feed" && (
            <RegisterFeed
              def={def}
              records={real}
              regionName={(id) => rname(id as number | null)}
              onOpen={setRecord}
              partial={partial}
            />
          )}
          {layout === "map" && (
            <RegisterMap records={real} regionId={f.region_id} partial={partial} />
          )}
          {layout === "chart" && (
            <RegisterChart def={def} records={real} axis={chAxis} measure={chMeasure} kind={chKind} partial={partial} />
          )}
          {layout === "pivot" && (
            <RegisterPivot def={def} records={real} rowAxis={pvRow} colAxis={pvCol} measure={pvMeasure} regionName={rname} partial={partial}
              onDrill={(conds) => setParams({ adv: encodeFilter(pivotDrillTree(conds, advTree)), layout: "", view: "" })} />
          )}
          {layout === "calendar" && (
            <RegisterCalendar def={def} records={real} field={calField} onOpen={setRecord} partial={partial} admin={admin} onMove={calField ? moveDate : undefined} />
          )}
          {layout === "timeline" && (
            <RegisterTimeline def={def} records={real} onOpen={setRecord} partial={partial} />
          )}
          {layout === "list" && (
          <div className="card gx overflow-hidden" {...displayAttrs(tbl.display)} data-testid="register-list-card">
            <div
              ref={listScrollRef}
              className="relative max-h-[calc(100dvh-18rem)] min-h-40 overflow-auto"
              data-testid="register-scroll"
            >
              <HeaderRow
                api={tbl}
                label={label}
                colMenu={grid.colMenu}
                sortState={engine.sorting}
                onSort={engine.toggleSort}
                sortable={(id) => id !== "rowno" && id !== "ball"}
                select={{
                  checked: allPicked,
                  indeterminate: picked.size > 0,
                  onChange: () =>
                    setPicked(
                      allPicked ? new Set() : new Set(real.map((r) => r.id)),
                    ),
                  label: t("table.select_all"),
                  testid: "register-select-all",
                }}
              />
              <div
                data-testid="register-list"
                role={items.length ? "list" : undefined}
                style={{ minWidth: W }}
              >
                {listVirt.padTop > 0 && <div role="presentation" data-testid="register-pad-top" style={{ height: listVirt.padTop }} />}
                {sortedItems.slice(listVirt.start, listVirt.end).map((r, vi) => {
                  const i = listVirt.start + vi;
                  const tmp = r.id.startsWith("tmp-"),
                    on = picked.has(r.id),
                    cur = recordId === r.id;
                  const g = gxRow(i, { picked: on, current: cur, muted: tmp });
                  return (
                    <div
                      key={r.id}
                      role="listitem"
                      aria-current={on || cur ? 'true' : undefined}
                      data-row-duplicate={tmp ? undefined : r.id}
                      data-testid={`reg-row-${r.id}`}
                      data-state={r.state}
                      data-locked={r.locked || undefined}
                      data-current={cur || undefined}
                      data-zebra={g["data-zebra"]}
                      data-picked={g["data-picked"]}
                      onClick={() => !tmp && setRecord(r.id)}
                      data-fmt-row={rowFmt(r)?.tone}
                      title={rowFmt(r) ? t("fmt.rule_hint", { rule: ruleText(rowFmt(r)!, formatCols, t, ragLabel) }) : undefined}
                      style={{ gridTemplateColumns: tracks(tbl.cols, true), ...(rowFmt(r) ? TONE_STYLE[rowFmt(r)!.tone] : {}) }}
                      className={`grid w-full cursor-pointer items-center border-b border-line text-start text-sm ${rowPad(tbl.density)} ${g.className}`}
                    >
                      <div className="sticky start-0 z-10 flex items-center justify-center gap-1 bg-inherit">
                        {!tmp && (
                          <button
                            type="button"
                            className="btn pointer-events-none absolute inset-0 z-10 px-1 text-xs opacity-0 focus:pointer-events-auto focus:opacity-100"
                            aria-label={`${t("table.open_selected")} ${r.site_code ?? r.id}`}
                            data-testid={`reg-open-${r.id}`}
                            onClick={(e) => { e.stopPropagation(); setRecord(r.id); }}
                            onKeyDown={(e) => {
                              // Enter opens the record (native button click),
                              // Space shows the quick preview
                              if (e.key === " ") {
                                e.preventDefault();
                                e.stopPropagation();
                                setPreviewId(r.id);
                              }
                            }}
                          >
                            {t("table.open_selected")}
                          </button>
                        )}
                        {!tmp && (
                          <SelectBox
                            checked={on}
                            onChange={() => engine.table.getRow(r.id)?.toggleSelected()}
                            label={t("table.select_row", {
                              code: r.site_code ?? r.id,
                            })}
                            testid={`reg-select-${r.id}`}
                          />
                        )}
                      </div>
                      {tbl.cols.map((c) => {
                        const p = pin(c, true, tbl.cols);
                        return (
                          <div
                            key={c.id}
                            data-col={c.id}
                            className={`min-w-0 px-2 ${p.className}`}
                            data-fmt={c.id.startsWith("f:") ? cellFmt(c.id, r)?.tone : undefined}
                            title={c.id.startsWith("f:") && cellFmt(c.id, r) ? t("fmt.rule_hint", { rule: ruleText(cellFmt(c.id, r)!, formatCols, t, ragLabel) }) : undefined}
                            style={{ ...p.style, ...(c.id.startsWith("f:") && cellFmt(c.id, r) ? { ...TONE_STYLE[cellFmt(c.id, r)!.tone], borderInlineStart: "3px solid currentColor" } : {}) }}
                          >
                            {c.id === "rowno" ? <span data-testid="reg-row-no"><RowNo n={i + 1} /></span> : histOn && c.id.startsWith("f:") ? (
                              <span className="group flex min-w-0 items-center gap-1"><span className="min-w-0 flex-1">{cell(c.id, r)}</span>
                                <span className="opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100 [@media(hover:none)]:opacity-100" role="presentation" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}><FieldHistory entityType="register_record" entityId={r.entity_id} field={c.id.slice(2)} label={label(c.id)} /></span></span>
                            ) : cell(c.id, r)}
                          </div>
                        );
                      })}
                    </div>
                  );
                })}
                {listVirt.padBottom > 0 && <div role="presentation" data-testid="register-pad-bottom" style={{ height: listVirt.padBottom }} />}
                {list.isLoading && <LoadingSkeleton />}
                {list.isSuccess &&
                  !items.length &&
                  (activeFilters ? (
                    <NoResults testid="register-empty" onClear={clearAll} />
                  ) : (
                    <EmptyState
                      testid="register-empty"
                      title={t("registers.empty")}
                    />
                  ))}
                {list.isError && (
                  <ErrorState onRetry={() => void list.refetch()} />
                )}
              </div>
              {numericVisible.length > 0 && (
                <div role="row" data-testid="register-totals" title={t("table.totals_loaded")} className="grid items-center border-t-2 border-line bg-card text-sm font-semibold" style={{ gridTemplateColumns: tracks(tbl.cols, true), minWidth: W }}>
                  <div role="cell" className="sticky start-0 z-10 bg-inherit" />
                  {tbl.cols.map((c, i) => {
                    const p = pin(c, true, tbl.cols);
                    const numeric = engineCols.find((x) => x.id === c.id)?.numeric;
                    return (
                      <div key={c.id} role="cell" data-col={c.id} data-testid={`register-total-${c.id}`} className={`min-w-0 truncate px-2 py-1 tabular-nums ${p.className}`} style={p.style}>
                        {numeric ? fmtTotal(listTotals[c.id] ?? null, i18n.language) : i === 0 ? t("totals.label") : ""}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
          )}
          {layout !== "list" && list.isError && (
            <ErrorState onRetry={() => void list.refetch()} />
          )}
          <BulkBar
            testid="register-bulk"
            count={picked.size}
            loaded={real.length}
            total={total}
            onClear={() => setPicked(new Set())}
            onSelectAll={() => void selectAllMatching()}
            selectAllBusy={selectingAll}
          >
            <button type="button" className="btn" data-testid="register-bulk-submit" onClick={() => void runBulkDecide("submit")}>
              {t("registers.submit_selected")}
            </button>
            <button type="button" className="btn" data-testid="register-bulk-approve" onClick={() => void runBulkDecide("approve")}>
              {t("registers.approve_selected")}
            </button>
            <button type="button" className="btn" data-testid="register-bulk-reject" onClick={() => setBulk("reject")}>
              {t("registers.reject_selected")}
            </button>
            <button
              type="button"
              className="btn"
              data-testid="register-bulk-lock"
              onClick={() => setBulk("lock")}
            >
              <Lock size={16} />
              {t("registers.lock_selected")}
            </button>
            <button
              type="button"
              className="btn"
              data-testid="register-bulk-unlock"
              onClick={() => setBulk("unlock")}
            >
              <Unlock size={16} />
              {t("registers.unlock_selected")}
            </button>
            <button
              type="button"
              className="btn"
              data-testid="register-bulk-void"
              onClick={() => setBulk("void")}
            >
              {t("registers.void_selected")}
            </button>
            {declaredLinks.length > 0 && (
              <button type="button" className="btn" data-testid="register-bulk-link" onClick={() => setBulkLink(true)}>
                {t("registers.bulk_link")}
              </button>
            )}
            <button
              type="button"
              className="btn"
              data-testid="register-bulk-set"
              onClick={() => setBulkSet(true)}
            >
              {t("registers.bulk_set")}
            </button>
            <button
              type="button"
              className="btn"
              data-testid="register-bulk-export"
              onClick={exportPicked}
            >
              {t("registers.bulk_export")}
            </button>
            <button
              type="button"
              className="btn"
              data-testid="register-bulk-find-replace"
              onClick={() => setFrOpen(true)}
            >
              {t("findReplace.button")}
            </button>
            {picked.size === 1 && (
              <button
                type="button"
                className="btn"
                data-testid="register-bulk-duplicate"
                onClick={() => startCopy([...picked][0])}
              >
                {t("registers.duplicate")}
              </button>
            )}
            {picked.size === 1 && (
              <button
                type="button"
                className="btn"
                data-testid="register-bulk-open"
                onClick={() => setRecord([...picked][0])}
              >
                {t("table.open_selected")}
              </button>
            )}
            <button
              type="button"
              className="btn"
              data-testid="register-bulk-copy"
              onClick={() => {
                void navigator.clipboard?.writeText(
                  real
                    .filter((r) => picked.has(r.id))
                    .map((r) => r.site_code ?? r.id)
                    .join("\n"),
                );
                toast(t("table.copied", { count: picked.size }));
              }}
            >
              {t("table.copy_codes")}
            </button>
          </BulkBar>
          <BulkLinkDialog
            key={bulkLink ? "link-open" : "link-closed"}
            open={bulkLink}
            registerKey={key}
            count={picked.size}
            siteId={commonSiteId(real.filter((x) => picked.has(x.id)))}
            links={declaredLinks.filter((l) => def.fields.some((f) => f.code === l.field && !f.read_only))}
            fields={def.fields}
            onClose={() => setBulkLink(false)}
            onApply={(c, v) => void runBulkSet(c, v)}
          />
          <BulkSetFieldDialog
            key={bulkSet ? "open" : "closed"}
            open={bulkSet}
            count={picked.size}
            fields={fieldCols.filter((c) => INLINE_TYPES.includes(c.type) && !c.read_only)}
            onClose={() => setBulkSet(false)}
            onApply={(c, v) => void runBulkSet(c, v)}
          />
          <FindReplaceDialog
            open={frOpen}
            onClose={() => setFrOpen(false)}
            registerKey={key}
            def={def}
            rows={real.filter((r) => picked.has(r.id))}
            admin={admin}
          />
          <RegisterQuickPreview
            def={def}
            record={real.find((x) => x.id === previewId) ?? null}
            onClose={() => setPreviewId(null)}
            onOpen={setRecord}
          />
          <RejectDialog
            open={bulk !== null}
            title={
              bulk
                ? t(`registers.bulk_title_${bulk}`, { count: picked.size })
                : ""
            }
            onClose={() => setBulk(null)}
            onSend={(reason) => {
              if (bulk) void runBulk(bulk, reason);
            }}
          />
        </>
      )}
      <SelectionStatusBar
        registerKey={key}
        columns={fieldCols.map((c) => ({ code: c.code, label: fieldLabel(c, i18n.language), type: c.type }))}
        rows={real.filter((r) => picked.has(r.id))}
        loaded={real.length}
        filtered={total}
        server={serverTotals.data ?? null}
      />
      <ShownFooter shown={real.length} filtered={total} />
      {list.hasNextPage && (
        <button
          className="btn mt-3"
          data-testid="register-more"
          disabled={list.isFetchingNextPage}
          onClick={() => void list.fetchNextPage()}
        >
          <Download size={16} />
          {t("registers.more")}
        </button>
      )}
      <RegisterDrawer
        def={def}
        recordId={recordId}
        nav={real.map((r) => r.id)}
        onClose={() => setRecord(null)}
        onOpen={setRecord}
      />
    </div>
  );
}


/** The register definition for a key, or the exact gate screen (soon / loading / error / away) both register pages show. */
function useRegisterDef(key: string): { def: RegisterDefinition } | { gate: ReactNode } {
  const { t } = useTranslation();
  const defs = useRegisterDefs();
  if (!isLive(key) && !isCustomKey(key)) return { gate: <RegisterSoon name={key} /> };
  if (defs.isLoading) return { gate: <LoadingSkeleton rows={3} /> };
  const def = defs.data?.find((d) => d.register_key === key);
  if (!def)
    return {
      gate: defs.isError ? (
        <p role="alert" className="text-lateInk">
          {t("errors.generic")}
        </p>
      ) : (
        <Navigate to="/my-work" replace />
      ),
    };
  return { def };
}

/** The register of `key` in the URL (`/registers/:key`), or of `registerKey` when another page embeds it (the Companies list). */
export function RegisterPage({ registerKey }: { registerKey?: string } = {}) {
  const params = useParams();
  const key = registerKey ?? params.key ?? "";
  const found = useRegisterDef(key);
  if (!("def" in found)) return found.gate;
  const def = found.def;
  return (<>
    <RegisterList key={key} def={def} />
    {key === "quality" ? (
      <div className="mx-auto max-w-5xl p-4">
        <InitiationDraftsPanel endpoint="/registers/quality/initiation-ai-drafts" testid="initiation-quality-drafts"
          titleAr="مسودات تأسيس الجودة والقبول المحفوظة" titleEn="Saved initiation quality AI drafts" />
      </div>
    ) : null}
  </>);
}

/**
 * Decision V5: a register record on its own full page (`/registers/:key/records/:id`), for the people who chose so in Settings >
 * Screens > Records. The same body as the drawer (RegisterRecordBody), so the fields, the documents, the comments, the history and
 * every action are identical in both; a new version (or any action that yields another record) moves the page to that record. The
 * back link returns to the register's list. The body's title is a Radix Dialog.Title, so the page provides a bare Dialog.Root
 * context (no dialog is drawn).
 */
export function RegisterRecordPage() {
  const { key = "", id = "" } = useParams();
  const found = useRegisterDef(key);
  if (!("def" in found)) return found.gate;
  const def = found.def;
  return <RegisterRecordView key={`${key}:${id}`} def={def} id={id} />;
}

function RegisterRecordView({ def, id }: { def: RegisterDefinition; id: string }) {
  const { t, i18n } = useTranslation();
  const nav = useNavigate();
  const q = useRegisterRecord(def.register_key, id);
  const name = (i18n.language === "ar" && def.name_ar) || def.name_en;
  return (
    <div className="mx-auto max-w-3xl space-y-3 p-4" data-testid="register-record-page">
      <Link className="text-sm text-link" data-testid="register-record-back" to={`/registers/${def.register_key}`}>
        {t("openrec.back", { name })}
      </Link>
      {q.data ? (
        <>
          <Dialog.Root open modal={false} onOpenChange={(o) => { if (!o) nav(`/registers/${def.register_key}`); }}>
            <div className="card p-4">
              <RegisterRecordBody def={def} record={q.data} onCreated={(rid) => nav(`/registers/${def.register_key}/records/${encodeURIComponent(rid)}`)} />
            </div>
          </Dialog.Root>
          <AskAboutRecordButton kind="register-record" id={id} />
        </>
      ) : (
        <p role={q.isError ? "alert" : undefined} className="card p-4 text-sm text-mute" data-testid="register-record-missing">
          {q.isError ? t("regErrors.not_found") : t("common.loading")}
        </p>
      )}
      {q.data && <RecordProjects registerKey={def.register_key} recordId={id} />}
    </div>
  );
}
