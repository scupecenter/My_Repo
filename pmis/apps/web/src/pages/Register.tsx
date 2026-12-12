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
import { RegisterRiskMatrix } from "@/components/RegisterRiskMatrix";
import { lazy, Suspense, useEffect, useRef, useState, type ClipboardEvent } from "react";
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
  type RegisterTotalsColumn,
} from "@/api/registers";
import { useGridMenus } from "@/api/uiFeatures";
import { fmtTotal, TOTAL_FNS, type TotalFn } from "@/lib/columnTotals";
import { useWriteCells } from "@/lib/useWriteCells";
import { parseTsv, toTsv } from "@/lib/rangeClip";
import { fillInputs, groupSkips, inRect, normaliseRect, pasteInputs, type RangeSel, type RangeSource } from "@/lib/registerRange";
import { RegisterRangeBar, type RangeNote } from "@/components/RegisterRangeBar";
import type { WriteCellInput } from "@/lib/writeCells";
import type { PastedField } from "@/lib/rangePaste";
import { loadPref, savePref } from "@/lib/localPref";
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
import { setExtra, useExtra } from "@/lib/uiExtras";
import type { ChartKind } from "@/components/ChartView";
import { useRememberedView } from "@/lib/viewPreference";
import { useOpenRecordMode } from "@/lib/openRecordPref";
import { GridCellEditor, INLINE_TYPES } from "@/components/GridCellEditor";
import { FieldValue } from "@/components/FieldValue";
import { RegisterGrid } from "@/components/RegisterGrid";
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

export function RegisterSoon({ name }: { name: string }) {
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

/** G3-2: one totals cell of the register totals row (the WideTable pattern): the function choice per column, saved per device under
 * `sham.totals.register-<key>.<code>`, and the total of the filtered rows from the server. The value is formatted like the cell formats it:
 * a percentage total carries `%` (percentage cells store whole numbers); a currency total is a plain number — the rows may mix currencies,
 * so no single symbol is shown. */
function RegisterTotalsCell({ code, label, col, storeKey, fieldType }: { code: string; label: string; col: RegisterTotalsColumn; storeKey: string; fieldType?: string }) {
  const { t, i18n } = useTranslation();
  const k = `sham.totals.${storeKey}.${code}`;
  const [fn, setFn] = useState<TotalFn>(() => {
    const v = loadPref<string>(k, "sum");
    return (TOTAL_FNS as readonly string[]).includes(v) ? (v as TotalFn) : "sum";
  });
  const value = fn === "count" ? col.count : fn === "sum" ? col.sum : fn === "avg" ? col.avg : fn === "min" ? col.min : col.max;
  return (
    <span className="flex items-center gap-1 whitespace-nowrap" data-testid={`register-totals-cell-${code}`}>
      <select className="input w-auto px-1 py-0 text-xs" aria-label={t("totals.fn_for", { col: label })} data-testid={`register-totals-fn-${code}`} value={fn}
        onChange={(e) => { const v = e.target.value as TotalFn; setFn(v); savePref(k, v); }}>
        {TOTAL_FNS.map((f) => <option key={f} value={f}>{t(`totals.${f}`)}</option>)}
      </select>
      <span className="font-semibold tabular-nums" data-testid={`register-totals-value-${code}`} data-fn={fn}>{fmtTotal(value, i18n.language)}{fieldType === "percentage" ? "%" : ""}</span>
    </span>
  );
}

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
  const setParams = (kv: Record<string, string>) =>
    setSp(
      (p) => {
        const n = new URLSearchParams(p);
        for (const [k, v] of Object.entries(kv)) {
          if (v) n.set(k, v);
          else n.delete(k);
        }
        return n;
      },
      { replace: true },
    );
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
  const listFilters: RecordFilters = {
    ...f,
    record_type: tab,
    ...(adv ? { filter: adv } : {}),
  };
  const list = useRegisterRecords(key, listFilters);
  // G3-2: the totals row — the org switch `grid_menus.totals` (Settings > Screens > Interface, G3-1) and the device switch `totals_row`
  // (Layout panel > Display) must both be on; the totals come from the server over the same filtered rows the list shows.
  const gridMenus = useGridMenus();
  const totalsRowOn = useExtra("totals_row");
  const showTotals = gridMenus.totals && totalsRowOn;
  const totals = useRegisterTotals(key, listFilters, showTotals && layout === "list");
  const save = useUpdateRecord(key);
  const batch = useBatchEdit<RegisterRecord>(key, true, () => toast(t("batchedit.resumed")));
  // 0.15.22: a System Admin edits a locked row or column (the database exempts admins too); everyone else sees it read-only.
  const me = useMe(true).data;
  const admin = !!me?.is_system_admin;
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
  const items = list.data?.pages.flatMap((p) => p.items) ?? [];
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
  const [bulk, setBulk] = useState<null | "lock" | "unlock" | "void">(null);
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
  const runBulk = async (kind: "lock" | "unlock" | "void", reason: string) => {
    const rows = real.filter((r) => picked.has(r.id));
    const eligible = (r: RegisterRecord) =>
      kind === "void"
        ? !!r.allowed_actions?.includes("void")
        : (kind === "lock") !== !!r.locked;
    let done = 0;
    const notDone: string[] = [];
    for (const r of rows) {
      if (!eligible(r)) {
        notDone.push(r.site_code ?? r.id.slice(0, 8));
        continue;
      }
      try {
        if (kind === "void")
          await voidRec.mutateAsync({ record: r, op: "void", note: reason });
        else
          await lockRec.mutateAsync({
            record: r,
            locked: kind === "lock",
            reason,
          });
        done += 1;
      } catch {
        notDone.push(r.site_code ?? r.id.slice(0, 8));
      }
    }
    toast(t("registers.bulk_result", { done, refused: notDone.length }));
    if (notDone.length)
      toast(t("registers.bulk_refused", { list: notDone.join(", ") }), "err");
    setBulk(null);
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
      if (el && (el.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName))) return;
      const u = lastUndo.current;
      if (!u || u.used || undoDeadline(0) > u.until) return;
      e.preventDefault();
      u.run();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);
  // G3-3 — range select, copy, paste and fill-down on the list view, over G3-1's writeCells core (one PATCH per record, one shared
  // bulk_action_id, guards + conversion + one-step undo inside the core). The range is over the visible columns (tbl.cols) and the loaded
  // rows only — the list is paged at 100, so a range never crosses pages (م-10: the footer says "loaded page only"). A plain click still
  // opens the record drawer (the row's onClick); Shift+click extends the range and never opens it. The gate is the same `rangeedit` key
  // as the Site Master grid (Settings > Screens > Tables, and the Layout panel's Display checkbox, via the `ranged` prop below).
  const writer = useWriteCells(key);
  const rangeEdit = tbl.display.rangeedit !== false;
  const [sel, setSel] = useState<RangeSel | null>(null);
  const rect = normaliseRect(sel);
  const [rangeNote, setRangeNote] = useState<RangeNote | null>(null);
  const [pendingConfirm, setPendingConfirm] = useState<{ cells: WriteCellInput[]; affected: number; wouldSkip: number } | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const bulkUndoRef = useRef<(() => void) | null>(null);
  const firstFieldCol = Math.max(0, tbl.cols.findIndex((c) => c.id.startsWith("f:")));
  const inRange = (r: number, c: number) => inRect(rect, r, c);
  // the display text of one cell, for copy and for fill-down: the same text the cell shows ("—" copies as empty; the ball column is people chips, not text)
  const cellText = (r: number, c: number): string => {
    const rec = items[r];
    const col = tbl.cols[c];
    if (!rec || !col) return "";
    if (col.id.startsWith("f:")) {
      const fc = fieldCols.find((x) => `f:${x.code}` === col.id);
      if (!fc) return "";
      const txt = showValue(fc, rec.data[fc.code], i18n.language, t);
      return txt === "—" ? "" : txt;
    }
    switch (col.id) {
      case "rowno": return String(r + 1);
      case "site": return rec.site_code ?? "";
      case "region": return rname(rec.region_id as number | null);
      case "type": return rec.record_type ? rec.record_type.toUpperCase() : "";
      case "state": return t(`regState.${rec.state}`);
      default: return "";
    }
  };
  // the write source of one cell: the record (version + rights + state for the core's guards) and the field (null = not a field column, never a
  // paste target). A locked record loses 'edit' here unless the caller is an admin (the same rule as canEdit/runBulkSet); the server's
  // read_only IS the derived flag (fieldsOf sets read_only: f.derived), so it feeds the core's 'computed' guard.
  const rangeSource = (r: number, c: number): RangeSource | null => {
    const rec = items[r];
    const col = tbl.cols[c];
    if (!rec || !col || !col.id.startsWith("f:")) return null;
    const fc = fieldCols.find((x) => `f:${x.code}` === col.id);
    if (!fc) return null;
    return {
      record: {
        id: rec.id,
        version: rec.version,
        state: rec.state,
        allowed_actions: !admin && rec.locked ? (rec.allowed_actions ?? []).filter((a) => a !== "edit") : (rec.allowed_actions ?? []),
        data: rec.data,
      },
      field: {
        code: fc.code,
        field_type: fc.type as PastedField["field_type"],
        ...(fc.options ? { options: fc.options } : {}),
        ...(fc.read_only ? { derived: true } : {}),
        locked: admin ? false : !!fc.locked,
      },
    };
  };
  const rangeSources = (): Array<Array<RangeSource | null>> =>
    items.map((_r, r) => tbl.cols.map((_c, c) => rangeSource(r, c)));
  const selectionTsv = (): string | null => {
    if (!rect) return null;
    const rows: string[][] = [];
    for (let r = rect.r0; r <= rect.r1; r++) {
      const line: string[] = [];
      for (let c = rect.c0; c <= rect.c1; c++) line.push(cellText(r, c));
      rows.push(line);
    }
    return toTsv(rows);
  };
  const rangeCellCount = rect ? (rect.r1 - rect.r0 + 1) * (rect.c1 - rect.c0 + 1) : 0;
  // copy the range as TSV (P3-4: a PMO register range pastes into a report as it shows) — the Copy button writes the clipboard directly;
  // Ctrl+C goes through the container's onCopy handler below, which carries the same text
  const copySelection = async () => {
    const text = selectionTsv();
    if (text === null) return;
    try {
      await navigator.clipboard.writeText(text);
      toast(t("gridEdit.copied", { count: rangeCellCount }));
    } catch {
      toast(t("gridEdit.copy_failed"), "err");
    }
  };
  const onCopyRange = (e: ClipboardEvent) => {
    if (!rangeEdit || !rect || editing) return;
    // a text field inside the scroll area keeps its own copy (a header filter, the inline editor)
    const el = e.target instanceof HTMLElement ? e.target : null;
    if (el && (el.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName))) return;
    const text = selectionTsv();
    if (text === null) return;
    e.clipboardData.setData("text/plain", text);
    e.preventDefault();
    toast(t("gridEdit.copied", { count: rangeCellCount }));
  };
  // one bulk write through the core: confirm above 100 writable cells, then run, then report + offer the one-step undo
  const runRangeWrite = async (cells: WriteCellInput[], opts?: { confirmed?: boolean }) => {
    const abort = new AbortController();
    abortRef.current = abort;
    const outcome = await writer.run(cells, { confirmed: opts?.confirmed, signal: abort.signal });
    abortRef.current = null;
    if (outcome.status === "over_limit") {
      toast(t("gridEdit.over_limit", { attempted: outcome.attempted, max: outcome.maxCells }), "err");
      setRangeNote({ done: 0, skipped: outcome.attempted, groups: [] });
      return;
    }
    if (outcome.status === "needs_confirm") {
      setPendingConfirm({ cells, affected: outcome.affected, wouldSkip: outcome.wouldSkip });
      return;
    }
    const res = outcome.result;
    setRangeNote({ done: res.done, skipped: res.skipped.length, groups: groupSkips(res.skipped) });
    if (res.undo) {
      // the bulk undo extends the existing history: one entry, one step, inverse PATCHes by record id (never by row position), Ctrl+Z inside 8 seconds
      const now = undoDeadline(0);
      const entry: UndoEntry = { id: now, text: t("gridEdit.done", { done: res.done, skipped: res.skipped.length }), at: now, used: false, until: undoDeadline(), run: () => undefined };
      entry.run = () => {
        if (entry.used) return;
        entry.used = true;
        setHistory((h) => h.map((x) => (x.id === entry.id ? { ...x, used: true } : x)));
        void writer.undo().then((u) => {
          if (!u) return;
          bulkUndoRef.current = null;
          setRangeNote({ done: u.done, skipped: u.skipped.length, groups: groupSkips(u.skipped) });
          toast(t("gridEdit.undo_done"));
        });
      };
      bulkUndoRef.current = entry.run;
      lastUndo.current = entry;
      setHistory((h) => [entry, ...h].slice(0, 10));
      toast(t("gridEdit.done", { done: res.done, skipped: res.skipped.length }), "ok", { ms: 8000, action: { label: t("gridEdit.undo"), onClick: entry.run } });
    } else {
      toast(t("gridEdit.done", { done: res.done, skipped: res.skipped.length }), res.skipped.length ? "err" : "ok");
    }
  };
  const onPasteRange = (e: ClipboardEvent) => {
    if (!rangeEdit || !rect || editing) return;
    const el = e.target instanceof HTMLElement ? e.target : null;
    if (el && (el.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName))) return;
    const grid = parseTsv(e.clipboardData.getData("text/plain"));
    if (grid.length === 0) return;
    e.preventDefault();
    const cells = pasteInputs(rangeSources(), grid, rect);
    if (!cells.length) {
      toast(t("gridEdit.paste_no_target"), "err");
      return;
    }
    void runRangeWrite(cells);
    // a block extends the selection to what it covered (SiteMasterGrid); a single value keeps the range
    const single = grid.length === 1 && (grid[0]?.length ?? 0) === 1;
    if (!single) {
      setSel({
        a: { r: rect.r0, c: rect.c0 },
        b: {
          r: Math.min(items.length - 1, rect.r0 + grid.length - 1),
          c: Math.min(tbl.cols.length - 1, rect.c0 + Math.max(...grid.map((g) => g.length)) - 1),
        },
      });
    }
  };
  // fill-down (Ctrl+D or the footer button): the top display text of each column to the rows below, through the same core as a paste
  const fillDown = () => {
    if (!rangeEdit || !rect || rect.r1 === rect.r0 || editing) return;
    const topTexts = tbl.cols.map((_c, c) => cellText(rect.r0, c));
    const cells = fillInputs(rangeSources(), rect, topTexts);
    if (!cells.length) {
      toast(t("gridEdit.paste_no_target"), "err");
      return;
    }
    void runRangeWrite(cells);
  };
  // bulk edit: one field, one value, each record through the normal edit path (If-Match, locks, field rules); the refused ones are listed
  const runBulkSet = async (code: string, value: unknown) => {
    const fc = def.fields.find((x) => x.code === code);
    let done = 0;
    const notDone: string[] = [];
    for (const r of real.filter((x) => picked.has(x.id))) {
      const ok = !!fc && !!r.allowed_actions?.includes("edit") && (admin || (!fc.locked && !r.locked));
      if (!ok) {
        notDone.push(r.site_code ?? r.id.slice(0, 8));
        continue;
      }
      try {
        await save.mutateAsync({ record: r, patch: { data: { [code]: value } } });
        done += 1;
      } catch {
        notDone.push(r.site_code ?? r.id.slice(0, 8));
      }
    }
    toast(t("registers.bulk_result", { done, refused: notDone.length }));
    if (notDone.length) toast(t("registers.bulk_refused", { list: notDone.join(", ") }), "err");
    setBulkSet(false);
    setBulkLink(false);
  };
  // export the selected rows as CSV (what the table shows, readable values; the UTF-8 mark keeps Arabic right in Excel)
  const exportPicked = () => {
    const q = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const head = [label("site"), label("state"), ...fieldCols.map((c) => fieldLabel(c, i18n.language))];
    const lines = real
      .filter((r) => picked.has(r.id))
      .map((r) => [r.site_code ?? "", r.state ?? "", ...fieldCols.map((c) => showValue(c, r.data[c.code], i18n.language, t))].map(q).join(","));
    const url = URL.createObjectURL(new Blob(["\ufeff" + [head.map(q).join(","), ...lines].join("\r\n")], { type: "text/csv;charset=utf-8" }));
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
  const cellFmt = (id: string, r: (typeof items)[number]) => {
    const x = fmtOf(r, id);
    if (builtIn && isClosedRisk(r.data.status)) return undefined;
    return cellRule(liveRules, id, x.v, fmtNow, x.shown);
  };
  const rowFmt = (r: (typeof items)[number]) => rowRule(liveRules, (col) => fmtOf(r, col), fmtNow);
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
        <select className="input w-full" aria-label={t("registers.column_lock_select")} data-testid="register-column-lock-select" value={colPick} onChange={(e) => setColPick(e.target.value)}>
          <option value="">{t("registers.column_lock_select")}</option>
          {def.fields.filter((x) => !x.read_only && !x.locked).map((x) => <option key={x.code} value={x.code}>{fieldLabel(x, i18n.language)}</option>)}
        </select>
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
                  <select className="input w-auto py-1" data-testid="register-chart-axis" value={chAxis} onChange={(e) => setParams({ chx: e.target.value })}>
                    <option value="">{t("analytics.by_state")}</option>
                    {chAxisFields.map((x) => <option key={x.code} value={x.code}>{fieldLabel(x, i18n.language)}</option>)}
                  </select>
                </label>
                <label className="flex items-center gap-2 text-sm"><span className="text-mute">{t("chartv.measure")}</span>
                  <select className="input w-auto py-1" data-testid="register-chart-measure" value={chMeasure} onChange={(e) => setParams({ chm: e.target.value })}>
                    <option value="">{t("chartv.count")}</option>
                    {chNumeric.map((x) => <option key={x.code} value={x.code}>{fieldLabel(x, i18n.language)}</option>)}
                  </select>
                </label>
                <label className="flex items-center gap-2 text-sm"><span className="text-mute">{t("chartv.kind")}</span>
                  <select className="input w-auto py-1" data-testid="register-chart-kind" value={chKind} onChange={(e) => setParams({ chk: e.target.value === "bar" ? "" : e.target.value })}>
                    <option value="bar">{t("chartv.bar")}</option>
                    <option value="pie">{t("chartv.pie")}</option>
                  </select>
                </label>
              </>
            ) : view === "vertical" && layout === "pivot" ? (
              <>
                <label className="flex items-center gap-2 text-sm"><span className="text-mute">{t("regviews.pivot_rows")}</span>
                  <select className="input w-auto py-1" data-testid="register-pivot-rows" value={pvRow} onChange={(e) => setParams({ pvr: e.target.value === BY_STATE ? "" : e.target.value, ...(e.target.value === pvCol ? { pvc: "none" } : {}) })}>
                    {pvAxes.map((a) => <option key={a} value={a}>{pivotAxisLabel(a)}</option>)}
                  </select>
                </label>
                <label className="flex items-center gap-2 text-sm"><span className="text-mute">{t("regviews.pivot_cols")}</span>
                  <select className="input w-auto py-1" data-testid="register-pivot-cols" value={pvCol || "none"} onChange={(e) => setParams({ pvc: e.target.value === pvColDefault || (e.target.value === "none" && !pvColDefault) ? "" : e.target.value })}>
                    <option value="none">{t("regviews.pivot_no_cols")}</option>
                    {pvAxes.filter((a) => a !== pvRow).map((a) => <option key={a} value={a}>{pivotAxisLabel(a)}</option>)}
                  </select>
                </label>
                <label className="flex items-center gap-2 text-sm"><span className="text-mute">{t("chartv.measure")}</span>
                  <select className="input w-auto py-1" data-testid="register-pivot-measure" value={pvMeasure} onChange={(e) => setParams({ pvm: e.target.value })}>
                    <option value="">{t("chartv.count")}</option>
                    {numericFields(def).map((x) => <option key={x.code} value={x.code}>{t("chartv.sum_of", { field: fieldLabel(x, i18n.language) })}</option>)}
                  </select>
                </label>
              </>
            ) : view === "vertical" && layout === "calendar" ? (
              <label className="flex items-center gap-2 text-sm"><span className="text-mute">{t("calview.field")}</span>
                <select className="input w-auto py-1" data-testid="register-calendar-field" value={calField?.code ?? ""} onChange={(e) => setParams({ calf: e.target.value === calDates[0]?.code ? "" : e.target.value })}>
                  {calDates.map((x) => <option key={x.code} value={x.code}>{fieldLabel(x, i18n.language)}</option>)}
                </select>
              </label>
            ) : view === "vertical" && layout === "board" ? (
              <>
                <label className="flex items-center gap-2 text-sm"><span className="text-mute">{t("regviews.board_by")}</span>
                  <select className="input w-auto py-1" data-testid="register-board-by" value={boardBy} onChange={(e) => setParams({ board_by: e.target.value === defaultBoardBy(def) ? "" : e.target.value })}>
                    {statusFields(def).map((f) => <option key={f.code} value={f.code}>{fieldLabel(f, i18n.language)}</option>)}
                    <option value={BY_STATE}>{t("regviews.by_state")}</option>
                  </select>
                </label>
                <label className="flex items-center gap-2 text-sm"><span className="text-mute">{t("board.swimlane")}</span>
                  <select className="input w-auto py-1" data-testid="register-board-lane" value={lane} onChange={(e) => setParams({ lane: e.target.value === "none" ? "" : e.target.value })}>
                    {(def.record_types?.length ? ["none", "region", "type"] : ["none", "region"]).map((l) => <option key={l} value={l}>{l === "type" ? t("regviews.lane_type") : t(`board.lane_${l}`)}</option>)}
                  </select>
                </label>
              </>
            ) : undefined}
            cards={view === "vertical" && layout === "board" ? { value: tbl.display.card, onChange: (v) => tbl.setDisplay({ card: v }) } : undefined}
            table={view === "vertical" && (layout === "list" || layout === "wide") ? tbl : undefined}
            totals={view === "vertical" && (layout === "list" || layout === "wide") ? { value: totalsRowOn, disabled: !gridMenus.totals, onChange: (v) => setExtra("totals_row", v) } : undefined}
            ranged={view === "vertical" && (layout === "list" || layout === "wide")}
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
      {view === "grid" && (
        <RegisterGrid
          testid="register-grid"
          rows={real}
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
            <RegisterRiskMatrix def={def} records={real} onOpen={setRecord} partial={partial} admin={admin} onMove={rateRisk} onRefused={(why) => toast(why, "err")} />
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
              className="relative max-h-[calc(100vh-18rem)] min-h-40 overflow-auto"
              data-testid="register-scroll"
              aria-label={t("gridEdit.keyboard_hint")}
              onCopy={onCopyRange}
              onPaste={onPasteRange}
            >
              <HeaderRow
                api={tbl}
                label={label}
                colMenu={grid.colMenu}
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
                {items.map((r, i) => {
                  const tmp = r.id.startsWith("tmp-"),
                    on = picked.has(r.id),
                    cur = recordId === r.id;
                  const g = gxRow(i, { picked: on, current: cur, muted: tmp });
                  return (
                    <div
                      key={r.id}
                      role="listitem"
                      tabIndex={0}
                      aria-current={on || cur ? 'true' : undefined}
                      onKeyDown={(e) => {
                        if (
                          (e.key === "Enter" || e.key === " ") &&
                          e.target === e.currentTarget
                        ) {
                          e.preventDefault();
                          // Enter opens the record, Space shows the quick preview
                          if (!tmp) {
                            if (e.key === " ") setPreviewId(r.id);
                            else setRecord(r.id);
                          }
                        }
                        // G3-3: keyboard range (م-9) — arrows move the anchor, Shift+arrows extend, Escape clears, Ctrl+D fills down; only
                        // when the row itself has focus, so the inline editor keeps its own keys. Left/Right follow the reading direction (RTL).
                        if (rangeEdit && e.target === e.currentTarget && !editing) {
                          if (e.key === "Escape" && sel) {
                            e.preventDefault();
                            setSel(null);
                          } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "d") {
                            e.preventDefault();
                            fillDown();
                          } else if (e.key.startsWith("Arrow")) {
                            e.preventDefault();
                            const rtl = typeof i18n.dir === "function" ? i18n.dir() === "rtl" : i18n.language === "ar";
                            const active = sel ? sel.b : { r: i, c: firstFieldCol };
                            let nr = active.r;
                            let nc = active.c;
                            if (e.key === "ArrowDown") nr = Math.min(items.length - 1, nr + 1);
                            else if (e.key === "ArrowUp") nr = Math.max(0, nr - 1);
                            else if (e.key === "ArrowRight") nc = Math.min(tbl.cols.length - 1, nc + (rtl ? -1 : 1));
                            else if (e.key === "ArrowLeft") nc = Math.max(0, nc + (rtl ? 1 : -1));
                            if (e.shiftKey && sel) setSel({ a: sel.a, b: { r: nr, c: nc } });
                            else setSel({ a: { r: nr, c: nc }, b: { r: nr, c: nc } });
                          }
                        }
                      }}
                      data-row-duplicate={tmp ? undefined : r.id}
                      data-testid={`reg-row-${r.id}`}
                      data-state={r.state}
                      data-locked={r.locked || undefined}
                      data-current={cur || undefined}
                      data-zebra={g["data-zebra"]}
                      data-picked={g["data-picked"]}
                      onClick={() => !tmp && setRecord(r.id)}
                      data-fmt-row={rowFmt(r)?.tone}
                      title={rowFmt(r) ? t("fmt.rule_hint", { rule: ruleText(rowFmt(r)!, formatCols, t) }) : undefined}
                      style={{ gridTemplateColumns: tracks(tbl.cols, true), ...(rowFmt(r) ? TONE_STYLE[rowFmt(r)!.tone] : {}) }}
                      className={`grid w-full cursor-pointer items-center border-b border-line text-start text-sm ${rowPad(tbl.density)} ${g.className}`}
                    >
                      <div className="sticky start-0 z-10 flex items-center justify-center gap-1 bg-inherit">
                        {!tmp && (
                          <SelectBox
                            checked={on}
                            onChange={() => flip(r.id)}
                            label={t("table.select_row", {
                              code: r.site_code ?? r.id,
                            })}
                            testid={`reg-select-${r.id}`}
                          />
                        )}
                      </div>
                      {tbl.cols.map((c, ci) => {
                        const p = pin(c, true, tbl.cols);
                        return (
                          <div
                            key={c.id}
                            data-col={c.id}
                            data-selected={rangeEdit && inRange(i, ci) ? "true" : undefined}
                            onMouseDown={(e) => {
                              if (!rangeEdit || e.button !== 0) return;
                              if (e.shiftKey && sel) {
                                e.stopPropagation();
                                e.preventDefault();
                                setSel({ a: sel.a, b: { r: i, c: ci } });
                              } else {
                                // a plain click sets the anchor and lets the row open the drawer, as before
                                setSel({ a: { r: i, c: ci }, b: { r: i, c: ci } });
                              }
                            }}
                            className={`min-w-0 px-2 ${p.className}${rangeEdit && inRange(i, ci) ? " ring-1 ring-inset ring-accent bg-accent/5" : ""}`}
                            data-fmt={c.id.startsWith("f:") ? cellFmt(c.id, r)?.tone : undefined}
                            title={c.id.startsWith("f:") && cellFmt(c.id, r) ? t("fmt.rule_hint", { rule: ruleText(cellFmt(c.id, r)!, formatCols, t) }) : undefined}
                            style={{ ...p.style, ...(c.id.startsWith("f:") && cellFmt(c.id, r) ? { ...TONE_STYLE[cellFmt(c.id, r)!.tone], borderInlineStart: "3px solid currentColor" } : {}) }}
                          >
                            {c.id === "rowno" ? <span data-testid="reg-row-no"><RowNo n={i + 1} /></span> : histOn && c.id.startsWith("f:") ? (
                              <span className="group flex min-w-0 items-center gap-1"><span className="min-w-0 flex-1">{cell(c.id, r)}</span>
                                <span className="opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100 [@media(hover:none)]:opacity-100" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}><FieldHistory entityType="register_record" entityId={r.entity_id} field={c.id.slice(2)} label={label(c.id)} /></span></span>
                            ) : cell(c.id, r)}
                          </div>
                        );
                      })}
                    </div>
                  );
                })}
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
              {layout === "list" && showTotals && totals.data && tbl.cols.some((c) => c.id.startsWith("f:") && totals.data!.columns.some((x) => x.code === c.id.slice(2))) && (
                <div
                  role="row"
                  data-testid="register-totals"
                  className="sticky bottom-0 z-10 grid w-full items-center border-t-2 border-line bg-card text-sm font-medium"
                  style={{ gridTemplateColumns: tracks(tbl.cols, true), minWidth: W }}
                >
                  <div className="sticky start-0 z-10 bg-inherit px-2 py-1" style={{ gridColumn: "1 / span 2" }} title={t("totals.filtered_count", { count: totals.data.filtered })}>
                    <span className="whitespace-nowrap text-xs font-semibold text-mute">{t("totals.label")}: {totals.data.filtered} · {t("totals.scope_filtered")}</span>
                  </div>
                  {tbl.cols.slice(1).map((c) => {
                    const code = c.id.startsWith("f:") ? c.id.slice(2) : null;
                    const col = code ? totals.data!.columns.find((x) => x.code === code) : undefined;
                    const field = code ? def.fields.find((x) => x.code === code) : undefined;
                    return (
                      <div key={c.id} data-col={c.id} className="min-w-0 px-2 py-1">
                        {col && field ? <RegisterTotalsCell code={code!} label={fieldLabel(field, i18n.language)} col={col} storeKey={`register-${key}`} fieldType={field.type} /> : null}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
          )}
          {layout === "list" && rangeEdit && rect && (
            <RegisterRangeBar
              cells={rangeCellCount}
              canFill={rect.r1 > rect.r0}
              note={rangeNote}
              progress={writer.progress}
              canUndo={writer.canUndo}
              busy={!!writer.progress}
              onCopy={() => void copySelection()}
              onFill={fillDown}
              onUndo={() => bulkUndoRef.current?.()}
              onCancel={() => abortRef.current?.abort()}
              onClear={() => { setSel(null); setRangeNote(null); }}
            />
          )}
          {pendingConfirm && (
            <FormDialog
              open={!!pendingConfirm}
              onClose={() => setPendingConfirm(null)}
              title={t("gridEdit.confirm_title", { count: pendingConfirm.affected })}
              testid="range-confirm"
              withReason={false}
              submitLabel={t("gridEdit.confirm")}
              onSubmit={() => { const p = pendingConfirm; setPendingConfirm(null); if (p) void runRangeWrite(p.cells, { confirmed: true }); }}
            >
              <p data-testid="range-confirm-text">{t("gridEdit.confirm_body", { affected: pendingConfirm.affected, skipped: pendingConfirm.wouldSkip })}</p>
            </FormDialog>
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

/** The register of `key` in the URL (`/registers/:key`), or of `registerKey` when another page embeds it (the Companies list). */
export function RegisterPage({ registerKey }: { registerKey?: string } = {}) {
  const { t } = useTranslation();
  const params = useParams();
  const key = registerKey ?? params.key ?? "";
  const defs = useRegisterDefs();
  if (!isLive(key) && !isCustomKey(key)) return <RegisterSoon name={key} />;
  if (defs.isLoading) return <LoadingSkeleton rows={3} />;
  const def = defs.data?.find((d) => d.register_key === key);
  if (!def)
    return defs.isError ? (
      <p role="alert" className="text-lateInk">
        {t("errors.generic")}
      </p>
    ) : (
      <Navigate to="/my-work" replace />
    );
  return <RegisterList key={key} def={def} />;
}

/**
 * Decision V5: a register record on its own full page (`/registers/:key/records/:id`), for the people who chose so in Settings >
 * Screens > Records. The same body as the drawer (RegisterRecordBody), so the fields, the documents, the comments, the history and
 * every action are identical in both; a new version (or any action that yields another record) moves the page to that record. The
 * back link returns to the register's list. The body's title is a Radix Dialog.Title, so the page provides a bare Dialog.Root
 * context (no dialog is drawn).
 */
export function RegisterRecordPage() {
  const { t } = useTranslation();
  const { key = "", id = "" } = useParams();
  const defs = useRegisterDefs();
  if (!isLive(key) && !isCustomKey(key)) return <RegisterSoon name={key} />;
  if (defs.isLoading) return <LoadingSkeleton rows={3} />;
  const def = defs.data?.find((d) => d.register_key === key);
  if (!def)
    return defs.isError ? (
      <p role="alert" className="text-lateInk">
        {t("errors.generic")}
      </p>
    ) : (
      <Navigate to="/my-work" replace />
    );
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
        <Dialog.Root open modal={false} onOpenChange={(o) => { if (!o) nav(`/registers/${def.register_key}`); }}>
          <div className="card p-4">
            <RegisterRecordBody def={def} record={q.data} onCreated={(rid) => nav(`/registers/${def.register_key}/records/${encodeURIComponent(rid)}`)} />
          </div>
        </Dialog.Root>
      ) : (
        <p role={q.isError ? "alert" : undefined} className="card p-4 text-sm text-mute" data-testid="register-record-missing">
          {q.isError ? t("regErrors.not_found") : t("common.loading")}
        </p>
      )}
    </div>
  );
}
