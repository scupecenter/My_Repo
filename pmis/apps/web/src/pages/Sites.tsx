import type { SiteListItem, SitesExportColumnCode } from '@/api/types';
import { errText } from '@/components/FormDialog';
import { SiteMasterGrid, type SiteMasterCellEdit, type SiteMasterCellTarget, type SiteMasterGridRow } from '@/components/SiteMasterGrid';
import { SiteMasterSourcePanel } from '@/components/SiteMasterSource';
import { useGridChangesSince, useGridVisitMark, useRefreshSiteMasterRows, useSaveSiteMasterCell, useSiteMasterRowsPaged, useSiteMasterSections, type SiteMasterCellSave, type SiteMasterMenuItem } from '@/api/siteMaster';
import { SitesBulkEdit } from '@/components/SitesBulkEdit';
import { CalendarDays, CalendarRange, Columns3, Grid3x3, FileDown, FilePlus2, FileUp, Map as MapIcon, Pencil, Redo2, RotateCcw, Table2, TableProperties, Undo2 } from 'lucide-react';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { useMe } from '@/api/hooks';
import { downloadTemplate, useTemplates } from '@/api/registers';
import { useAddComment, useComments, useRegions, useSiteCounts, useSites, useStageCodes, useStreams, useViews } from '@/api/sites';
import { batchPath } from '@/api/types';
import { TemplateUploadDialog } from '@/components/TemplateUploadDialog';
import { LocksDialog } from '@/components/WorkflowLocks';
import { isAdmin } from '@/lib/perm';
import { registerErrorMessage } from '@/lib/registerErrors';
import { ExportMenu } from '@/components/RecordTools';
import { TemplateExportMenu } from '@/components/TemplateExportMenu';
import { LayoutPanel, type ViewOption } from '@/components/LayoutPanel';
import { useRememberedView } from '@/lib/viewPreference';
import { SavedViews } from '@/components/SavedViews';
import { UnifiedFilter, type ExtraField } from '@/components/UnifiedFilter';
import { decodeFilter, encodeFilter, type FilterTree } from '@/api/views';
import { MoreMenu, PageHeader } from '@/components/PageHeader';
import { bareHeader, displayAttrs, GroupBands, PastedChip, ROWNO_COL, RowNo, SearchBox, ShownFooter, TableCount, TableToolbar, WRAP_EXTRA } from '@/components/TableStandard';
import { BulkBar, ColumnMenu, Empty, gxRow, HeaderRow, pin, SEL_W, SelectBox, StatusChip, tracks, totalWidth, Trunc, useAutoFit, useTablePrefs } from '@/components/TableKit';
import { Tip } from '@/components/Tip';
import type { FitSample } from '@/lib/tablePrefs';
import { useToast } from '@/components/Toast';
import type { ColDef } from '@/lib/tablePrefs';
import { EmptyState, NoResults } from '@/components/States';
import { MiniRail } from '@/components/Pipeline';
import { SiteMap } from '@/components/SiteMap';
import { SitesWideBatch } from '@/components/SitesWideBatch';
import { SitesBoard, SWIMLANES, type Swimlane } from '@/components/SitesBoard';
import { SitesCalendar } from '@/components/SitesCalendar';
import { SitesTimeline } from '@/components/SitesTimeline';
import { useVirtual } from '@/components/useVirtual';
import { SITE_MASTER_MASTER, SITE_MASTER_NAV } from '@/lib/siteMasterMenus';
import { fmtDate } from '@/lib/time';
import { DEFAULT_STREAMS, DEFAULT_VIEWS, DISMANTLE_CODE, isRealStream, statusOf, streamName, viewName } from '@/lib/streams';
import { useFixedListCodes } from '@/api/lists';
import { useCommentReaction, useCommentResolved } from '@/api/x';
import { CommentsPanel } from '@/components/Comments';
import { FieldHistory } from '@/components/logs/FieldHistory';
import { GridUndoStack, type GridUndoEntry } from '@/lib/gridUndo';

const ROWS = { comfortable: 52, normal: 45, compact: 38 } as const;
const DEFS_ALL: ColDef[] = [ROWNO_COL, { id: 'code', w: 100, min: 70, pinned: true }, { id: 'name', w: 220, min: 100, max: 340, pinned: true }, { id: 'region', w: 120, min: 80, max: 240 }, { id: 'scenario', w: 120, min: 80 }, { id: 'status', w: 130, min: 90 }, { id: 'pipeline', w: 170, min: 120 }, { id: 'late', w: 80, min: 60 }, { id: 'locks', w: 100, min: 70 }, { id: 'gaps', w: 100, min: 70 }];
const DEFS_STREAM: ColDef[] = [ROWNO_COL, { id: 'code', w: 100, min: 70, pinned: true }, { id: 'name', w: 220, min: 100, max: 340, pinned: true }, { id: 'region', w: 120, min: 80, max: 240 }, { id: 'stream_status', w: 130, min: 90 }, { id: 'stage', w: 150, min: 90 }, { id: 'progress', w: 90, min: 60 }, { id: 'late', w: 80, min: 60 }, { id: 'milestone', w: 120, min: 90 }];
const LABEL: Record<string, string> = { rowno: 'tstd.rowno', code: 'sites.code', name: 'sites.name', region: 'sites.region', scenario: 'sites.scenario', status: 'sites.status', pipeline: 'sites.pipeline', late: 'sites.late', stream_status: 'sites.stream_status', stage: 'sites.current_stage', progress: 'sites.progress', milestone: 'sites.milestone', locks: 'sites.locks', gaps: 'sites.gaps' };
const F_KEYS = ['q', 'region_id', 'scenario', 'overall_status', 'stage_code'] as const;
// P10: what a saved view of the Site Register keeps (the filters of the URL, the quick filter included).
const VIEW_EMPTY = { q: '', region_id: '', scenario: '', overall_status: '', stage_code: '', bucket: '' };
// 0.15.49: what a saved view of a Site Master menu (screen site-master-<menu>) keeps: the quick filters, the Site IDs, the layout (list or wide = ?layout=grid) and the tree.
const MENU_VIEW_EMPTY = { q: '', region_id: '', scenario: '', overall_status: '', site_codes: '', layout: '' };
// ExportColumnCode values (stable codes of the `sites` part).
const SITE_COLUMNS: SitesExportColumnCode[] = ['site_code', 'site_name', 'region', 'scenario', 'overall_status', 'current_stage'];
// Extra pixels of a status chip (its own padding and border) when columns are sized to content.
const CHIP_PX = 24;
// 0.15.849 (B-025): the statuses come from the fixed-code list SiteStatus (Settings > Registers > Lists); this row is the fallback until it loads.
const STATUSES_FALLBACK = ['not_started', 'in_progress', 'on_hold', 'completed', 'cancelled'];
const TONE: Record<string, string> = { completed: 'bg-doneBg text-doneInk', in_progress: 'bg-openBg text-openInk', on_hold: 'bg-waitBg text-waitInk', not_started: 'bg-lockBg text-lockInk', cancelled: 'bg-lateBg text-lateInk' };
const STREAM_TONE: Record<string, string> = { done: 'bg-doneBg text-doneInk', in_progress: 'bg-openBg text-openInk', not_started: 'bg-lockBg text-lockInk', na: 'bg-lockBg text-lockInk' };

export function Sites() {
  const STATUSES = useFixedListCodes('SiteStatus', STATUSES_FALLBACK);
  const { t, i18n } = useTranslation();
  const [sp, setSp] = useSearchParams();
  const stream = sp.get('stream') ?? '';
  const view = sp.get('view') ?? '';
  // Site Master menus (F15): ?section= picks a menu. The default is the normal list (owner request 2026-11-22); the Excel-like Grid has no button any more and
  // opens only when ?layout=grid is in the URL (hidden, kept for its source panel and tests).
  const section = sp.get('section') ?? '';
  const layout = sp.get('layout') === 'grid' ? 'grid' : 'list';
  // Wide table (owner request 2026-11-22): read-only, the Master columns of the menu left to right; it reads the same GET /site-master/{menu}/rows as the grid
  const asWide = sp.get('layout') === 'wide';
  const siteMasterQ = useSiteMasterSections();
  // Each sub-menu keeps its OWN columns (GET /site-master/sections) and values (GET /site-master/{menu}/rows) in the calm list style of this page (owner request
  // 2026-11-22): no band or group rows, no inline editing. Site Master itself shows the generic list with the pipeline, workflow locks, data gaps and the
  // stage/mine/late/locks/gaps filters (owner answer 2026-11-22 "bring them back"); a stream or a work view (?stream=, ?view=) keeps it too.
  const menuKey = section || ((layout === 'grid' || asWide) && !stream && !view ? SITE_MASTER_MASTER : '');
  const lay = sp.get('layout');
  const menuList = !!section && lay !== 'list' && lay !== 'grid' && lay !== 'map' && lay !== 'board' && !asWide && !siteMasterQ.isError;
  const menu = menuKey ? siteMasterQ.data?.items.find((m) => m.key === menuKey) : undefined;
  // The grid reads its rows from GET /site-master/{menu}/rows (one page, the same URL filters as the list), so the grid and the list share the source.
  // Multi Site ID search (paste a list, comma or newline separated) is kept in the URL as site_code, like the other filters.
  // F3 (0.15.31): the AND/OR filter tree lives in the URL as JSON (adv) and goes to the server as `filter`, which compiles it
  const adv = sp.get('adv') ?? '';
  const advTree = decodeFilter(adv);
  const gridQuery = {
    // W8 item 5: the search box goes to the server (one word: contains; a pasted list: each Site ID), so paging, the counts and Export follow it
    q: sp.get('q')?.trim() || undefined,
    site_code: sp.get('site_code') || sp.get('site_codes') || undefined,
    filter: adv || undefined,
    region_id: sp.get('region_id') || undefined,
    scenario: sp.get('scenario') || undefined,
    // the grid reads `status` (GET /site-master/{menu}/rows); the page keeps the shared URL key overall_status (audit A finding 11)
    status: sp.get('overall_status') || undefined,
    // 0.15.50: the list filters of GET /sites that the rows endpoint now takes with the same meaning: stage, mine/late, workflow locks, data gaps
    stage_code: sp.get('stage_code') || undefined,
    bucket: ['mine', 'late'].includes(sp.get('bucket') ?? '') ? sp.get('bucket')! : undefined,
    workflow_locks: ['locked', 'open'].includes(sp.get('workflow_locks') ?? '') ? sp.get('workflow_locks')! : undefined,
    data_gaps: sp.get('data_gaps') === 'with' ? 'with' : undefined,
    sort: 'site_code',
  };
  const gridRowsQ = useSiteMasterRowsPaged(menu && (layout === 'grid' || menuList || asWide) ? menuKey : undefined, gridQuery);
  const saveCell = useSaveSiteMasterCell(menu && (layout === 'grid' || asWide) ? menuKey : undefined, gridQuery);
  const gridPages = gridRowsQ.data?.pages ?? [];
  const gridTotal = gridPages[0]?.total;
  const gridFiltered = gridPages[0]?.filtered;
  const gridRows = gridPages.flatMap((p) => p.rows);
  // Stable identity per fetched page: SiteMasterGrid reports its selection from an effect keyed on `rows`, so a new array on every render loops forever.
  const gridWideRows = useMemo(() => gridRows.map((r) => ({ id: r.site_id, site_code: r.site_code, row_no: r.row_no, values: r.values, cells: r.cells })), [gridRowsQ.data]); // eslint-disable-line react-hooks/exhaustive-deps
  const [siteIdsDraft, setSiteIdsDraft] = useState(() => (sp.get('site_code') ?? '').split(',').join('\n'));
  const applySiteIds = () => {
    const codes = siteIdsDraft.split(/[\s,]+/).map((x) => x.trim()).filter(Boolean);
    setSp((prev) => { const n = new URLSearchParams(prev); if (codes.length) n.set('site_code', codes.join(',')); else n.delete('site_code'); return n; }, { replace: true });
  };
  const [showNa, setShowNa] = useState(false);
  // Filters, quick filter and the selected row live in the URL, so Back and shared links restore them (plan F9).
  const f = { q: sp.get('q') ?? '', region_id: sp.get('region_id') ?? '', scenario: sp.get('scenario') ?? '', overall_status: sp.get('overall_status') ?? '', stage_code: sp.get('stage_code') ?? '' };
  const bucket = sp.get('bucket') ?? '';
  // 0.14.5: the sites the map cannot draw (the link of the dashboard map), and the map layout of the register (SC-10)
  const coordinates = sp.get('coordinates') === 'missing' ? 'missing' : '';
  const asMap = sp.get('layout') === 'map';
  // F5 (0.15.32): the read-only board by milestone (layout=board), with its swimlane in the URL (lane=region|contractor)
  const asBoard = sp.get('layout') === 'board';
  const asTimeline = sp.get('layout') === 'timeline';
  // V2: the Site list on a month calendar (layout=calendar) over a Master date column chosen in the Layout panel (`calf`)
  const asCalendar = sp.get('layout') === 'calendar';
  const calDateCols = (siteMasterQ.data?.items.find((m) => m.key === 'master')?.columns ?? []).filter((c) => c.value_type === 'date');
  const calField = Number(sp.get('calf') ?? '');
  const calFieldOk = calDateCols.some((c) => c.ord === calField) ? calField : (calDateCols[0]?.ord ?? '');
  const lane = (SWIMLANES as readonly string[]).includes(sp.get('lane') ?? '') ? (sp.get('lane') as Swimlane) : 'none';
  // 0.15.4 (migration 0085): the workflow locks (locked / open) and the sites with data gaps
  const locks = ['locked', 'open'].includes(sp.get('workflow_locks') ?? '') ? (sp.get('workflow_locks') as string) : '';
  const gaps = sp.get('data_gaps') === 'with' ? 'with' : '';
  // 0.15.17 (F4): the Site IDs pasted into Ctrl+K ("Site ID in list"), kept in the URL so Back and shared links restore them
  const siteCodes = sp.get('site_codes') ?? '';
  // 0.15.33 (audit E section 2): a dashboard drill-down opens exactly the sites its card counts: the derived status (dashboard_status) or the
  // milestone reached, as of the dashboard's reference date, with its cluster; the server computes the set with the dashboard engine
  const dashStatus = sp.get('dashboard_status') ?? '';
  const reached = sp.get('milestone_reached') ?? '';
  const refDate = dashStatus || reached ? sp.get('ref_date') ?? '' : '';
  const cluster = sp.get('cluster_code') ?? '';
  const drill = { ...(dashStatus ? { dashboard_status: dashStatus } : {}), ...(reached ? { milestone_reached: reached } : {}), ...(refDate ? { ref_date: refDate } : {}), ...(cluster ? { cluster_code: cluster } : {}) };
  const extra = { ...(locks ? { workflow_locks: locks } : {}), ...(gaps ? { data_gaps: gaps } : {}), ...(siteCodes ? { site_codes: siteCodes } : {}), ...(adv ? { filter: adv } : {}), ...drill };
  const [locksDlg, setLocksDlg] = useState<null | boolean>(null);
  const [gridSel, setGridSel] = useState<SiteMasterGridRow[]>([]);
  // the cell whose source is shown under the grid (0.15.35, P1 Master): a click on a Master cell opens it
  const [srcCell, setSrcCell] = useState<{ siteId: string; siteCode: string; ord: number } | null>(null);
  const sel = sp.get('sel') ?? '';
  const activeFilters = Object.values(f).filter(Boolean).length + (bucket ? 1 : 0) + (coordinates ? 1 : 0) + (locks ? 1 : 0) + (gaps ? 1 : 0) + (advTree ? 1 : 0) + (dashStatus ? 1 : 0) + (reached ? 1 : 0) + (cluster ? 1 : 0);
  const setParams = (kv: Record<string, string>) => setSp((p) => { const n = new URLSearchParams(p); for (const [k, v] of Object.entries(kv)) { if (v) n.set(k, v); else n.delete(k); } return n; }, { replace: true });
  const set = (k: keyof typeof f) => (v: string) => setParams({ [k]: v, sel: '' });
  // One View menu replaces the row of layout buttons (list, wide table, grid, board, map); the choice is kept per user on the server.
  const viewOptions: ViewOption[] = [
    { id: 'list', label: t('view.list'), hint: t('view.list_hint'), icon: <Table2 size={14} />, testid: 'sites-layout-list' },
    { id: 'wide', label: t('sites.wide'), hint: t('view.wide_hint'), icon: <TableProperties size={14} />, testid: 'sites-layout-wide' },
    { id: 'grid', label: t('view.grid'), hint: t('view.grid_hint'), icon: <Grid3x3 size={14} />, testid: 'sites-layout-grid' },
    { id: 'board', label: t('board.board'), hint: t('view.board_hint'), icon: <Columns3 size={14} />, testid: 'sites-layout-board' },
    { id: 'timeline', label: t('timeline.title'), hint: t('timeline.view_hint'), icon: <CalendarRange size={14} />, testid: 'sites-layout-timeline' },
    { id: 'calendar', label: t('calview.title'), hint: t('view.calendar_hint'), icon: <CalendarDays size={14} />, testid: 'sites-layout-calendar' },
    { id: 'map', label: t('sites.map'), hint: t('view.map_hint'), icon: <MapIcon size={14} />, testid: 'sites-layout' },
  ];
  const applyView = (id: string) => setParams({ layout: id === 'list' ? '' : id, sel: '' });
  const remember = useRememberedView('sites', sp.has('layout') || !!section, (l) => viewOptions.some((o) => o.id === l), applyView);
  const pickView = (id: string) => { applyView(id); remember(id); };
  const clearAll = () => setParams({ ...Object.fromEntries(F_KEYS.map((k) => [k, ''])), bucket: '', coordinates: '', workflow_locks: '', data_gaps: '', site_codes: '', site_code: '', adv: '', dashboard_status: '', milestone_reached: '', ref_date: '', cluster_code: '', sel: '' });
  const toast = useToast();
  const nav = useNavigate();
  // Site creation (contract 0.14.0, Q460): the New sites template is listed only for those who may create sites
  const me = useMe(true).data;
  const newTpl = useTemplates().data?.find((x) => x.template_id === 'TPL-NEW-SITES');
  const allTpls = useTemplates().data;
  const menuTpl = allTpls?.find((x) => (stream ? x.template_kind === 'stream' && x.stream === stream : x.template_kind === 'master'));
  const canCreate = isAdmin(me) || !!me?.effective.grants.some((g) => g.module_key === 'sites' && (g.action as string) === 'create');
  // 0.15.4: who may switch the workflow locks (a System Admin or the delegated right to unlock); the server checks the region of every site
  const canUnlock = isAdmin(me) || !!me?.effective.grants.some((g) => g.module_key === 'overrides.unlock' && (g.action as string) === 'administer');
  const [upSites, setUpSites] = useState(false);
  const [upMenu, setUpMenu] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [bulkEdit, setBulkEdit] = useState(false);
  const refreshRows = useRefreshSiteMasterRows(menuKey || undefined);
  // F18.5/6/7 (9529): undo/redo of the session's grid edits, the comments and history of the clicked cell, and the
  // highlight of the cells changed since the caller's last visit of this grid view.
  const [cellSel, setCellSel] = useState<{ row: SiteMasterGridRow; ord: number; target: SiteMasterCellTarget } | null>(null);
  const gridViewKey = menuKey ? `site-master:${menuKey}` : undefined;
  const gridSinceQ = useGridChangesSince(gridViewKey, layout === 'grid');
  const visitMark = useGridVisitMark();
  const changedTargets = useMemo(() => {
    const s = new Set<string>();
    for (const c of gridSinceQ.data ?? []) if (c.task_id) s.add(`${c.task_id}:${c.field}`);
    return s;
  }, [gridSinceQ.data]);
  const markedViewRef = useRef('');
  useEffect(() => {
    // the visit is stamped only after the changes since the previous visit were read, so the highlight is never skipped
    if (layout === 'grid' && gridViewKey && gridSinceQ.isSuccess && markedViewRef.current !== gridViewKey) {
      markedViewRef.current = gridViewKey;
      visitMark.mutate(gridViewKey);
    }
  }, [layout, gridViewKey, gridSinceQ.isSuccess]); // eslint-disable-line react-hooks/exhaustive-deps
  const undoRef = useRef(new GridUndoStack<SiteMasterCellSave>());
  const batchEntriesRef = useRef(new Map<string, GridUndoEntry<SiteMasterCellSave>>());
  const [undoFlags, setUndoFlags] = useState({ undo: false, redo: false });
  const syncUndo = () => setUndoFlags({ undo: undoRef.current.canUndo, redo: undoRef.current.canRedo });
  // one entry per edit; the cells of one paste or fill-down (they share `batch`) append to the one entry of the batch
  const recordGridEdit = (e: SiteMasterCellEdit) => {
    if (!e.target.task_id) return;
    const old = e.row.values?.[String(e.ord)] ?? '';
    const mk = (value: string): SiteMasterCellSave => ({ task_id: e.target.task_id!, version: e.target.version, field: e.target.field, values: e.target.values, value });
    if (e.batch) {
      const cur = batchEntriesRef.current.get(e.batch);
      if (cur) { cur.undo.unshift(mk(old)); cur.redo.push(mk(e.value)); }
      else { const entry = { undo: [mk(old)], redo: [mk(e.value)] }; batchEntriesRef.current.set(e.batch, entry); undoRef.current.record(entry); }
    } else undoRef.current.record({ undo: [mk(old)], redo: [mk(e.value)] });
    syncUndo();
  };
  const applySaves = async (saves: SiteMasterCellSave[]) => { for (const s of saves) await saveCell.mutateAsync(s); };
  const onGridUndo = () => {
    const saves = undoRef.current.nextUndo();
    syncUndo();
    if (!saves) return;
    void applySaves(saves).then(() => refreshRows(), () => { undoRef.current.restoreUndo(saves); syncUndo(); void refreshRows(); toast(t('grid.undo_failed'), 'err'); });
  };
  const onGridRedo = () => {
    const saves = undoRef.current.nextRedo();
    syncUndo();
    if (!saves) return;
    void applySaves(saves).then(() => refreshRows(), () => { undoRef.current.restoreRedo(saves); syncUndo(); void refreshRows(); toast(t('grid.redo_failed'), 'err'); });
  };
  const gridKeysRef = useRef({ onGridUndo, onGridRedo });
  useEffect(() => { gridKeysRef.current = { onGridUndo, onGridRedo }; });
  useEffect(() => {
    if (layout !== 'grid') return;
    const h = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)) return;
      const k = e.key.toLowerCase();
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && k === 'z') { e.preventDefault(); gridKeysRef.current.onGridUndo(); }
      else if ((e.ctrlKey || e.metaKey) && (k === 'y' || (e.shiftKey && k === 'z'))) { e.preventDefault(); gridKeysRef.current.onGridRedo(); }
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [layout]);
  const regions = useRegions();
  const viewsQ = useViews();
  const streamsQ = useStreams();
  // Name of the Site Register sub-menu that is open (sidebar request 2026-11-05): the view wins, else the stream; empty = all sites.
  const viewRef = view ? (viewsQ.data ?? DEFAULT_VIEWS).find((x) => x.code === view) : undefined;
  const streamRef = stream ? (streamsQ.data?.length ? streamsQ.data : DEFAULT_STREAMS).find((x) => x.code === stream) : undefined;
  const navSection = section && section !== SITE_MASTER_MASTER ? SITE_MASTER_NAV.find((m) => m.key === section) : undefined;
  const sectionName = navSection ? (i18n.language === 'ar' ? navSection.ar : navSection.en) : '';
  const subMenu = view ? (viewRef ? viewName(i18n.language, viewRef) : view) : streamRef ? streamName(t, i18n.language, streamRef) : sectionName;
  const real = !!stream && isRealStream(stream, streamsQ.data); // Dismantle has no API stream yet: nothing is fetched for it
  const dismantle = stream === DISMANTLE_CODE && !real;

  // "Export current view" sends exactly the query of the list: its filters, the F3 filter tree, the pasted Site IDs, the bucket and the stream (contract 0.15.34)
  const viewFilters = Object.fromEntries(Object.entries({ ...f, ...extra, ...(bucket ? { bucket } : {}), ...(coordinates ? { coordinates } : {}), ...(real ? { stream } : {}), ...(view ? { view } : {}) }).filter(([, x]) => x));
  const q = useSites({ ...f, ...extra, ...(bucket ? { bucket } : {}), ...(coordinates ? { coordinates } : {}), ...(real ? { stream } : {}), ...(view ? { view } : {}) }, !dismantle && !asMap && !asBoard && !menuList && !asWide);
  // Sites where the stream does not apply are not in the stream list. They come from the unfiltered list (their `streams[]` says "na").
  const allQ = useSites({ ...f, ...extra, stage_code: '', ...(bucket ? { bucket } : {}), ...(coordinates ? { coordinates } : {}), ...(view ? { view } : {}) }, real && !asMap && !asBoard && !menuList && !asWide);
  const { hasNextPage: moreAll, isFetchingNextPage: fetchingAll, fetchNextPage: nextAll } = allQ;
  useEffect(() => { if (real && moreAll && !fetchingAll) void nextAll(); }, [real, moreAll, fetchingAll, nextAll]);
  const inStream = q.data?.pages.flatMap((p) => p.items) ?? [];
  const naItems = real ? (allQ.data?.pages.flatMap((p) => p.items) ?? []).filter((s) => statusOf(s.streams, stream)?.state === 'na') : [];
  const items = dismantle ? [] : showNa && real ? [...inStream, ...naItems] : inStream;
  const total = (q.data?.pages[0]?.page.total ?? inStream.length) + (showNa && real ? naItems.length : 0);
  // W8 item 6: the counts of the toolbar come from the server: the list's own answer, the rows of a menu, or (map, board) a one-row call with the same filters
  const countsQ = useSiteCounts({ ...f, ...extra, ...(bucket ? { bucket } : {}), ...(coordinates ? { coordinates } : {}), ...(real ? { stream } : {}), ...(view ? { view } : {}) }, !dismantle && (asMap || asBoard));
  const stageCodesQ = useStageCodes(); // the menu lists do not load the site list, so the stage filter reads the stages of the workflow from one site
  const stageOptions = (inStream[0] ?? q.data?.pages[0]?.items[0])?.rail.map((r) => r.code) ?? stageCodesQ.data ?? [];

  // The list of a menu: its rows (the quick filter works on the loaded rows) and its columns. Site ID and Site Name stay frozen; the # column is not drawn.
  const mRows = useMemo(() => gridRows, [gridRowsQ.data]); // eslint-disable-line react-hooks/exhaustive-deps
  const mCols = useMemo(() => (menu?.columns ?? []).filter((c) => c.ord !== 1), [menu]);
  const defsMenu: ColDef[] = [ROWNO_COL, ...mCols.map((c) => (c.ord === 2 ? { id: 'c2', w: 110, min: 70, pinned: true } : c.ord === 4 ? { id: 'c4', w: 220, min: 100, max: 340, pinned: true } : { id: `c${c.ord}`, w: 150, min: 70, max: 400 }))];
  const mCol = (id: string) => mCols.find((c) => `c${c.ord}` === id);
  // per user and per screen (W8 item 4: the Display options too); the wide table of a menu keeps its own
  const tbl = useTablePrefs(menuList ? `sites-menu-${menuKey}` : asWide ? `sites-wide-${menuKey}` : real ? 'sites-stream' : 'sites', menuList ? defsMenu : real ? DEFS_STREAM : DEFS_ALL);
  const fromRows = menuList || asWide; // the rows come from GET /site-master/{menu}/rows
  const nRows = fromRows ? mRows.length : items.length;
  const ROW = ROWS[tbl.density] + (tbl.display.wrap ? WRAP_EXTRA : 0);
  const viewport = Math.max(320, (typeof window === 'undefined' ? 800 : window.innerHeight) - 380);
  const v = useVirtual(nRows, ROW, viewport);
  const { hasNextPage, isFetchingNextPage, fetchNextPage } = q;
  useEffect(() => { if (hasNextPage && !isFetchingNextPage && v.end >= inStream.length - 20) void fetchNextPage(); }, [v.end, inStream.length, hasNextPage, isFetchingNextPage, fetchNextPage]);
  const { hasNextPage: moreRows, isFetchingNextPage: fetchingRows, fetchNextPage: nextRows } = gridRowsQ;
  useEffect(() => { if (menuList && moreRows && !fetchingRows && v.end >= mRows.length - 20) void nextRows(); }, [menuList, moreRows, fetchingRows, v.end, mRows.length, nextRows]);
  const scroller = useRef<HTMLDivElement>(null);
  const restored = useRef(false);
  const scrollKey = `sham.scroll.sites.${stream || 'ALL'}`;
  useLayoutEffect(() => { // back from a site: the list comes back where it was
    const el = scroller.current;
    if (!el || restored.current || !nRows) return;
    restored.current = true;
    const y = Number(sessionStorage.getItem(scrollKey) ?? 0);
    if (y) el.scrollTop = y;
  }, [nRows, scrollKey]);
  const rname = (id: number) => { const r = regions.data?.find((x) => x.id === id); return (i18n.language === 'ar' && r?.name_ar) || r?.name_en || String(id); };
  const stageName = (code?: string | null) => (code ? t(`stage.${code}`, { defaultValue: code }) : '—');
  // W8 item 2: a Master column shows its name only; its section and group are the two header rows above it
  const label = (id: string) => (mCol(id) ? bareHeader(mCol(id)!) : LABEL[id] ? t(LABEL[id]) : id);
  const hint = (id: string) => { const c = mCol(id); return c ? [c.group_top, c.group_mid].filter(Boolean).join(' / ') || undefined : undefined; };
  const cols = tbl.cols, W = totalWidth(cols, true);
  const linkTo = (s: SiteListItem) => `/sites/${s.id}${new URLSearchParams([...(real ? [['stream', stream]] : []), ...(view ? [['view', view]] : [])]).toString().replace(/^(?=.)/, '?')}`;
  const flip = (code: string) => setPicked((p) => { const n = new Set(p); if (n.has(code)) n.delete(code); else n.add(code); return n; });
  const allCodes = fromRows ? mRows.map((r) => r.site_code) : items.map((s) => s.site_code), allPicked = allCodes.length > 0 && allCodes.every((c) => picked.has(c));
  // The unified filter (owner request 2026-11-22): the filters that are not columns of the list map to their old URL parameters, so behaviour does not change.
  // Chip-only extras keep the older links working (dashboard drill-down, the quick search, saved views of the old selects).
  const onlyChip = (key: string, label: string, value: string, set: (v: string) => void): ExtraField => ({ key, label, kind: 'text', value, set, chip: label, hidden: true });
  const extras: ExtraField[] = [
    onlyChip('q', t('table.filter_q', { v: f.q }), f.q, set('q')),
    onlyChip('region_id', t('table.filter_region', { v: rname(Number(f.region_id)) }), f.region_id, set('region_id')),
    onlyChip('scenario', t('table.filter_scenario', { v: f.scenario ? t(`scenario.${f.scenario}`) : '' }), f.scenario, set('scenario')),
    onlyChip('overall_status', t('table.filter_status', { v: f.overall_status ? t(`status.${f.overall_status}`) : '' }), f.overall_status, set('overall_status')),
    onlyChip('coordinates', t('table.filter_coords'), coordinates, (v) => setParams({ coordinates: v })),
    onlyChip('dashboard_status', t('table.filter_dash_status', { v: dashStatus ? t(`status.${dashStatus}`) : '' }), dashStatus, (v) => setParams({ dashboard_status: v, ref_date: v ? refDate : reached ? refDate : '' })),
    onlyChip('milestone_reached', t('table.filter_reached', { v: stageName(reached) }), reached, (v) => setParams({ milestone_reached: v, ref_date: v ? refDate : dashStatus ? refDate : '' })),
    onlyChip('ref_date', t('table.filter_ref_date', { v: refDate }), refDate, (v) => setParams({ ref_date: v })),
    onlyChip('cluster_code', t('table.filter_cluster', { v: cluster }), cluster, (v) => setParams({ cluster_code: v })),
    ...[
      { key: 'mine', label: t('table.mine'), group: 'work', kind: 'bool', value: bucket === 'mine' ? '1' : '', set: (v: string) => setParams({ bucket: v ? 'mine' : bucket === 'mine' ? '' : bucket, sel: '' }) } as ExtraField,
      { key: 'late', label: t('table.late'), group: 'work', kind: 'bool', value: bucket === 'late' ? '1' : '', set: (v: string) => setParams({ bucket: v ? 'late' : bucket === 'late' ? '' : bucket, sel: '' }) } as ExtraField,
      { key: 'stage_code', label: t('sites.current_stage'), group: 'work', kind: 'enum', options: stageOptions.map((x) => ({ value: x, label: stageName(x) })), value: f.stage_code, set: (v: string) => setParams({ stage_code: v, sel: '' }) } as ExtraField,
      { key: 'workflow_locks', label: t('locks.filter'), group: 'work', kind: 'enum', options: [{ value: 'locked', label: t('locks.filter_locked') }, { value: 'open', label: t('locks.filter_open') }], value: locks, set: (v: string) => setParams({ workflow_locks: v, sel: '' }) } as ExtraField,
      { key: 'data_gaps', label: t('locks.quick_gaps'), group: 'work', kind: 'bool', value: gaps, set: (v: string) => setParams({ data_gaps: v ? 'with' : '', sel: '' }) } as ExtraField,
    ],
    { key: 'site_codes', label: t('filters.site_ids'), group: 'work', kind: 'list', value: siteCodes || sp.get('site_code') || '', set: (v: string) => setParams({ site_codes: v, site_code: '', sel: '' }) },
  ];
  const filterScreen = menuList || asWide ? `site-master-${menuKey}` : real ? 'sites-stream' : 'sites';
  // 0.15.49: a menu (list, grid or wide layout) has its own saved views; the generic list of Site Master keeps the views of `sites` and `sites-stream`
  const siteMenu = menuList || asWide || (!!menu && layout === 'grid');
  const savedScreen = siteMenu ? `site-master-${menuKey}` : real ? 'sites-stream' : 'sites';

  // W8 item 6: total = every site the caller may see on this screen, filtered = the rows matching the filters and the search (server counts)
  const listPage = q.data?.pages[0];
  const counts = asMap || asBoard
    ? { total: countsQ.data?.total, filtered: countsQ.data?.filtered }
    : fromRows ? { total: gridTotal, filtered: gridFiltered }
    // a stream's N/A sites, when shown, are part of the screen: they join both numbers
    : { total: (listPage?.counts?.total ?? listPage?.page.total ?? 0) + (showNa && real ? naItems.length : 0), filtered: total };
  const pasted = asMap || asBoard ? countsQ.data?.search : fromRows ? gridPages[0]?.search : listPage?.search;

  // The text each cell shows, for sizing the columns to their content (null = not measurable: the pipeline rail keeps its default width).
  const fitText = (id: string, s: SiteListItem): FitSample | null => {
    const st = statusOf(s.streams, stream);
    switch (id) {
      case 'rowno': return null;
      case 'code': return s.site_code;
      case 'name': return s.name_ar ? `${s.name}  ${s.name_ar}` : s.name;
      case 'region': return rname(s.region_id);
      case 'scenario': return s.delivery_scenario ? t(`scenario.${s.delivery_scenario}`) : null;
      case 'status': return [t(`status.${s.overall_status}`), CHIP_PX];
      case 'stream_status': return [t(`streamState.${st?.state ?? 'na'}`), CHIP_PX];
      case 'stage': return stageName(st?.current_stage);
      case 'progress': return st ? `${st.done_tasks}/${st.total_tasks}` : null;
      case 'milestone': return st?.milestone_date ?? null;
      case 'locks': return [t(s.workflow_locks === false ? 'locks.col_open' : 'locks.col_locked'), CHIP_PX];
      case 'gaps': return s.data_gaps ? [String(s.data_gaps), CHIP_PX] : null;
      case 'late': { const n = real ? st?.late_count : s.late_task_count; return n ? [String(n), CHIP_PX] : null; }
      default: return null;
    }
  };
  useAutoFit(tbl, label, menuList ? [] : items, fitText, i18n.language);
  /** The read-only text of a Master cell: dates in the app's format, a list as comma separated text, the overall status by its name. */
  const mText = (ord: number, r: { site_code: string; values: Record<string, string | null> }): string => {
    if (ord === 2) return r.site_code;
    const raw = r.values[String(ord)] ?? '';
    if (!raw) return '';
    if (ord === 182 && STATUSES.includes(raw)) return t(`status.${raw}`);
    if (raw.startsWith('[') && raw.endsWith(']')) { try { const a: unknown = JSON.parse(raw); if (Array.isArray(a)) return a.map((x) => fmtDate(String(x), i18n.language)).join(', '); } catch { /* plain text */ } }
    return fmtDate(raw, i18n.language);
  };
  useAutoFit(tbl, label, menuList ? mRows : [], (id, r) => { const c = mCol(id); return c ? mText(c.ord, r) : null; }, i18n.language);

  const cell = (id: string, s: SiteListItem) => {
    const st = statusOf(s.streams, stream);
    switch (id) {
      case 'code': return <b className="mono">{s.site_code}</b>;
      case 'name': return <span className="flex min-w-0 items-baseline gap-2"><Trunc text={s.name} />{s.name_ar && <Tip text={s.name_ar}><span dir="rtl" lang="ar" className="truncate text-xs text-mute" data-testid={`site-name-ar-${s.site_code}`}>{s.name_ar}</span></Tip>}</span>;
      case 'region': return <Trunc text={rname(s.region_id)} />;
      case 'stream_status': return <StatusChip tone={STREAM_TONE[st?.state ?? 'na']} testid={`stream-state-${s.site_code}`} text={t(`streamState.${st?.state ?? 'na'}`)}>{t(`streamState.${st?.state ?? 'na'}`)}</StatusChip>;
      case 'stage': return <span data-testid={`stream-stage-${s.site_code}`}><Trunc text={stageName(st?.current_stage)} /></span>;
      case 'progress': return <span className="mono" data-testid={`stream-progress-${s.site_code}`}>{st ? `${st.done_tasks}/${st.total_tasks}` : <Empty />}</span>;
      case 'milestone': return <span className="mono" data-testid={`stream-ms-${s.site_code}`}>{st?.milestone_date ?? <Empty />}</span>;
      case 'scenario': return s.delivery_scenario ? <Trunc text={t(`scenario.${s.delivery_scenario}`)} /> : <Empty />;
      case 'status': return <StatusChip tone={TONE[s.overall_status]} text={t(`status.${s.overall_status}`)}>{t(`status.${s.overall_status}`)}</StatusChip>;
      case 'pipeline': return <MiniRail rail={s.rail} />;
      case 'locks': return <Tip text={t(s.workflow_locks === false ? 'locks.legend_open' : 'locks.legend_locked')}><span className="inline-flex" data-testid={`site-locks-legend-${s.site_code}`}><StatusChip tone={s.workflow_locks === false ? 'bg-waitBg text-waitInk' : 'bg-lockBg text-lockInk'} testid={`site-locks-${s.site_code}`} text={t(s.workflow_locks === false ? 'locks.col_open' : 'locks.col_locked')}>{t(s.workflow_locks === false ? 'locks.col_open' : 'locks.col_locked')}</StatusChip></span></Tip>;
      case 'gaps': return s.data_gaps ? <StatusChip tone="bg-lateBg text-lateInk" testid={`site-gaps-${s.site_code}`}>{s.data_gaps}</StatusChip> : <Empty />;
      default: { // late
        const n = real ? st?.late_count : s.late_task_count;
        return n ? <StatusChip tone="bg-lateBg text-lateInk" testid={real ? `stream-late-${s.site_code}` : undefined}>{n}</StatusChip> : <Empty />;
      }
    }
  };

  return (
    <div data-testid="page-sites">
      <PageHeader title={subMenu ? `${t('sites.title')}: ${subMenu}` : t('sites.title')} subtitle={t('sites.subtitle')} context={<>{(canCreate || newTpl) && (
        <span className="ms-auto flex flex-wrap gap-1" data-testid="sites-create-actions">
          {canCreate && <Link className="btn btn-primary px-2 py-1 text-xs" to="/sites/new" data-testid="sites-new"><FilePlus2 size={14} />{t('sites.new_site')}</Link>}
          {newTpl && <><button type="button" className="btn px-2 py-1 text-xs" data-testid="sites-template-download"
            onClick={() => downloadTemplate(newTpl.template_id).then((n) => toast(t('grid.downloaded', { name: n })), (e) => toast(registerErrorMessage(t, e), 'err'))}><FileDown size={14} />{t('sites.download_template')}</button>
          <button type="button" className="btn px-2 py-1 text-xs" data-testid="sites-template-upload" onClick={() => setUpSites(true)}><FileUp size={14} />{t('sites.upload_template')}</button></>}
        </span>)}</>} />
      {/* W8: the shared table toolbar, in the same order on every site-data screen */}
      <TableToolbar testid="sites-toolbar"
        views={/* a menu keeps its own saved views (contract 0.15.49): the tree, the quick filters, the layout and the column order of the list */
        <SavedViews screen={savedScreen} sharedScreen={savedScreen.startsWith('site-master-')}
          value={siteMenu
            ? { q: f.q, region_id: f.region_id, scenario: f.scenario, overall_status: f.overall_status, site_codes: siteCodes || sp.get('site_code') || '', layout: asWide ? 'wide' : 'list', ...(advTree ? { advanced: advTree } : {}) }
            : { ...f, bucket, ...(advTree ? { advanced: advTree } : {}) }}
          empty={siteMenu ? MENU_VIEW_EMPTY : VIEW_EMPTY} table={siteMenu && layout === 'grid' ? undefined : tbl}
          onApply={(v) => {
            const r = v as Record<string, unknown>;
            const pick = (keys: string[]) => Object.fromEntries(keys.map((k) => [k, String(r[k] ?? '')]));
            setParams(siteMenu
              ? { ...pick(['q', 'region_id', 'scenario', 'overall_status', 'site_codes']), site_code: '', layout: r.layout === 'wide' ? 'wide' : '', adv: encodeFilter(r.advanced as FilterTree | undefined), sel: '' }
              : { ...pick(Object.keys(VIEW_EMPTY)), adv: encodeFilter(r.advanced as FilterTree | undefined), sel: '' });
          }} />}
        search={<SearchBox testid="sites-search" value={f.q} onChange={set('q')} />}
        filter={<UnifiedFilter screen={filterScreen} value={advTree} onChange={(tree) => setParams({ adv: encodeFilter(tree), sel: '' })} extras={extras} onClearAll={clearAll} />}
        extra={<>
          <PastedChip search={pasted} />
          {real && (
            <label className="flex items-center gap-2 text-sm" title={t('sites.na_hint')}>
              <input type="checkbox" data-testid="sites-show-na" checked={showNa} onChange={(e) => setShowNa(e.target.checked)} />
              <span data-testid="sites-show-na-label">{t('sites.show_na', { count: naItems.length })}</span>
            </label>
          )}
        </>}
        count={<span className="flex items-center gap-2">
          {activeFilters > 0 && <span className="chip bg-accentSoft text-accentText" data-testid="toolbar-active-filters">{t('states.filters')} {activeFilters}</span>}
          <TableCount testid="sites-count" noun="sites" total={counts.total} filtered={counts.filtered} active={activeFilters > 0} selected={picked.size} onClear={clearAll} />
        </span>}
        layout={/* V1: one Layout panel — the view switcher, the current view's options (the board's swimlanes) and the Display options of the table views */
          <LayoutPanel testid="sites-view" ranged={!!menu && layout === 'grid'}
          views={{ value: asMap ? 'map' : asTimeline ? 'timeline' : asCalendar ? 'calendar' : asBoard ? 'board' : asWide ? 'wide' : layout === 'grid' ? 'grid' : 'list', options: viewOptions, onChange: pickView }}
          options={asCalendar ? (
            <label className="flex items-center gap-2 text-sm"><span className="text-mute">{t('calview.field')}</span>
              <select className="input w-auto py-1" data-testid="sites-calendar-field" value={calFieldOk} onChange={(e) => setParams({ calf: e.target.value })}>
                {calDateCols.map((c) => <option key={c.ord} value={c.ord}>{(i18n.language === 'ar' && c.name_ar) || c.header}</option>)}
              </select>
            </label>
          ) : asBoard ? (
            <label className="flex items-center gap-2 text-sm"><span className="text-mute">{t('board.swimlane')}</span>
              <select className="input w-auto py-1" data-testid="sites-board-swimlane" value={lane} onChange={(e) => setParams({ lane: e.target.value === 'none' ? '' : e.target.value })}>
                {SWIMLANES.map((s) => <option key={s} value={s}>{t(`board.lane_${s}`)}</option>)}
              </select>
            </label>
          ) : undefined}
          cards={asBoard ? { value: tbl.display.card, onChange: (v) => tbl.setDisplay({ card: v }) } : undefined}
          table={asBoard || asMap || asTimeline || asCalendar ? undefined : tbl} />}
        columns={<ColumnMenu density={false} api={tbl} label={label} />}
        exporter={menuTpl ? <TemplateExportMenu testid="sites-tools" exportTestid="sites-export-view" source="sites" filters={viewFilters} columns={SITE_COLUMNS} hasTemplate
          onBlank={() => void downloadTemplate(menuTpl.template_id).then((n) => toast(t('grid.downloaded', { name: n })), (e) => toast(registerErrorMessage(t, e), 'err'))}
          onFilled={() => { if (!nRows) { toast(t('sites.menu_template_none'), 'err'); return; } void downloadTemplate(menuTpl.template_id, { prefill: true, filters: viewFilters }).then((n) => toast(t('grid.downloaded', { name: n })), (e) => toast(registerErrorMessage(t, e), 'err')); }}
          onUpload={() => setUpMenu(true)} onBatches={() => nav('/templates')} /> : <ExportMenu testid="sites-export-menu" view={{ testid: 'sites-export-view', source: 'sites', filters: viewFilters, columns: SITE_COLUMNS }} />}
        more={<MoreMenu settings="sites" items={[
          { id: 'reset', label: t('table.reset'), icon: <RotateCcw size={16} />, testid: 'sites-reset-cols', onSelect: tbl.reset },
        ]} />} />
      {dismantle ? (
        <Navigate to="/registers/dismantle" replace />
      ) : asBoard ? (
        // F5: the same filters as the list (the F3 tree included); stage, bucket and stream are list views and do not apply to the board
        <SitesBoard swimlane={lane} size={tbl.display.card}
          query={{ q: f.q || undefined, region_id: f.region_id || undefined, scenario: f.scenario || undefined, overall_status: f.overall_status || undefined, ...extra }} />
      ) : asTimeline ? (
        // Item 7: read only, the same filters as the list
        <SitesTimeline query={{ q: f.q || undefined, region_id: f.region_id || undefined, scenario: f.scenario || undefined, status: f.overall_status || undefined, site_code: siteCodes || undefined }} />
      ) : asCalendar ? (
        // V2: read only, the same filters as the list and the timeline
        <SitesCalendar query={{ q: f.q || undefined, region_id: f.region_id || undefined, scenario: f.scenario || undefined, status: f.overall_status || undefined, site_code: siteCodes || undefined }} />
      ) : asMap ? (
        // SC-10: the same map as the dashboard; a stream sub-menu shows the sites whose current stream it is
        <SiteMap testid="sites-map" height={560} outer={{ region_id: f.region_id, scenario: f.scenario, ...(real ? { stream } : {}), ...(adv ? { filter: adv } : {}) }} />
      ) : menu && layout === 'grid' ? (
        <div className="space-y-2">
          <div className="flex flex-wrap items-start gap-2">
            <textarea rows={2} className="input min-w-[240px] font-mono text-xs" value={siteIdsDraft} onChange={(e) => setSiteIdsDraft(e.target.value)} placeholder={t('siteMaster.site_ids_placeholder')} aria-label={t('siteMaster.site_ids')} data-testid="site-master-site-ids" />
            <button type="button" className="btn" data-testid="site-master-site-ids-apply" onClick={applySiteIds}>{t('siteMaster.site_ids_apply')}</button>
          </div>
          {saveCell.isError && <p role="alert" className="text-sm text-red-600" data-testid="site-master-cell-error">{errText(saveCell.error, t)}</p>}
          <div className="flex flex-wrap items-center gap-2" data-testid="site-master-toolbar">
            <button type="button" className="btn px-2 py-1 text-xs" data-testid="site-master-undo" disabled={!undoFlags.undo || saveCell.isPending} onClick={onGridUndo} title={t('grid.undo_tip')}><Undo2 size={14} aria-hidden /> {t('grid.undo')}</button>
            <button type="button" className="btn px-2 py-1 text-xs" data-testid="site-master-redo" disabled={!undoFlags.redo || saveCell.isPending} onClick={onGridRedo} title={t('grid.redo_tip')}><Redo2 size={14} aria-hidden /> {t('grid.redo')}</button>
            <Link className="btn px-2 py-1 text-xs" to="/templates" data-testid="site-master-template-link">{t('siteMaster.template_upload')}</Link>
            {canUnlock && gridSel.length > 0 && <>
              <button type="button" className="btn" data-testid="site-master-locks-open" onClick={() => setLocksDlg(false)}>{t('locks.bulk_open')}</button>
              <button type="button" className="btn" data-testid="site-master-locks-lock" onClick={() => setLocksDlg(true)}>{t('locks.bulk_lock')}</button>
            </>}
          </div>
          <SiteMasterGrid menu={menu} testid="site-master-grid" rangeEdit={tbl.display.rangeedit} onSelectRows={setGridSel} total={gridTotal} filtered={gridFiltered} rows={gridWideRows} onOpenCell={(r, ord) => setSrcCell({ siteId: r.id, siteCode: r.site_code, ord })} onSelectCell={(row, ord, target) => setCellSel({ row, ord, target })} changedTargets={changedTargets}
            onEditCell={(e) => { recordGridEdit(e); saveCell.mutate({ task_id: e.target.task_id, version: e.target.version, field: e.target.field, values: e.target.values, value: e.value }); }} />
          {srcCell ? <SiteMasterSourcePanel siteId={srcCell.siteId} siteCode={srcCell.siteCode} ord={srcCell.ord} onClose={() => setSrcCell(null)} /> : <p className="mt-1 text-xs text-mute" data-testid="site-master-source-hint">{t('siteMaster.src.hint')}</p>}
          {cellSel?.target.task_id ? <SiteMasterCellExtras row={cellSel.row} ord={cellSel.ord} target={cellSel.target} menu={menu} onClose={() => setCellSel(null)} /> : null}
          {gridRowsQ.hasNextPage ? <button type="button" className="btn" data-testid="site-master-more" disabled={gridRowsQ.isFetchingNextPage} onClick={() => void gridRowsQ.fetchNextPage()}>{t('siteMaster.more')}</button> : null}
        </div>
      ) : asWide && menu ? (
        <div className="space-y-2">
          <SitesWideBatch key={menu.key} menu={menu} rows={mRows} display={tbl.display} sel={sel} height={viewport + 120} loaded={gridRowsQ.isSuccess} filtered={activeFilters > 0} onClear={clearAll} busy={saveCell.isPending}
            onSave={(a) => saveCell.mutateAsync(a as never)} errorText={(e) => errText(e, t)} columnLabel={(ord) => { const c = menu.columns.find((x) => String(x.ord) === ord); return c ? bareHeader(c) : ord; }}
            picked={picked} onPick={flip} onPickAll={() => setPicked(allPicked ? new Set() : new Set(allCodes))}
            hasMore={!!gridRowsQ.hasNextPage} loadingMore={gridRowsQ.isFetchingNextPage} onMore={() => void gridRowsQ.fetchNextPage()} />
          <ShownFooter shown={mRows.length} filtered={gridFiltered} />
        </div>
      ) : menuList ? (
        <div className="card gx overflow-hidden" data-menu={menuKey} {...displayAttrs(tbl.display)} data-testid="site-master-list">
          <div ref={scroller} data-testid="sites-scroll" className="relative overflow-auto" style={{ height: viewport }} onScroll={(e) => { v.onScroll(e); sessionStorage.setItem(scrollKey, String(e.currentTarget.scrollTop)); }}>
            <div className="sticky top-0 z-20" data-testid="site-master-list-head">
            <GroupBands cols={cols} sel selW={SEL_W} testid="list-bands" section={(id) => mCol(id)?.group_top ?? null} group={(id) => mCol(id)?.group_mid ?? null} />
            <HeaderRow api={tbl} label={label} hint={hint} select={{ checked: allPicked, indeterminate: picked.size > 0, onChange: () => setPicked(allPicked ? new Set() : new Set(allCodes)), label: t('table.select_all'), testid: 'sites-select-all' }} />
            </div>
            <div data-testid="sites-list" role="list" className="relative" style={{ height: v.total, minWidth: W }}>
              {mRows.slice(v.start, v.end).map((r, k) => {
                const on = picked.has(r.site_code), cur = sel === r.site_code;
                const g = gxRow(v.start + k, { picked: on, current: cur });
                return (
                  <div key={r.site_id} role="listitem" aria-current={on || cur ? 'true' : undefined} data-selected={cur || undefined} data-zebra={g['data-zebra']} data-picked={g['data-picked']} className={`absolute inset-x-0 border-b border-line text-sm ${g.className}`} style={{ insetBlockStart: (v.start + k) * ROW, height: ROW }}>
                    <div className="sticky start-0 z-20 h-0 w-9"><span className="absolute start-0 top-0 flex w-9 items-center justify-center bg-inherit" style={{ height: ROW }}><SelectBox checked={on} onChange={() => flip(r.site_code)} label={t('table.select_row', { code: r.site_code })} testid={`site-select-${r.site_code}`} /></span></div>
                    <Link to={`/sites/${r.site_id}`} data-testid={`site-row-${r.site_code}`} onClick={() => setParams({ sel: r.site_code })} className="grid h-full items-center bg-inherit" style={{ gridTemplateColumns: tracks(cols, true) }}>
                      <span aria-hidden />
                      {cols.map((c) => { const p = pin(c, true, cols); const col = mCol(c.id); const txt = col ? mText(col.ord, r) : ''; return <span key={c.id} data-col={c.id} className={`min-w-0 px-2 ${p.className}`} style={p.style}>{c.id === 'rowno' ? <RowNo n={r.row_no ?? v.start + k + 1} /> : col?.ord === 2 ? <b className="mono">{txt}</b> : col?.ord === 182 && txt ? <StatusChip tone={TONE[r.values['182'] ?? '']} text={txt}>{txt}</StatusChip> : txt ? <Trunc text={txt} /> : <Empty />}</span>; })}
                    </Link>
                  </div>
                );
              })}
              {gridRowsQ.isSuccess && !mRows.length && (activeFilters ? <NoResults testid="sites-empty" onClear={clearAll} /> : <EmptyState testid="sites-empty" title={t('sites.empty')} />)}
            </div>
          </div>
          <ShownFooter shown={mRows.length} filtered={gridFiltered}>
            {gridRowsQ.hasNextPage ? <button type="button" className="btn" data-testid="site-master-more" disabled={gridRowsQ.isFetchingNextPage} onClick={() => void gridRowsQ.fetchNextPage()}>{t('siteMaster.more')}</button> : null}
          </ShownFooter>
        </div>
      ) : (
        <div className="card gx overflow-hidden" data-stream={stream || 'ALL'} {...displayAttrs(tbl.display)} data-testid="sites-list-card">
          <div ref={scroller} data-testid="sites-scroll" className="relative overflow-auto" style={{ height: viewport }} onScroll={(e) => { v.onScroll(e); sessionStorage.setItem(scrollKey, String(e.currentTarget.scrollTop)); }}>
            <HeaderRow api={tbl} label={label} select={{ checked: allPicked, indeterminate: picked.size > 0, onChange: () => setPicked(allPicked ? new Set() : new Set(allCodes)), label: t('table.select_all'), testid: 'sites-select-all' }} />
            <div data-testid="sites-list" role="list" className="relative" style={{ height: v.total, minWidth: W }}>
              {items.slice(v.start, v.end).map((s, k) => {
                const st = statusOf(s.streams, stream);
                const na = real && st?.state === 'na', on = picked.has(s.site_code), cur = sel === s.site_code;
                const g = gxRow(v.start + k, { picked: on, current: cur, muted: na });
                return (
                  <div key={s.id} role="listitem" aria-current={on || cur ? 'true' : undefined} data-selected={cur || undefined} data-zebra={g['data-zebra']} data-picked={g['data-picked']} className={`absolute inset-x-0 border-b border-line text-sm ${g.className}`} style={{ insetBlockStart: (v.start + k) * ROW, height: ROW }}>
                    {/* the checkbox cell is frozen with the identity columns; it has no height of its own, so the link below fills the row */}
                    <div className="sticky start-0 z-20 h-0 w-9"><span className="absolute start-0 top-0 flex w-9 items-center justify-center bg-inherit" style={{ height: ROW }}><SelectBox checked={on} onChange={() => flip(s.site_code)} label={t('table.select_row', { code: s.site_code })} testid={`site-select-${s.site_code}`} /></span></div>
                    <Link to={linkTo(s)} data-testid={`site-row-${s.site_code}`} data-stream-state={st?.state} onClick={() => setParams({ sel: s.site_code })} className="grid h-full items-center bg-inherit" style={{ gridTemplateColumns: tracks(cols, true) }}>
                      <span aria-hidden />
                      {cols.map((c) => { const p = pin(c, true, cols); return <span key={c.id} data-col={c.id} className={`min-w-0 px-2 ${p.className}`} style={p.style}>{c.id === 'rowno' ? <RowNo n={v.start + k + 1} /> : cell(c.id, s)}</span>; })}
                    </Link>
                  </div>
                );
              })}
              {q.isSuccess && !items.length && (activeFilters ? <NoResults testid="sites-empty" onClear={clearAll} /> : <EmptyState testid="sites-empty" title={t('sites.empty')} />)}
            </div>
          </div>
          <ShownFooter shown={items.length} filtered={total} />
        </div>
      )}
      <BulkBar testid="sites-bulk" count={picked.size} loaded={nRows} total={fromRows ? (gridFiltered ?? nRows) : total} onClear={() => setPicked(new Set())}>
        {picked.size === 1 && <button type="button" className="btn" data-testid="sites-bulk-open" onClick={() => { if (fromRows) { const r = mRows.find((x) => picked.has(x.site_code)); if (r) nav(`/sites/${r.site_id}`); return; } const s = items.find((x) => picked.has(x.site_code)); if (s) nav(linkTo(s)); }}>{t('table.open_selected')}</button>}
        {asWide && <button type="button" className="btn" data-testid="sites-bulk-edit" onClick={() => setBulkEdit(true)}><Pencil size={14} />{t('sites.wide_bulk_edit')}</button>}
        {canUnlock && <><button type="button" className="btn" data-testid="sites-bulk-locks-open" onClick={() => setLocksDlg(false)}>{t('locks.bulk_open')}</button>
          <button type="button" className="btn" data-testid="sites-bulk-locks-lock" onClick={() => setLocksDlg(true)}>{t('locks.bulk_lock')}</button></>}
        <button type="button" className="btn" data-testid="sites-bulk-copy" onClick={() => { void navigator.clipboard?.writeText([...picked].join('\n')); toast(t('table.copied', { count: picked.size })); }}>{t('table.copy_codes')}</button>
      </BulkBar>
      {bulkEdit && menu && <SitesBulkEdit menu={menu} rows={mRows.filter((r) => picked.has(r.site_code))} onRefresh={refreshRows}
        onClose={(failed) => { setBulkEdit(false); if (failed) setPicked(new Set(failed)); }} />}
      {locksDlg !== null && <LocksDialog target={{ site_ids: menu && layout === 'grid' ? gridSel.map((r) => r.id) : fromRows ? mRows.filter((x) => picked.has(x.site_code)).map((x) => x.site_id) : items.filter((x) => picked.has(x.site_code)).map((x) => x.id) }} locked={locksDlg} count={menu && layout === 'grid' ? gridSel.length : picked.size} testid="sites-locks-dialog"
        onClose={() => { setLocksDlg(null); setPicked(new Set()); }} />}
      {upMenu && menuTpl && <TemplateUploadDialog open onClose={() => setUpMenu(false)} templateId={menuTpl.template_id} templateName={`${(i18n.language === 'ar' && menuTpl.name_ar) || menuTpl.name_en} · v${menuTpl.current_version}`}
        kind={menuTpl.template_kind === 'master' ? 'master' : 'stream'} onDone={(b) => { setUpMenu(false); toast(t('grid.uploaded')); nav(batchPath(b)); }} />}
      {upSites && newTpl && <TemplateUploadDialog open onClose={() => setUpSites(false)} templateId={newTpl.template_id} templateName={`${(i18n.language === 'ar' && newTpl.name_ar) || newTpl.name_en} · v${newTpl.current_version}`}
        kind="sites" onDone={(b) => { setUpSites(false); toast(t('grid.uploaded')); nav(batchPath(b)); }} />}
    </div>
  );
}

/** F18.6 (9529): the comments (with mentions) and the per-cell history of the clicked Master cell. */
function SiteMasterCellExtras({ row, ord, target, menu, onClose }: { row: SiteMasterGridRow; ord: number; target: SiteMasterCellTarget; menu: SiteMasterMenuItem; onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const taskId = target.task_id;
  const fieldKey = target.field ?? target.values ?? '';
  const col = menu.columns.find((c) => c.ord === ord);
  const label = col ? ((i18n.language === 'ar' && col.name_ar) || col.header) : `#${ord}`;
  const c = useComments(taskId), add = useAddComment(taskId);
  const react = useCommentReaction(['task-comments', taskId]), resolve = useCommentResolved(['task-comments', taskId]);
  return (
    <section className="card p-3" data-testid="site-master-cell-extras" aria-label={t('siteMaster.cell_extras', { site: row.site_code, field: label })}>
      <div className="mb-2 flex items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">{t('siteMaster.cell_extras', { site: row.site_code, field: label })}</h3>
        <button type="button" className="btn px-2 py-0.5 text-xs" data-testid="site-master-cell-extras-close" onClick={onClose}>{t('common.close')}</button>
      </div>
      <div className="mb-2 flex items-center gap-2 text-sm" data-testid="site-master-cell-history-row">
        <FieldHistory entityType="task" entityId={taskId} field={fieldKey} label={label} />
        <span className="text-xs text-mute">{t('siteMaster.cell_history_hint')}</span>
      </div>
      <CommentsPanel items={c.data?.items} loaded={c.isSuccess} pending={add.isPending} error={add.isError ? errText(add.error, t) : null}
        cells={fieldKey ? [{ key: fieldKey, label }] : undefined}
        onSend={(body, ids, o) => add.mutate({ body, ...(ids.length ? { mention_user_ids: ids } : {}), ...(o?.parent_id ? { parent_id: o.parent_id } : {}), ...(fieldKey ? { cell_key: o?.cell_key ?? fieldKey } : {}) })}
        onReact={(commentId, emoji, on) => react.mutate({ commentId, emoji, on })}
        onToggleResolved={(commentId, resolved) => resolve.mutate({ commentId, resolved })} />
    </section>
  );
}
