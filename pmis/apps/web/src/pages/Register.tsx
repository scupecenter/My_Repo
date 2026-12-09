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
  ChevronDown,
  ChevronRight,
  Warehouse as WarehouseIcon,
  Ruler,
  FileSpreadsheet,
} from "lucide-react";
import { RegisterRiskMatrix } from "@/components/RegisterRiskMatrix";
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
  useRegisterGroups,
  useTemplates,
  useUpdateRecord,
  type RecordFilters,
} from "@/api/registers";
import { decodeFilter, encodeFilter, useFilterFields, type FilterTree } from "@/api/views";
import { checklistSelOf, withChecklist, withoutField } from "@/lib/registerChecklist";
import { ColumnChecklist } from "@/components/ColumnChecklist";
import { useDashNumberFormatSettings } from "@/api/dashNumberFormat";
import { fmtNum, setDashFormat } from "@/lib/dashFormat";
import { parseTsv, rectCells, toTsv, type CellRect } from "@/lib/rangeClip";
import { pastedValue } from "@/lib/rangePaste";
import { PIVOT_NONE } from "@/lib/pivot";
import { cellRule, colRange, databarColor, DEFAULT_REVIEW_RULE, isClosedRisk, rangeShare, rowRule, scaleBackground, TONE_STYLE, visualRule, type FormatRule, type RuleKind } from "@/lib/condFormat";
import { FormDialog } from "@/components/FormDialog";
import { ruleText, type FormatCol } from "@/components/FormatRulesEditor";
import { useRegions } from "@/api/sites";
import type { ExtraField } from "@/components/UnifiedFilter";
import type { RegisterDefinition, RegisterRecord } from "@/api/types";
import { TemplateExportMenu } from "@/components/TemplateExportMenu";
import { PmDuePanel } from "@/components/PmDuePanel";
import { IssueStoppedPanel } from "@/components/IssueStoppedPanel";
import { LayoutPanel, type ViewOption } from "@/components/LayoutPanel";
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
import { applyRegSort, formatSort, parseSort, sortKeyOf, sortRankOf } from "@/lib/registerSort";
import { totalColCodes } from "@/lib/registerTotals";
import { useUiFeatures } from "@/api/uiFeatures";
import { useGridGroups } from "@/api/uiGridGroups";
import { buildGroupEntries, sameGroup, formatGroup, groupedSort, groupKeyOf, parseGroup, pathKey, rowGroupValue, type GroupEntry } from "@/lib/registerGroups";
import type { HeaderMenuItem } from "@/components/TableKit";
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
const LAYOUT_KEYS = ["layout", "board_by", "lane", "calf", "chx", "chm", "chk", "tl", "pvr", "pvc", "pvm", "grp", "gb"] as const;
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
  pvr?: string;
  pvc?: string;
  pvm?: string;
  /** XL-7 g3: the row grouping of the list layout (`grp`, up to two column keys), kept with the view */
  grp?: string;
  /** 0.15.6221: `month` groups the date columns of `grp` by calendar month */
  gb?: string;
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
  grp: "",
  gb: "",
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
  // 0.15.1373 (grid Excel features, batch 1): the multi-column sort lives in the URL beside the filters and goes to the server.
  const sortParam = sp.get("sort") ?? "";
  const sortKeys = parseSort(sortParam);
  const menus = useUiFeatures().grid_menus;
  // 0.15.9525 (XL-7 g2): row grouping of the list layout (Settings switch, default off); the keys live in the URL beside `sort`.
  const gg = useGridGroups();
  // 0.15.1376 (grid Excel b3, survey item 8): the one number format (grouping, Arabic digits) also holds on this page's cells and totals.
  const numFmt = useDashNumberFormatSettings();
  setDashFormat({ grouping: numFmt.grouping, arabicDigits: numFmt.arabic_digits });
  // 0.15.1374 (batch 2): the filter whitelist gates which columns offer the value checklist (a condition on a field the
  // caller may not filter would 422).
  const filterFields = useFilterFields(`register-${key}`);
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
    setParams({ ...Object.fromEntries(RF_KEYS.map((k) => [k, ""])), adv: "", sort: "" });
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
  const groupOptions = [
    { key: "site_code", label: t("sites.code") },
    { key: "record_type", label: t("registers.record_type") },
    { key: "state", label: t("registers.state") },
    ...def.fields.filter((x) => x.in_list && groupKeyOf(`f:${x.code}`, x.type)).map((x) => ({ key: x.code, label: fieldLabel(x, i18n.language) })),
  ].filter((o) => o.key !== "record_type" || !!def.record_types?.length);
  const grp = parseGroup(sp.get("grp") ?? "").filter((k) => groupOptions.some((o) => o.key === k));
  const grouped = gg.enabled && view === "vertical" && layout === "list" && grp.length > 0;
  // 0.15.6221: with `gb=month` the date columns of the grouping form one group per calendar month
  const dateCodes = def.fields.filter((x) => x.type === "date").map((x) => x.code);
  const monthKeys = useMemo(() => new Set(sp.get("gb") === "month" ? dateCodes.filter((c) => grp.includes(c)) : []), [sp, def.fields, grp.join(",")]); // eslint-disable-line react-hooks/exhaustive-deps
  const byMonth = monthKeys.size > 0;
  const hasDateGroup = grp.some((k) => dateCodes.includes(k));
  const list = useRegisterRecords(key, {
    ...f,
    record_type: tab,
    ...(grouped ? { sort: groupedSort(grp, sortKeys) } : menus?.sort !== false && sortParam ? { sort: sortParam } : {}),
    ...(adv ? { filter: adv } : {}),
  });
  const save = useUpdateRecord(key);
  const batch = useBatchEdit<RegisterRecord>(key, true, () => toast(t("batchedit.resumed")));
  // 0.15.22: a System Admin edits a locked row or column (the database exempts admins too); everyone else sees it read-only.
  const me = useMe(true).data;
  const admin = !!me?.is_system_admin;
  const [editing, setEditing] = useState<{ id: string; col: string } | null>(
    null,
  );
  // 0.15.1381 (grid Excel c1, XL-4): the range selection of the list (click, then shift-click), copied as spreadsheet text.
  // Paste and fill-down land with c2/c3 on the same save path as the one-cell edit.
  const [sel, setSel] = useState<{ a: { r: number; c: number }; b: { r: number; c: number } } | null>(null);
  const [rangeNote, setRangeNote] = useState<{ done: number; skipped: number } | null>(null);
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
  // 0.15.1373: the sort entries of the header menu, ahead of the column entries (the server sorts; blanks last, the fixed order breaks ties).
  const sortMenu = (id: string): HeaderMenuItem[] => {
    if (menus?.sort === false) return [];
    const fld = id.startsWith("f:") ? def.fields.find((x) => x.code === id.slice(2)) : undefined;
    const sk = sortKeyOf(id, fld?.type);
    if (!sk) return [];
    const rank = sortRankOf(sortKeys, sk);
    const cur = sortKeys.find((k) => k.col === sk);
    const mark = (d: "asc" | "desc") => (cur && cur.dir === d ? ` (${rank})` : "");
    const go = (dir: "asc" | "desc", add: boolean) => () => setParams({ sort: formatSort(applyRegSort(sortKeys, sk, dir, add)) });
    const items: HeaderMenuItem[] = [
      { id: "sort-asc", label: t("registers.sort_asc_col") + mark("asc"), testid: `sort-asc-${id}`, onSelect: go("asc", false) },
      { id: "sort-desc", label: t("registers.sort_desc_col") + mark("desc"), testid: `sort-desc-${id}`, onSelect: go("desc", false) },
    ];
    if (sortKeys.length && sortKeys.length < 4) {
      items.push(
        { id: "sort-then-asc", label: t("registers.sort_then_asc"), testid: `sort-then-asc-${id}`, onSelect: go("asc", true) },
        { id: "sort-then-desc", label: t("registers.sort_then_desc"), testid: `sort-then-desc-${id}`, onSelect: go("desc", true) },
      );
    }
    if (sortKeys.length) items.push({ id: "sort-clear", label: t("registers.sort_clear"), testid: `sort-clear-${id}`, onSelect: () => setParams({ sort: "" }) });
    return items;
  };
  const colMenuWithSort = (id: string): HeaderMenuItem[] => [...sortMenu(id), ...grid.colMenu(id)];

  // 0.15.1374 (batch 2): the value checklist of a column, below the menu entries. The grid column id maps onto the sort
  // whitelist key (the endpoint) and the filter-tree field; the query for the values carries every current filter except
  // the condition of this column, so the list does not narrow itself away.
  const colChecklist = (id: string): { col: string; field: string } | null => {
    if (menus?.filter === false) return null;
    const fld = id.startsWith("f:") ? def.fields.find((x) => x.code === id.slice(2)) : undefined;
    const sk = sortKeyOf(id, fld?.type);
    if (!sk) return null;
    const field = id.startsWith("f:") ? id : sk;
    if (!(filterFields.data?.items ?? []).some((x) => x.key === field)) return null;
    return { col: sk, field };
  };
  const colExtra = (id: string, close: () => void): ReactNode => {
    const cc = colChecklist(id);
    if (!cc) return undefined;
    const sel = checklistSelOf(advTree, cc.field);
    // a condition of another kind on the same field (contains, ...) is the advanced builder's own; applying the checklist
    // replaces it, like the AutoFilter of Excel replaces another filter of the column.
    const hasCond = sel.values.length > 0 || sel.blanks;
    return (
      <ColumnChecklist
        id={id}
        regKey={key}
        col={cc.col}
        filters={{ ...f, filter: encodeFilter(withoutField(advTree, cc.field)) }}
        sel={hasCond ? sel : null}
        onApply={(next) => {
          setParams({ adv: encodeFilter(withChecklist(advTree, cc.field, next)) });
          close();
        }}
      />
    );
  };

  // 0.15.1376 (grid Excel b3): the opt-in totals row (per device, Layout panel Display). The visible number fields of the
  // table are totaled on the server over the permitted + filtered rows; the first cell carries the filtered row count.
  const totalsOn = menus?.totals !== false && tbl.display.totals;
  const totalCols = totalColCodes(tbl.cols, fieldCols);
  const totalsQ = useRegisterTotals(key, totalCols, { ...f, filter: encodeFilter(advTree) }, totalsOn);
  // XL-7 g2 (spec docs/plans/specs/register-row-grouping.md): the group headers. Counts and subtotals come from the server (the whole filtered
  // scope, not the loaded page); the rows are the list itself, sorted by the group keys, with a header drawn where the group changes.
  const groupsQ = useRegisterGroups(key, grp, totalCols, { ...f, filter: encodeFilter(advTree) }, grouped, byMonth);
  const [foldMap, setFoldMap] = useState<Record<string, string[]>>(() => {
    try { return JSON.parse(localStorage.getItem(`reg-group:${key}`) ?? "{}") as Record<string, string[]>; } catch { return {}; }
  });
  const foldKey = formatGroup(grp) + (byMonth ? ":m" : "");
  const closed = new Set(foldMap[foldKey] ?? []);
  const setClosed = (next: Set<string>) => {
    setSel(null); // a fold hides rows: the range selection (rows of one group) ends with it
    const m = { ...foldMap, [foldKey]: [...next] };
    setFoldMap(m);
    try { localStorage.setItem(`reg-group:${key}`, JSON.stringify(m)); } catch { /* private mode: the fold lasts for this visit */ }
  };
  const [wantOpen, setWantOpen] = useState<Set<string>>(new Set());
  // 0.15.6222: the export of a grouped grid carries a header row, subtotal rows and a grand total only when the person turns it on (default off, per device)
  const [subExport, setSubExport] = useState<boolean>(() => { try { return localStorage.getItem(`reg-group-sub:${key}`) === "1"; } catch { return false; } });
  const setSubExportKept = (v: boolean) => { setSubExport(v); try { localStorage.setItem(`reg-group-sub:${key}`, v ? "1" : "0"); } catch { /* private mode */ } };
  const rowEntries: GroupEntry<RegisterRecord>[] = grouped
    ? buildGroupEntries(items, grp, groupsQ.data?.groups, closed, !!hasNextPage, monthKeys)
    : items.map((r, i) => ({ kind: "row" as const, row: r, index: i }));
  // unfolding a group the loaded rows have not reached yet loads the next pages until its first row shows
  useEffect(() => {
    if (!grouped || !wantOpen.size || !hasNextPage || isFetchingNextPage) return;
    const reached = new Set(items.map((r) => pathKey([rowGroupValue(r, grp[0]!, monthKeys)])));
    if ([...wantOpen].some((k) => !reached.has(k))) void fetchNextPage();
  }, [grouped, wantOpen, hasNextPage, isFetchingNextPage, items.length, fetchNextPage]); // eslint-disable-line react-hooks/exhaustive-deps
  const groupText = (level: number, v: string | null): string => {
    if (v === null) return t("registers.group_blank");
    const k = grp[level];
    return k === "state" ? t(`regState.${v}`, { defaultValue: v }) : k === "record_type" ? v.toUpperCase() : v;
  };
  const toggleGroup = (h: Extract<GroupEntry<RegisterRecord>, { kind: "head" }>) => {
    const next = new Set(closed);
    if (!h.reached) { setWantOpen(new Set([...wantOpen, h.key])); return; }
    if (next.has(h.key)) next.delete(h.key); else next.add(h.key);
    setClosed(next);
  };
  const groupHead = (h: Extract<GroupEntry<RegisterRecord>, { kind: "head" }>) => {
    const name = groupText(h.level, h.path[h.level] ?? null);
    const subCols = tbl.cols.map((c) => (c.id.startsWith("f:") ? h.group?.cols[c.id.slice(2)] : undefined));
    const firstSub = subCols.findIndex((x) => !!x);
    const span = Math.max(1, firstSub < 0 ? tbl.cols.length : firstSub);
    return (
      <div
        key={`g-${h.key}`}
        role="listitem"
        data-testid="reg-group-head"
        data-group-level={h.level}
        data-group-open={h.open}
        style={{ gridTemplateColumns: tracks(tbl.cols, true) }}
        className="grid w-full items-center border-b border-line bg-accentSoft/40 text-start text-sm font-semibold"
      >
        <div className="sticky start-0 z-10 bg-inherit" />
        <button
          type="button"
          className="flex min-w-0 items-center gap-1 px-2 py-1.5 text-start"
          style={{ gridColumn: `2 / span ${span}`, paddingInlineStart: `${0.5 + h.level * 1.25}rem` }}
          aria-expanded={h.open}
          aria-label={t("registers.group_toggle", { name })}
          title={h.reached ? undefined : t("registers.group_unloaded")}
          data-testid={`reg-group-toggle-${h.level}`}
          onClick={() => toggleGroup(h)}
        >
          {h.open ? <ChevronDown size={14} aria-hidden /> : <ChevronRight size={14} aria-hidden className="rtl:rotate-180" />}
          <span className="truncate">{name}</span>
          {h.group && <span className="chip bg-card text-ink tabular-nums" data-testid="reg-group-count" title={t("registers.group_rows", { count: h.group.count })}>{fmtNum(h.group.count)}</span>}
        </button>
        {tbl.cols.map((c, ci) => {
          if (ci < span) return null;
          const sub = subCols[ci];
          return (
            <div key={c.id} data-col={c.id} className="min-w-0 px-2 tabular-nums">
              {sub && (
                <span data-testid={`reg-group-sum-${c.id.slice(2)}`} title={t("registers.totals_tip", { count: sub.count, sum: sub.sum === null ? "—" : fmtNum(sub.sum), avg: sub.avg === null ? "—" : fmtNum(sub.avg) })}>
                  {sub.sum === null ? <Empty /> : fmtNum(sub.sum)}
                </span>
              )}
            </div>
          );
        })}
      </div>
    );
  };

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
  // 0.15.1381 (grid Excel b4): the color scales and data bars of the person's rules; the range is the loaded rows' (display only, per column)
  const fmtRanges: Record<string, { min: number; max: number }> = {};
  for (const rule of liveRules ?? []) {
    if ((rule.op === "scale" || rule.op === "databar") && !fmtRanges[rule.col]) {
      const range = colRange(items.map((r) => fmtOf(r, rule.col).v));
      if (range) fmtRanges[rule.col] = range;
    }
  }
  const cellVisual = (id: string, r: (typeof items)[number], matched: FormatRule | undefined) => {
    const v = fmtOf(r, id).v;
    const range = fmtRanges[id];
    if (!range) return {};
    const bar = visualRule(liveRules, id, "databar");
    const barShare = bar ? rangeShare(v, range) : undefined;
    const scale = !matched ? visualRule(liveRules, id, "scale") : undefined; // an explicit condition wins over the gradient
    const scaleShare = scale ? rangeShare(v, range) : undefined;
    return {
      ...(bar && barShare !== undefined ? { bar, barShare } : {}),
      ...(scale && scaleShare !== undefined ? { scale, scaleShare } : {}),
    };
  };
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

  // 0.15.1381 (grid Excel c1): the selected rectangle (rows of the loaded page by the visible columns). The selection lives
  // on the loaded page only: the list pages at 100, server-sorted, so there are no cross-page ranges.
  const rangeEdit = tbl.display.rangeedit;
  const rect: CellRect | null = sel
    ? { r0: Math.min(sel.a.r, sel.b.r), r1: Math.max(sel.a.r, sel.b.r), c0: Math.min(sel.a.c, sel.b.c), c1: Math.max(sel.a.c, sel.b.c) }
    : null;
  const inRect = (r: number, c: number) => rect !== null && r >= rect.r0 && r <= rect.r1 && c >= rect.c0 && c <= rect.c1;
  // The display text of a cell, as the grid shows it (the grid number format of b3 included); the clipboard carries this text.
  const cellText = (ri: number, ci: number): string => {
    const r = items[ri], col = tbl.cols[ci];
    if (!r || !col) return "";
    const id = col.id;
    if (id === "rowno") return String(ri + 1);
    if (id === "site") return r.site_code ?? "";
    if (id === "region") return rname(r.region_id as number | null);
    if (id === "type") return r.record_type ? r.record_type.toUpperCase() : "";
    if (id === "state") return t(`regState.${r.state}`);
    if (id.startsWith("f:")) {
      const fc = fieldCols.find((x) => `f:${x.code}` === id);
      if (!fc) return "";
      const v = r.data[fc.code];
      if (fc.type === "number" && typeof v === "number" && Number.isFinite(v)) return fmtNum(v);
      if ((fc.type as string) === "percentage" && typeof v === "number" && Number.isFinite(v)) return `${Math.max(0, Math.min(100, v))}%`;
      const txt = showValue(fc, v, i18n.language, t);
      return txt === "-" ? "" : txt;
    }
    return "";
  };
  const copyRange = (e: React.ClipboardEvent<HTMLElement>) => {
    if (!rangeEdit || !rect || editing) return;
    e.clipboardData.setData("text/plain", toTsv(rectCells(items, tbl.cols.length, rect, cellText)));
    e.preventDefault();
  };
  // 0.15.1381 (grid Excel c2/c3): paste and fill-down write through the register one-cell save, one save per record with
  // all its pasted fields in the one patch. A cell the person cannot edit (no edit right, a locked row or column, a
  // read-only, computed or non-field column, a text that does not parse) is skipped, never written; the footer counts
  // saved and skipped. The shared core writes `nrows` x `ncols` cells from column rect.c0, starting at row startR.
  const writeCells = async (startR: number, getText: (i: number, j: number) => string, nrows: number, ncols: number) => {
    if (!rect) return;
    let done = 0, skipped = 0;
    const writes = new Map<number, { rec: (typeof items)[number]; data: Record<string, unknown>; cells: number }>();
    for (let i = 0; i < nrows; i++)
      for (let j = 0; j < ncols; j++) {
        const ri = startR + i, ci = rect.c0 + j;
        const rec = items[ri], col = tbl.cols[ci];
        const fc = col && col.id.startsWith("f:") ? fieldCols.find((x) => `f:${x.code}` === col.id) : undefined;
        const text = getText(i, j);
        const editable =
          !!fc && INLINE_TYPES.includes(fc.type) && !fc.read_only &&
          (admin || (!fc.locked && !rec?.locked)) && !!rec?.allowed_actions?.includes("edit");
        if (!rec || !fc || !editable || text === "") { skipped++; continue; }
        const v = pastedValue(fc, text);
        if (v === undefined) { skipped++; continue; }
        if (String(v) === String(rec.data[fc.code] ?? "")) { done++; continue; } // unchanged: counts, no write (N-054 parity)
        const w = writes.get(ri) ?? { rec, data: {}, cells: 0 };
        w.data[fc.code] = v;
        w.cells++;
        writes.set(ri, w);
      }
    for (const w of writes.values()) {
      try {
        await save.mutateAsync({ record: w.rec, patch: { data: w.data } });
        done += w.cells;
      } catch {
        skipped += w.cells;
      }
    }
    setRangeNote({ done, skipped });
  };
  const pasteRange = async (e: React.ClipboardEvent<HTMLElement>) => {
    if (!rangeEdit || !rect || editing) return;
    const grid = parseTsv(e.clipboardData.getData("text/plain"));
    if (!grid.length) return;
    e.preventDefault();
    const single = grid.length === 1 && grid[0]!.length === 1;
    // one value pasted on a range fills the whole range; a block goes from the top left cell of the range
    const nrows = single ? rect.r1 - rect.r0 + 1 : grid.length;
    const ncols = single ? rect.c1 - rect.c0 + 1 : Math.max(...grid.map((g) => g.length));
    await writeCells(rect.r0, (i, j) => (single ? grid[0]![0]! : (grid[i]?.[j] ?? "")), nrows, ncols);
  };
  // c3: fill down copies the displayed text of each column's top cell into the rows below, through the same write path.
  const fillDown = async () => {
    if (!rangeEdit || !rect || editing || rect.r1 === rect.r0) return;
    const top = rectCells(items, tbl.cols.length, { r0: rect.r0, r1: rect.r0, c0: rect.c0, c1: rect.c1 }, cellText)[0] ?? [];
    await writeCells(rect.r0 + 1, (_i, j) => top[j] ?? "", rect.r1 - rect.r0, rect.c1 - rect.c0 + 1);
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
                grp: layout === "list" ? formatGroup(grp) : "",
                gb: layout === "list" && byMonth ? "month" : "",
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
            totals={menus?.totals !== false}
            ranged={layout === "list"}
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
            ) : view === "vertical" && layout === "list" && gg.enabled ? (
              <>
                {[0, 1].map((lv) => (
                  <label key={lv} className="flex items-center gap-2 text-sm"><span className="text-mute">{t(lv === 0 ? "registers.group_by" : "registers.group_then")}</span>
                    <select
                      className="input w-auto py-1"
                      data-testid={`register-group-${lv}`}
                      disabled={lv === 1 && !grp[0]}
                      value={grp[lv] ?? ""}
                      onChange={(e) => {
                        const v = e.target.value;
                        const next = lv === 0 ? (v ? [v, ...grp.slice(1).filter((x) => x !== v)] : []) : [grp[0]!, ...(v && v !== grp[0] ? [v] : [])];
                        setSel(null);
                        setParams({ grp: formatGroup(next) });
                      }}
                    >
                      <option value="">{t("registers.group_none")}</option>
                      {groupOptions.filter((o) => lv === 0 || o.key !== grp[0]).map((o) => <option key={o.key} value={o.key}>{o.label}</option>)}
                    </select>
                  </label>
                ))}
                {hasDateGroup && (
                  <label className="flex items-center gap-2 text-sm">
                    <input type="checkbox" data-testid="register-group-month" checked={byMonth} onChange={(e) => { setSel(null); setParams({ gb: e.target.checked ? "month" : "" }); }} />
                    <span>{t("registers.group_month")}</span>
                  </label>
                )}
                {grouped && (
                  <label className="flex items-center gap-2 text-sm">
                    <input type="checkbox" data-testid="register-group-export-subtotals" checked={subExport} onChange={(e) => setSubExportKept(e.target.checked)} />
                    <span>{t("registers.group_export_subtotals")}</span>
                  </label>
                )}
                {grouped && (
                  <span className="flex items-center gap-2">
                    <button type="button" className="btn px-2 py-1 text-xs" data-testid="register-group-collapse"
                      onClick={() => setClosed(new Set((groupsQ.data?.groups ?? []).flatMap((g) => [pathKey([g.value]), ...(g.children ?? []).map((c) => pathKey([g.value, c.value]))])))}>
                      {t("registers.group_collapse")}
                    </button>
                    <button type="button" className="btn px-2 py-1 text-xs" data-testid="register-group-expand" onClick={() => setClosed(new Set())}>{t("registers.group_expand")}</button>
                  </span>
                )}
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
              grouping={grouped && subExport ? { group: grp, subtotals: true, ...(byMonth ? { bucket: "month" as const } : {}), ...(sortParam ? { sort: sortParam } : {}) } : undefined}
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
              onCopy={copyRange}
              onPaste={(e) => { void pasteRange(e); }}
              onKeyDown={(e) => {
                if (e.key === "Escape" && sel) { setSel(null); setRangeNote(null); }
                if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "d" && sel && !editing) { e.preventDefault(); void fillDown(); }
              }}
            >
              <HeaderRow
                api={tbl}
                label={label}
                colMenu={colMenuWithSort}
                colExtra={colExtra}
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
                role="list"
                style={{ minWidth: W }}
              >
                {rowEntries.map((en) => {
                  if (en.kind === "head") return groupHead(en);
                  const r = en.row, i = en.index;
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
                      }}
                      data-row-duplicate={tmp ? undefined : r.id}
                      data-testid={`reg-row-${r.id}`}
                      data-state={r.state}
                      data-locked={r.locked || undefined}
                      data-current={cur || undefined}
                      data-zebra={g["data-zebra"]}
                      data-picked={g["data-picked"]}
                      onClick={(e) => {
                        // c1: a shift-click extends the range selection; it does not open the record
                        if (e.shiftKey && rangeEdit) return;
                        if (!tmp) setRecord(r.id);
                      }}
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
                        const matched = c.id.startsWith("f:") ? cellFmt(c.id, r) : undefined;
                        const vis = c.id.startsWith("f:") ? cellVisual(c.id, r, matched) : {};
                        return (
                          <div
                            key={c.id}
                            data-col={c.id}
                            data-selected={rangeEdit && inRect(i, ci) ? "true" : undefined}
                            onMouseDown={(e) => {
                              if (!rangeEdit || e.button !== 0) return;
                              // c1: click anchors the selection, shift-click extends it; the text selection of a shift-click is suppressed
                              if (e.shiftKey && sel && (!grouped || sameGroup(items[sel.a.r]!, items[i]!, grp, monthKeys))) { e.preventDefault(); setSel({ a: sel.a, b: { r: i, c: ci } }); }
                              else setSel({ a: { r: i, c: ci }, b: { r: i, c: ci } });
                            }}
                            className={`min-w-0 px-2 ${p.className} ${vis.bar ? "relative" : ""} ${rangeEdit && inRect(i, ci) ? "ring-1 ring-inset ring-accent bg-accent/5" : ""}`}
                            data-fmt={matched?.tone}
                            data-scale={vis.scale?.id}
                            title={matched ? t("fmt.rule_hint", { rule: ruleText(matched, formatCols, t) }) : undefined}
                            style={{ ...p.style, ...(matched ? { ...TONE_STYLE[matched.tone], borderInlineStart: "3px solid currentColor" } : vis.scale ? { background: scaleBackground(vis.scale, vis.scaleShare!) } : {}) }}
                          >
                            {vis.bar && <span data-databar={vis.bar.id} aria-hidden className="absolute inset-y-1 rounded-sm" style={{ insetInlineStart: 0, width: `${Math.round(vis.barShare! * 100)}%`, background: databarColor(vis.bar) }} />}
                            <span className="relative">{c.id === "rowno" ? <span data-testid="reg-row-no"><RowNo n={i + 1} /></span> : cell(c.id, r)}</span>
                          </div>
                        );
                      })}
                    </div>
                  );
                })}
                {totalsOn && (
                  <div
                    role="row"
                    data-testid="reg-totals-row"
                    aria-label={t("registers.totals_row")}
                    className={`grid w-full items-center border-t-2 border-line text-start text-sm font-semibold ${rowPad(tbl.density)}`}
                    style={{ gridTemplateColumns: tracks(tbl.cols, true) }}
                  >
                    <div className="sticky start-0 z-10 bg-inherit" />
                    {tbl.cols.map((c) => {
                      const p = pin(c, true, tbl.cols);
                      const code = c.id.startsWith("f:") ? c.id.slice(2) : "";
                      const tot = code ? totalsQ.data?.cols[code] : undefined;
                      return (
                        <div key={c.id} data-col={c.id} className={`min-w-0 px-2 ${p.className}`} style={p.style}>
                          {c.id === "rowno" ? (
                            <span className="tabular-nums" data-testid="reg-totals-count" title={t("registers.totals_row")}>{fmtNum(total)}</span>
                          ) : tot ? (
                            <span
                              className="tabular-nums"
                              data-testid={`reg-totals-${code}`}
                              title={t("registers.totals_tip", {
                                count: tot.count,
                                sum: tot.sum === null ? "—" : fmtNum(tot.sum),
                                avg: tot.avg === null ? "—" : fmtNum(tot.avg),
                              })}
                            >
                              {tot.sum === null ? <Empty /> : fmtNum(tot.sum)}
                            </span>
                          ) : null}
                        </div>
                      );
                    })}
                  </div>
                )}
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
            </div>
            {rangeEdit && rect && (rect.r1 > rect.r0 || rect.c1 > rect.c0 || rangeNote !== null) && (
              <div className="flex items-center gap-3 border-t border-line px-3 py-1 text-xs text-mute" role="status" data-testid="reg-range-foot">
                <span data-testid="reg-range-count">{t("registers.range_cells", { count: (rect.r1 - rect.r0 + 1) * (rect.c1 - rect.c0 + 1) })}</span>
                <button
                  type="button"
                  className="btn px-2 py-0 text-xs"
                  data-testid="reg-range-copy"
                  title={t("registers.range_copy_tip")}
                  aria-label={t("registers.range_copy")}
                  onClick={() => void navigator.clipboard.writeText(toTsv(rectCells(items, tbl.cols.length, rect, cellText)))}
                >
                  {t("registers.range_copy")}
                </button>
                {rect.r1 > rect.r0 && (
                  <button
                    type="button"
                    className="btn px-2 py-0 text-xs"
                    data-testid="reg-range-fill"
                    title={t("registers.range_fill_tip")}
                    aria-label={t("registers.range_fill")}
                    onClick={() => void fillDown()}
                  >
                    {t("registers.range_fill")}
                  </button>
                )}
                {rangeNote && (
                  <span data-testid="reg-range-note">{t("registers.range_done", { done: rangeNote.done, skipped: rangeNote.skipped })}</span>
                )}
              </div>
            )}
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
  if (defs.isLoading) return <p className="text-mute">{t("common.loading")}</p>;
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
  if (defs.isLoading) return <p className="text-mute">{t("common.loading")}</p>;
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
