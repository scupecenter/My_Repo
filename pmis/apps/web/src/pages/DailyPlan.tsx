import { CalendarDays, Columns3, Table2, ChevronLeft, ChevronRight, ClipboardCopy, Download, FileSpreadsheet, ListPlus, Lock, LockOpen, Pencil, Plus, Search, Trash2, Upload } from 'lucide-react';
import { CardList, PhoneCard, useCardMode } from '@/components/PhoneCards';
import { GroupHead, useFlat, useGroupBy } from '@/components/GroupBy';
import { useBoardFields, useBoardLane } from '@/components/BoardOptions';
import { RequiredMark } from '@/components/RequiredMark';
import { Fragment, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMe } from '@/api/hooks';
import { isAdmin } from '@/lib/perm';
import { Link, useSearchParams } from 'react-router-dom';
import { downloadDailyPlanTemplate, exportDailyPlan, useDailyPlan, useImportDailyPlan, useDailyPlanOps, useDailyPlanSettings, useNeedsAction, type DailyPlanDay, type DailyPlanRegion, type DailyPlanRow, type DailyPlanRowInput, type NeedsActionSite } from '@/api/dailyPlan';
import { useListCatalogues } from '@/api/lists';
import { useContractorCompanies } from '@/api/registers';
import type { UserPickerItem } from '@/api/types';
import { PeoplePicker } from '@/components/PeoplePicker';
import { EntityColumnLocks, EntityLockButton } from '@/components/EntityLocks';
import { HistoryPanel } from '@/components/RecordTools';
import { usePlanHistory, usePlanTriage, usePlanTriageOps } from '@/api/history';
import { errText, FormDialog } from '@/components/FormDialog';
import { MoreMenu, PageHeader } from '@/components/PageHeader';
import { DailyPlanPhotos } from '@/components/PhotoField';
import { SavedViews } from '@/components/SavedViews';
import { ErrorState, LoadingSkeleton } from '@/components/States';
import { LayoutPanel, type ViewOption } from '@/components/LayoutPanel';
import { DailyPlanBoard } from '@/components/DailyPlanBoard';
import { ColumnMenu, useTablePrefs } from '@/components/TableKit';
import { displayAttrs } from '@/components/TableStandard';
import { useToast } from '@/components/Toast';
import { WeekCycle } from '@/components/WeekCycle';
import { TripDots } from '@/components/TripDots';
import { FieldTripSection } from '@/components/FieldTripSection';
import { UnifiedFilter } from '@/components/UnifiedFilter';
import {
  cellValue, copyToClipboard, emailContent, EMPTY_FILTERS, filterRows, localToday, optionsOf, OVERRIDE_KEYS, OWNER_COLUMNS, type DailyPlanTab, type DpColumn, type DpFilters,
} from '@/lib/dailyPlan';
import type { ColDef } from '@/lib/tablePrefs';
import { DateInput } from '@/components/DateInput';

const SCREEN = 'daily-plan';
const WIDE = new Set<DpColumn>(['planned_work', 'actual_work', 'reason', 'remark', 'sow', 'contractor', 'aat_se']);
const colDefs = (cols: DpColumn[]): ColDef[] => cols.map((id) => ({ id, w: id === 'no' ? 56 : WIDE.has(id) ? 220 : 130, pinned: id === 'no' || id === 'site_code' }));

/**
 * My Work > Daily Plan (plan W7, owner decisions 2026-11-23): Daily Progress of a day and Tomorrow Plan of the next working day, one plan per region per day.
 * The rows come filled from system data; L1 changes them by hand (audited), adds or removes sites and gives the Reason and Remark; L2 locks the day.
 * Toolbar: saved views, + Filter (region, contractor, AAT SE, SOW), search, count, density, columns, Export (Excel in the owner's column order) and Copy for email.
 * The table is a plain <table> so the shared table toolbar of W8 can wrap it later.
 */
export function DailyPlan() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const admin = isAdmin(useMe(true).data);
  const [sp, setSp] = useSearchParams();
  const isWeek = sp.get('tab') === 'week';
  const tab: DailyPlanTab = sp.get('tab') === 'tomorrow' ? 'tomorrow' : 'progress';
  const date = sp.get('date') || localToday();
  const setParams = (kv: Record<string, string>) => setSp((prev) => { const n = new URLSearchParams(prev); for (const [k, v] of Object.entries(kv)) { if (v) n.set(k, v); else n.delete(k); } return n; }, { replace: true });

  // item 7: one view switcher (list, board, calendar). The calendar is the week cycle (tab=week); the board shows the shown day's rows by region.
  const asBoard = !isWeek && sp.get('layout') === 'board';
  const viewOptions: ViewOption[] = [
    { id: 'list', label: t('view.list'), hint: t('view.list_hint'), icon: <Table2 size={14} />, testid: 'daily-plan-layout-list' },
    { id: 'board', label: t('board.board'), hint: t('dailyPlan.board_hint'), icon: <Columns3 size={14} />, testid: 'daily-plan-layout-board' },
    { id: 'calendar', label: t('calview.title'), hint: t('dailyPlan.calendar_hint'), icon: <CalendarDays size={14} />, testid: 'daily-plan-layout-calendar' },
  ];
  const pickView = (id: string) => setParams({ layout: id === 'board' ? 'board' : '', tab: id === 'calendar' ? 'week' : isWeek ? '' : (sp.get('tab') ?? '') });

  const settings = useDailyPlanSettings();
  const progress = useDailyPlan(date);
  const next = progress.data?.next_working_day;
  const tomorrow = useDailyPlan(next);
  const day = tab === 'progress' ? progress : tomorrow;
  const ops = useDailyPlanOps();

  const cols = (settings.data?.columns?.[tab] as DpColumn[] | undefined) ?? OWNER_COLUMNS[tab];
  const colKey = cols.join(',');
  const defs = useMemo(() => colDefs(colKey.split(',') as DpColumn[]), [colKey]);
  const table = useTablePrefs(`${SCREEN}-${tab}`, defs);
  const cm = useCardMode('daily-plan', ['planned_work', 'actual_work']);

  // the region scope: absent = the default of the settings (mine = the regions where the caller holds the Daily Plan), "all", "mine" or one region id
  const defaultScope = settings.data?.default_region_scope === 'all' ? '' : 'mine';
  const regionParam = sp.get('region');
  const filters: DpFilters = {
    region: regionParam === null ? defaultScope : regionParam === 'all' ? '' : regionParam,
    contractor: sp.get('contractor') ?? '', aat_se: sp.get('aat_se') ?? '', sow: sp.get('sow') ?? '', q: sp.get('q') ?? '',
  };
  const mine = progress.data?.my_region_ids ?? [];
  const scope = (d: DailyPlanDay | undefined): number[] => filters.region === 'mine' ? mine : filters.region ? [Number(filters.region)] : (d?.plans.map((p) => p.region_id) ?? []);
  const rowsOf = (d: DailyPlanDay | undefined) => (d ? filterRows(d.rows, filters, scope(d)) : []);
  const rows = rowsOf(day.data);
  // uniformity: Group by any shown column (kept per screen on this device); the headers show the count of the group
  const gb = useGroupBy<(typeof rows)[number]>(`${SCREEN}-${tab}`, cols.filter((id) => id !== 'no').map((id) => ({ id, label: t(`dailyPlan.col.${id}`), of: (r) => cellValue(r, id, 0) })), 'daily-plan');
  const flat = useFlat(gb.group(rows), rows, gb.folded);
  // uniformity: the board's card fields and lanes (any shown column), kept per screen on this device
  const boardCols = cols.filter((id) => id !== 'no' && id !== 'site_code');
  const boardColsKey = boardCols.join(',');
  const bfOpts = useMemo(() => boardColsKey.split(',').filter(Boolean).map((id) => ({ id, label: t(`dailyPlan.col.${id}`) })), [boardColsKey, t]);
  const bf = useBoardFields('daily-plan-board', bfOpts, ['planned_work', 'actual_work']);
  const bl = useBoardLane('daily-plan-board', bfOpts);
  const plans = (day.data?.plans ?? []).filter((p) => scope(day.data).includes(p.region_id));
  const planOf = (region: number): DailyPlanRegion | undefined => day.data?.plans.find((p) => p.region_id === region);
  const regionName = (p: DailyPlanRegion) => (i18n.language === 'ar' && p.region_name_ar) || p.region_name_en || p.region_code || String(p.region_id);
  const allRows = [...(progress.data?.rows ?? []), ...(tomorrow.data?.rows ?? [])];
  const opt = (xs: string[]) => xs.map((x) => ({ value: x, label: x }));

  const [edit, setEdit] = useState<DailyPlanRow | null>(null);
  const [requestsFor, setRequestsFor] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [creating, setCreating] = useState(false);
  const [unlocking, setUnlocking] = useState<DailyPlanRegion | null>(null);
  const [locking, setLocking] = useState<DailyPlanRegion | null>(null);
  const fail = (e: unknown) => toast(errText(e, t), 'err');
  const shownDate = tab === 'progress' ? date : (next ?? '');
  const [hist, setHist] = useState<DailyPlanRegion | null>(null);
  const histQ = usePlanHistory(hist ? shownDate : null, hist?.region_id ?? null);

  const copy = async () => {
    if (!progress.data || !tomorrow.data) return;
    const c = emailContent(
      { title: `Daily Progress ${progress.data.date}`, tab: 'progress', rows: rowsOf(progress.data) },
      { title: `Tomorrow Plan ${tomorrow.data.date}`, tab: 'tomorrow', rows: rowsOf(tomorrow.data) },
    );
    try {
      const how = await copyToClipboard(c.html, c.text);
      toast(t(how === 'rich' ? 'dailyPlan.copied' : 'dailyPlan.copied_text'));
    } catch {
      toast(t('dailyPlan.copy_failed'), 'err');
    }
  };
  const importer = useImportDailyPlan();
  const importInput = useRef<HTMLInputElement>(null);
  const [importFile, setImportFile] = useState<File | null>(null);
  const doTemplate = () => { downloadDailyPlanTemplate(date, scope(progress.data)).then((n) => toast(t('grid.downloaded', { name: n })), fail); };
  const doExport = () => {
    const filtered = Object.entries(filters).some(([k, v]) => k !== 'region' && !!v);
    const sites = filtered ? [...new Set([...rowsOf(progress.data), ...rowsOf(tomorrow.data)].map((r) => r.site_id))] : undefined;
    exportDailyPlan(date, scope(progress.data), sites).catch(fail);
  };
  const shift = (n: number) => {
    const d = new Date(`${date}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + n);
    setParams({ date: d.toISOString().slice(0, 10) });
  };

  return (
    <div className="space-y-3" data-testid="page-daily-plan">
      <PageHeader title={t('dailyPlan.title')} subtitle={t('dailyPlan.subtitle')} testid="daily-plan-header" />

      <div className="flex flex-wrap items-center gap-2">
        <div role="tablist" aria-label={t('dailyPlan.title')} className="inline-flex gap-1" data-testid="daily-plan-tabs">
          {(['progress', 'tomorrow', 'week'] as const).map((k) => (
            <button key={k} type="button" role="tab" aria-selected={k === 'week' ? isWeek : !isWeek && tab === k} data-testid={`daily-plan-tab-${k}`} className={`btn ${(k === 'week' ? isWeek : !isWeek && tab === k) ? 'btn-accent' : ''}`}
              onClick={() => setParams({ tab: k === 'progress' ? '' : k })}>{t(`dailyPlan.tab_${k}`)}</button>
          ))}
        </div>
        <span className="inline-flex items-center gap-1">
          <button type="button" className="btn px-2" aria-label={t('dailyPlan.previous_day')} onClick={() => shift(-1)}><ChevronLeft size={16} className="rtl:rotate-180" aria-hidden /></button>
          <DateInput className="input w-auto" aria-label={t('dailyPlan.date')} data-testid="daily-plan-date" value={date} onChange={(e) => e.target.value && setParams({ date: e.target.value })} />
          <button type="button" className="btn px-2" aria-label={t('dailyPlan.next_day')} onClick={() => shift(1)}><ChevronRight size={16} className="rtl:rotate-180" aria-hidden /></button>
        </span>
        <span className="text-sm text-mute" data-testid="daily-plan-shown-date">{t(isWeek ? 'week.of' : tab === 'progress' ? 'dailyPlan.progress_of' : 'dailyPlan.tomorrow_of', { date: shownDate })}</span>
      </div>
      {isWeek ? <div className="flex justify-end"><LayoutPanel testid="daily-plan-layout" views={{ value: 'calendar', options: viewOptions, onChange: pickView }} /></div> : null}
      {isWeek ? <WeekCycle date={date} regions={scope(progress.data)} onDate={(d) => setParams({ date: d })} /> : <>

      {admin && <EntityColumnLocks kind="daily_plan_row" testid="daily-plan-column-locks" options={[...OVERRIDE_KEYS, 'reason', 'remark'].map((k) => ({ code: k, label: t(`dailyPlan.col.${k}`) }))} />}
      <div role="toolbar" className="flex flex-wrap items-center gap-2" data-testid="daily-plan-toolbar">
        <SavedViews screen={SCREEN} sharedScreen value={filters} empty={{ ...EMPTY_FILTERS, region: defaultScope }} table={table}
          onApply={(v) => setParams({ region: v.region || 'all', contractor: v.contractor, aat_se: v.aat_se, sow: v.sow, q: v.q })} />
        <UnifiedFilter screen={SCREEN} value={null} onChange={() => undefined} onClearAll={() => setParams({ region: 'all', contractor: '', aat_se: '', sow: '', q: '' })}
          extras={[
            { key: 'region', label: t('dailyPlan.col.region'), group: 'site', kind: 'enum', value: filters.region, set: (v) => setParams({ region: v || 'all' }),
              options: [{ value: 'mine', label: t('dailyPlan.my_regions') }, ...(progress.data?.plans ?? []).map((p) => ({ value: String(p.region_id), label: regionName(p) }))] },
            { key: 'contractor', label: t('dailyPlan.col.contractor'), group: 'work', kind: 'enum', value: filters.contractor, set: (v) => setParams({ contractor: v }), options: opt(optionsOf(allRows, 'contractor')) },
            { key: 'aat_se', label: t('dailyPlan.col.aat_se'), group: 'work', kind: 'enum', value: filters.aat_se, set: (v) => setParams({ aat_se: v }), options: opt(optionsOf(allRows, 'aat_se')) },
            { key: 'sow', label: t('dailyPlan.col.sow'), group: 'site', kind: 'enum', value: filters.sow, set: (v) => setParams({ sow: v }), options: opt(optionsOf(allRows, 'sow')) },
          ]} />
        <label className="relative">
          <Search size={14} className="pointer-events-none absolute start-2 top-1/2 -translate-y-1/2 text-mute" aria-hidden />
          <input className="input w-48 ps-7" type="search" placeholder={t('dailyPlan.search')} aria-label={t('dailyPlan.search')} data-testid="daily-plan-search"
            value={filters.q} onChange={(e) => setParams({ q: e.target.value })} />
        </label>
        <span className="ms-auto flex flex-wrap items-center gap-2">
          {!asBoard && gb.picker}
          <span className="text-sm text-mute" data-testid="daily-plan-count">{t('dailyPlan.count', { count: rows.length })}</span>
          {plans.some((p) => p.can_edit) && <button type="button" className="btn" data-testid="daily-plan-create" onClick={() => setCreating(true)}><ListPlus size={16} aria-hidden />{t('dailyPlan.create_plan')}</button>}
          {plans.some((p) => p.can_edit) && <button type="button" className="btn btn-accent" data-testid="daily-plan-add" onClick={() => setAdding(true)}><Plus size={16} aria-hidden />{t('dailyPlan.add_site')}</button>}
          <LayoutPanel testid="daily-plan-layout" views={{ value: asBoard ? 'board' : 'list', options: viewOptions, onChange: pickView }} options={asBoard ? <>{bl.menu}{bf.menu}</> : undefined} table={asBoard ? undefined : table} />
          <ColumnMenu density={false} api={table} label={(id) => t(`dailyPlan.col.${id}`)} />
          <MoreMenu
            settings="daily_plan"
            items={[
              { id: 'export', label: t('dailyPlan.export'), icon: <Download size={16} aria-hidden />, testid: 'daily-plan-export', disabled: !progress.data, onSelect: doExport },
              { id: 'template', label: t('dailyPlan.template'), icon: <FileSpreadsheet size={16} aria-hidden />, testid: 'daily-plan-template', disabled: !progress.data, onSelect: doTemplate },
              ...(plans.some((p) => p.can_edit) ? [{ id: 'import', label: t('dailyPlan.import'), icon: <Upload size={16} aria-hidden />, testid: 'daily-plan-import', onSelect: () => importInput.current?.click() }] : []),
              { id: 'copy', label: t('dailyPlan.copy'), icon: <ClipboardCopy size={16} aria-hidden />, testid: 'daily-plan-copy', disabled: !progress.data || !tomorrow.data, onSelect: () => void copy() },
            ]} />
        </span>
      </div>

      {plans.length > 0 && (
        <ul className="flex flex-wrap gap-2" data-testid="daily-plan-regions">
          {plans.map((p) => (
            <li key={p.region_id} className="card flex items-center gap-2 px-3 py-1.5 text-sm" data-testid={`daily-plan-region-${p.region_id}`}>
              <b>{regionName(p)}</b>
              <span className="text-mute">{t('dailyPlan.count', { count: p.row_count })}</span>
              {p.locked
                ? <span className="chip bg-lockBg text-lockInk" data-testid={`daily-plan-locked-${p.region_id}`}><Lock size={12} aria-hidden />{t(p.lock_kind === 'auto' ? 'dailyPlan.locked_auto' : 'dailyPlan.locked', { name: p.locked_by?.display_name ?? '' })}</span>
                : p.reason_missing_count > 0 && <span className="chip bg-lateBg text-lateInk">{t('dailyPlan.reasons_missing', { count: p.reason_missing_count })}</span>}
              {p.can_lock && <button type="button" className="btn px-2 py-1 text-xs" data-testid={`daily-plan-lock-${p.region_id}`} onClick={() => setLocking(p)}><Lock size={12} aria-hidden />{t('dailyPlan.lock')}</button>}
              {p.can_unlock && <button type="button" className="btn px-2 py-1 text-xs" data-testid={`daily-plan-unlock-${p.region_id}`} onClick={() => setUnlocking(p)}><LockOpen size={12} aria-hidden />{t('dailyPlan.unlock')}</button>}
              {admin && p.plan_id && <EntityLockButton kind="daily_plan" id={p.plan_id} testid={`daily-plan-entity-lock-${p.region_id}`} />}
              <button type="button" className="btn px-2 py-1 text-xs" data-testid={`daily-plan-history-${p.region_id}`} onClick={() => setHist(p)}>{t('history.open')}</button>
              <PlanTriageChip date={shownDate} region={p.region_id} name={regionName(p)} />
            </li>
          ))}
        </ul>
      )}

      {day.isLoading || (tab === 'tomorrow' && !next && progress.isLoading) ? <LoadingSkeleton /> : day.isError ? <ErrorState onRetry={() => void day.refetch()} message={errText(day.error, t)} /> : asBoard ? (
        <DailyPlanBoard fields={[...bf.on]} lane={bl.lane} rows={rows} plans={plans} regionName={regionName} canEdit={(rid) => !!planOf(rid)?.can_edit} onEdit={setEdit} />
      ) : cm.cards ? (
        // DS-3: on a phone each row is a card: the site as title, the reason flag as status, two key lines; edit and remove stay on the card
        <>{cm.toggle}<CardList testid="daily-plan-cards">
          {rows.length === 0 && <p className="p-6 text-center text-mute" data-testid="daily-plan-empty">{t('dailyPlan.empty')}</p>}
          {flat.map((e) => 'head' in e ? <GroupHead key={`g:${e.head}`} testid="daily-plan" name={e.head} count={e.count} folded={gb.folded.has(e.head)} onToggle={() => gb.toggle(e.head)} /> : ((r, i = rows.indexOf(r)) => {
            const p = planOf(r.region_id);
            const ids = cm.lines.filter((id) => table.cols.some((c) => c.id === id));
            const pick = ids.length ? ids : table.cols.map((c) => c.id).filter((id) => id !== 'no' && id !== 'site_code').slice(0, 2);
            return (
              <PhoneCard key={`${r.region_id}-${r.site_id}`} testid={`daily-plan-row-${r.site_code}`} attrs={{ 'data-card-row': '1' }}
                title={<Link className="mono font-semibold text-accentText hover:underline" to={`/sites/${r.site_id}`}>{r.site_code}</Link>}
                status={r.reason_missing ? <span className="chip bg-lateBg text-lateInk">{t('dailyPlan.reason_needed')}</span> : undefined}
                lines={[...pick.map((id) => ({ id, label: t(`dailyPlan.col.${id}`), node: <span className="whitespace-pre-line">{cellValue(r, id as DpColumn, i + 1)}</span> })),
                  ...(p?.can_edit ? [{ id: 'actions', label: '', node: <span className="flex gap-1">
                    <button type="button" className="btn px-1.5 py-1" aria-label={t('dailyPlan.edit_row', { site: r.site_code })} data-testid={`daily-plan-edit-${r.site_code}`} onClick={() => setEdit(r)}><Pencil size={14} aria-hidden /></button>
                    <button type="button" className="btn px-1.5 py-1" aria-label={t('dailyPlan.remove_row', { site: r.site_code })} data-testid={`daily-plan-remove-${r.site_code}`}
                      onClick={() => ops.remove.mutate({ date: shownDate, region: r.region_id, site: r.site_id, version: p.version }, { onSuccess: () => toast(t('dailyPlan.removed')), onError: fail })}><Trash2 size={14} aria-hidden /></button></span> }] : [])]} />
            );
          })(e.row))}
        </CardList></>
      ) : (<>
        {cm.toggle}
        <div className="card overflow-x-auto" dir="ltr" data-testid="daily-plan-table-wrap" {...displayAttrs(table.display)}>
          <table className={`w-full text-sm ${table.density === 'compact' ? 'leading-tight' : ''}`} data-testid="daily-plan-table" data-tab={tab}>
            <thead className="sticky top-0 bg-card text-mute">
              <tr>
                {table.cols.map((c) => <th key={c.id} scope="col" className="whitespace-nowrap border-b border-line p-2 text-start" style={{ minWidth: c.px }} data-testid={`daily-plan-th-${c.id}`}>{t(`dailyPlan.col.${c.id}`)}</th>)}
                <th scope="col" className="border-b border-line p-2"><span className="sr-only">{t('dailyPlan.actions')}</span></th>
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 && <tr><td colSpan={table.cols.length + 1} className="p-6 text-center text-mute" data-testid="daily-plan-empty">{t('dailyPlan.empty')}</td></tr>}
              {flat.map((e) => 'head' in e ? <tr key={`g:${e.head}`}><td colSpan={table.cols.length + 1} className="p-0"><GroupHead testid="daily-plan" name={e.head} count={e.count} folded={gb.folded.has(e.head)} onToggle={() => gb.toggle(e.head)} /></td></tr> : ((r, i = rows.indexOf(r)) => {
                const p = planOf(r.region_id);
                return (
                  <Fragment key={`${r.region_id}-${r.site_id}`}>
                  <tr className={`border-t border-line align-top ${r.reason_missing ? 'bg-lateBg/40' : ''}`} data-testid={`daily-plan-row-${r.site_code}`}>
                    {table.cols.map((c) => {
                      const id = c.id as DpColumn;
                      const manual = (r.overridden as string[]).includes(id);
                      const v = cellValue(r, id, i + 1);
                      return (
                        <td key={id} className={`${table.density === 'compact' ? 'p-1' : 'p-2'} whitespace-pre-line`} data-testid={`daily-plan-cell-${r.site_code}-${id}`}>
                          {id === 'site_code' ? <Link className="mono font-semibold text-accentText hover:underline" to={`/sites/${r.site_id}`}>{v}</Link> : v}
                          {id === 'site_code' && <TripDots siteId={r.site_id} testid={`daily-plan-dots-${r.site_code}`} />}
                          {manual && <span className="ms-1 inline-block align-middle text-accentText" title={t('dailyPlan.manual_value', { auto: (r.auto as Record<string, string | null>)[id] ?? '' })} data-testid={`daily-plan-manual-${r.site_code}-${id}`}><Pencil size={11} aria-label={t('dailyPlan.manual')} /></span>}
                          {id === 'reason' && r.reason_missing && <span className="chip ms-1 bg-lateBg text-lateInk" data-testid={`daily-plan-reason-missing-${r.site_code}`}>{t('dailyPlan.reason_needed')}</span>}
                        </td>
                      );
                    })}
                    <td className="whitespace-nowrap p-1 text-end">
                      <button type="button" className="btn px-1.5 py-1 text-xs" aria-expanded={requestsFor === r.site_id}
                        aria-label={t('trip.requests_row', { site: r.site_code })} data-testid={`daily-plan-requests-btn-${r.site_code}`}
                        onClick={() => setRequestsFor(requestsFor === r.site_id ? null : r.site_id)}>{t('trip.requests')}</button>
                      {p?.can_edit && <>
                        <button type="button" className="btn px-1.5 py-1" aria-label={t('dailyPlan.edit_row', { site: r.site_code })} data-testid={`daily-plan-edit-${r.site_code}`} onClick={() => setEdit(r)}><Pencil size={14} aria-hidden /></button>
                        {admin && r.row_id && <EntityLockButton kind="daily_plan_row" id={r.row_id} testid={`daily-plan-row-lock-${r.site_code}`} />}
                        <button type="button" className="btn px-1.5 py-1" aria-label={t('dailyPlan.remove_row', { site: r.site_code })} data-testid={`daily-plan-remove-${r.site_code}`}
                          onClick={() => ops.remove.mutate({ date: shownDate, region: r.region_id, site: r.site_id, version: p.version }, { onSuccess: () => toast(t('dailyPlan.removed')), onError: fail })}><Trash2 size={14} aria-hidden /></button>
                      </>}
                    </td>
                  </tr>
                  {requestsFor === r.site_id && (
                    <tr data-testid={`daily-plan-requests-${r.site_code}`}>
                      <td colSpan={table.cols.length + 1} className="bg-openBg/30 p-2">
                        <FieldTripSection siteId={r.site_id} fromDate={shownDate} toDate={shownDate} defaultOpen />
                      </td>
                    </tr>
                  )}
                  </Fragment>
                );
              })(e.row))}
            </tbody>
          </table>
        </div>
      </>)}

      {plans.map((p) => (
        <DailyPlanPhotos key={p.region_id} region={p.region_id} date={shownDate} sites={rows.filter((r) => r.region_id === p.region_id).map((r) => ({ id: r.site_id, label: r.site_code }))} />
      ))}

      <input ref={importInput} type="file" accept=".xlsx" className="sr-only" tabIndex={-1} data-testid="daily-plan-import-file" aria-label={t('dailyPlan.import')}
        onChange={(e) => { setImportFile(e.target.files?.[0] ?? null); importer.reset(); e.target.value = ''; }} />
      {importFile && (
        <FormDialog open withReason={false} onClose={() => setImportFile(null)} testid="daily-plan-import-dialog" title={t('dailyPlan.import')} submitLabel={t('dailyPlan.import_apply')} busy={importer.isPending}
          error={importer.isError ? errText(importer.error, t) : null}
          onSubmit={() => importer.mutate({ file: importFile }, { onSuccess: (r) => { setImportFile(null); toast(t('dailyPlan.imported', { updated: r.updated, added: r.added, removed: r.removed, unchanged: r.unchanged })); } })}>
          <p className="mono text-sm" dir="ltr" data-testid="daily-plan-import-name">{importFile.name}</p>
          <p className="mt-2 text-sm text-mute">{t('dailyPlan.import_note')}</p>
        </FormDialog>
      )}
      {edit && <RowDialog row={edit} tab={tab} onClose={() => setEdit(null)} busy={ops.save.isPending} error={ops.save.isError ? errText(ops.save.error, t) : null}
        onSave={(body) => { const p = planOf(edit.region_id); if (p) ops.save.mutate({ date: shownDate, region: edit.region_id, site: edit.site_id, version: p.version, body }, { onSuccess: () => { setEdit(null); toast(t('dailyPlan.saved')); } }); }} />}
      {adding && <AddDialog plans={plans.filter((p) => p.can_edit)} name={regionName} onClose={() => setAdding(false)} busy={ops.add.isPending} error={ops.add.isError ? errText(ops.add.error, t) : null}
        onAdd={(region, code) => { const p = planOf(region); if (p) ops.add.mutate({ date: shownDate, region, version: p.version, site_code: code }, { onSuccess: () => { setAdding(false); toast(t('dailyPlan.added')); } }); }} />}
      {creating && <CreatePlanDialog plans={plans.filter((p) => p.can_edit)} name={regionName} onClose={() => setCreating(false)}
        onAdd={(region, code, version) => ops.add.mutateAsync({ date: shownDate, region, version, site_code: code })} />}
      {hist && <HistoryPanel testid="daily-plan-history-dialog" title={t('history.title_plan', { region: regionName(hist), date: shownDate })} entries={histQ.data} loading={histQ.isLoading} onClose={() => setHist(null)} />}
      {locking && (
        <FormDialog open withReason={false} onClose={() => setLocking(null)} testid="daily-plan-lock-dialog" title={t('dailyPlan.lock_title', { region: regionName(locking), date: shownDate })}
          submitLabel={t('dailyPlan.lock')} busy={ops.lock.isPending} error={ops.lock.isError ? errText(ops.lock.error, t) : null}
          onSubmit={() => ops.lock.mutate({ date: shownDate, region: locking.region_id, version: locking.version }, { onSuccess: () => { setLocking(null); toast(t('dailyPlan.locked_done')); } })}>
          <p className="text-sm text-mute">{t('dailyPlan.lock_hint')}</p>
        </FormDialog>
      )}
      {unlocking && (
        <FormDialog open onClose={() => setUnlocking(null)} testid="daily-plan-unlock-dialog" title={t('dailyPlan.unlock_title', { region: regionName(unlocking), date: shownDate })}
          submitLabel={t('dailyPlan.unlock')} busy={ops.unlock.isPending} error={ops.unlock.isError ? errText(ops.unlock.error, t) : null}
          onSubmit={(reason) => ops.unlock.mutate({ date: shownDate, region: unlocking.region_id, version: unlocking.version, reason }, { onSuccess: () => { setUnlocking(null); toast(t('settings.audited')); } })}>
          <p className="text-sm text-mute">{t('dailyPlan.unlock_hint')}</p>
        </FormDialog>
      )}
      </>}
    </div>
  );
}

/** The manual values of a row: each auto-filled column (empty = back to the auto value), Reason and Remark. */
function RowDialog({ row, tab, onClose, onSave, busy, error }: {
  row: DailyPlanRow; tab: DailyPlanTab; onClose: () => void; onSave: (body: DailyPlanRowInput) => void; busy: boolean; error: string | null;
}) {
  const { t, i18n } = useTranslation();
  const vals = row.values as Record<string, string | null | undefined>;
  const auto = row.auto as Record<string, string | null>;
  const [f, setF] = useState<Record<string, string>>(() => Object.fromEntries(OVERRIDE_KEYS.map((k) => [k, vals[k] ?? ''])));
  const [reason, setReason] = useState(row.reason ?? '');
  const [remark, setRemark] = useState(row.remark ?? '');
  // 0826: the row type (PlanItemType list, "other" takes free text), the engineer and the executing company.
  const [planType, setPlanType] = useState(row.plan_type ?? '');
  const [planOther, setPlanOther] = useState(row.plan_type_other ?? '');
  const [assignee, setAssignee] = useState<UserPickerItem[]>(() => row.assignee_user_id ? [{ id: row.assignee_user_id, display_name: vals.assignee ?? row.assignee_user_id, employee_id: null }] : []);
  const [company, setCompany] = useState(row.company_party_id ?? '');
  const lists = useListCatalogues(false);
  const types = (lists.data?.find((c) => c.code === 'PlanItemType')?.values ?? []).filter((v) => v.is_active).sort((a, b) => a.sort_order - b.sort_order);
  const typeLabel = (v: { label_en: string; label_ar?: string | null }) => (i18n.language.startsWith('ar') ? v.label_ar ?? v.label_en : v.label_en);
  const companies = useContractorCompanies();
  const lines = (s: string) => s.split('\n').filter((x) => x.trim()).length;
  const below = tab === 'progress' && lines(f.actual_work ?? '') < lines(f.planned_work ?? '');
  const submit = () => {
    const overrides: Record<string, string | null> = {};
    for (const k of OVERRIDE_KEYS) {
      const v = (f[k] ?? '').trim();
      if (v === (vals[k] ?? '')) continue;
      overrides[k] = v === (auto[k] ?? '') ? null : v;
    }
    onSave({ overrides, reason: reason.trim() || null, remark: remark.trim() || null,
      plan_type: planType || null, plan_type_other: planType === 'other' ? planOther.trim() || null : null,
      assignee_user_id: assignee[0]?.id ?? null, company_party_id: company || null });
  };
  return (
    <FormDialog open wide withReason={false} onClose={onClose} testid="daily-plan-row-dialog" title={t('dailyPlan.edit_row', { site: row.site_code })} busy={busy} error={error} onSubmit={submit}>
      <p className="text-sm text-mute">{t('dailyPlan.edit_hint')}</p>
      <div className="grid gap-2 sm:grid-cols-2">
        {OVERRIDE_KEYS.map((k) => {
          const multi = k === 'planned_work' || k === 'actual_work';
          return (
            <label key={k} className={`text-sm font-semibold ${multi ? 'sm:col-span-2' : ''}`}>
              {t(`dailyPlan.col.${k}`)}
              {multi
                ? <textarea className="input mt-1 min-h-16 font-normal" data-testid={`daily-plan-field-${k}`} value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} />
                : <input className="input mt-1 font-normal" data-testid={`daily-plan-field-${k}`} value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} />}
              {(f[k] ?? '') !== (auto[k] ?? '') && (
                <button type="button" className="mt-0.5 text-xs font-normal text-accentText hover:underline" data-testid={`daily-plan-reset-${k}`} onClick={() => setF({ ...f, [k]: auto[k] ?? '' })}>
                  {t('dailyPlan.reset_auto', { auto: auto[k] ?? t('dailyPlan.empty_value') })}
                </button>
              )}
            </label>
          );
        })}
        <label className="text-sm font-semibold sm:col-span-2">{t('dailyPlan.col.reason')}{below && <RequiredMark />}
          <textarea className="input mt-1 min-h-12 font-normal" data-testid="daily-plan-field-reason" aria-required={below} value={reason} onChange={(e) => setReason(e.target.value)} />
          {below && !reason.trim() && <span role="alert" className="text-xs font-normal text-lateInk" data-testid="daily-plan-reason-required">{t('dailyPlan.reason_required')}</span>}
        </label>
        <label className="text-sm font-semibold">{t('dailyPlan.col.plan_type')}
          <select className="input mt-1 font-normal" data-testid="daily-plan-field-plan_type" value={planType} onChange={(e) => setPlanType(e.target.value)}>
            <option value="">{t('dailyPlan.empty_value')}</option>
            {types.map((v) => <option key={v.code} value={v.code}>{typeLabel(v)}</option>)}
            {planType && !types.some((v) => v.code === planType) && <option value={planType}>{vals.plan_type ?? planType}</option>}
          </select>
        </label>
        {planType === 'other' && (
          <label className="text-sm font-semibold">{t('dailyPlan.col.plan_type_other')}
            <input className="input mt-1 font-normal" data-testid="daily-plan-field-plan_type_other" maxLength={300} value={planOther} onChange={(e) => setPlanOther(e.target.value)} />
          </label>
        )}
        <label className="text-sm font-semibold">{t('dailyPlan.col.company')}
          <select className="input mt-1 font-normal" data-testid="daily-plan-field-company" value={company} disabled={companies.isError} onChange={(e) => setCompany(e.target.value)}>
            <option value="">{t('dailyPlan.empty_value')}</option>
            {(companies.data ?? []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            {company && !(companies.data ?? []).some((c) => c.id === company) && <option value={company}>{vals.company ?? company}</option>}
          </select>
          {companies.isError && <span className="text-xs font-normal text-mute">{t('dailyPlan.company_unavailable')}</span>}
        </label>
        <div className="text-sm font-semibold sm:col-span-2">{t('dailyPlan.col.assignee')}
          <div className="mt-1 font-normal"><PeoplePicker id="daily-plan-assignee" single value={assignee} onChange={setAssignee} /></div>
        </div>
        <label className="text-sm font-semibold sm:col-span-2">{t('dailyPlan.col.remark')}
          <textarea className="input mt-1 min-h-12 font-normal" data-testid="daily-plan-field-remark" value={remark} onChange={(e) => setRemark(e.target.value)} />
        </label>
      </div>
    </FormDialog>
  );
}

function AddDialog({ plans, name, onClose, onAdd, busy, error }: {
  plans: DailyPlanRegion[]; name: (p: DailyPlanRegion) => string; onClose: () => void; onAdd: (region: number, code: string) => void; busy: boolean; error: string | null;
}) {
  const { t } = useTranslation();
  const [region, setRegion] = useState(plans[0]?.region_id ?? 0);
  const [code, setCode] = useState('');
  return (
    <FormDialog open withReason={false} onClose={onClose} testid="daily-plan-add-dialog" title={t('dailyPlan.add_site')} busy={busy} error={error} disabled={!code.trim() || !region}
      submitLabel={t('dailyPlan.add')} onSubmit={() => onAdd(region, code.trim())}>
      <label className="block text-sm font-semibold">{t('dailyPlan.col.region')}
        <select className="input mt-1 font-normal" data-testid="daily-plan-add-region" value={region} onChange={(e) => setRegion(Number(e.target.value))}>
          {plans.map((p) => <option key={p.region_id} value={p.region_id}>{name(p)}</option>)}
        </select>
      </label>
      <label className="block text-sm font-semibold">{t('dailyPlan.col.site_code')}
        <input className="input mt-1 font-normal" data-testid="daily-plan-add-code" value={code} onChange={(e) => setCode(e.target.value)} />
      </label>
    </FormDialog>
  );
}

/** 0826: Create plan - every site of the region that needs action (open work and/or an open problem), with why; the discipline switch is a
    view default (never a permission), sites with no scope flag show in every view; picking adds the site through the existing add-site door. */
function CreatePlanDialog({ plans, name, onClose, onAdd }: {
  plans: DailyPlanRegion[]; name: (p: DailyPlanRegion) => string; onClose: () => void;
  onAdd: (region: number, code: string, version: number) => Promise<unknown>;
}) {
  const { t } = useTranslation();
  const [region, setRegion] = useState(plans[0]?.region_id ?? 0);
  const q = useNeedsAction(region || null);
  const [view, setView] = useState<'cw' | 'te' | 'all' | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const def = q.data?.discipline.default ?? 'all';
  const active = view ?? def;
  const plan = plans.find((p) => p.region_id === region);
  const sites = (q.data?.sites ?? []).filter((x) => active === 'all' || (active === 'cw' ? x.cw || !x.te : x.te || !x.cw));
  const toggle = (id: string) => setPicked((prev) => { const n = new Set(prev); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const submit = async () => {
    if (!plan) return;
    setBusy(true); setError(null);
    try {
      let version = plan.version;
      for (const id of picked) {
        const x = sites.find((y) => y.site_id === id);
        if (!x) continue;
        const r = (await onAdd(region, x.site_code, version)) as DailyPlanDay;
        version = r.plans.find((p) => p.region_id === region)?.version ?? version;
      }
      onClose();
    } catch (e) { setError(errText(e, t)); } finally { setBusy(false); }
  };
  return (
    <FormDialog open withReason={false} onClose={onClose} testid="daily-plan-create-dialog" title={t('dailyPlan.create_plan')} busy={busy || q.isPending} error={error}
      disabled={picked.size === 0 || !plan} submitLabel={t('dailyPlan.create_add')} onSubmit={() => void submit()}>
      <p className="text-sm text-mute">{t('dailyPlan.create_plan_hint')}</p>
      <div className="flex flex-wrap items-end gap-3">
        <label className="block text-sm font-semibold">{t('dailyPlan.col.region')}
          <select className="input mt-1 font-normal" data-testid="daily-plan-create-region" value={region} onChange={(e) => { setRegion(Number(e.target.value)); setPicked(new Set()); setView(null); }}>
            {plans.map((p) => <option key={p.region_id} value={p.region_id}>{name(p)}</option>)}
          </select>
        </label>
        {q.data?.discipline.enabled && (
          <span className="flex items-center gap-1 text-sm" data-testid="daily-plan-create-view">
            <span className="font-semibold">{t('dailyPlan.discipline_view')}</span>
            {(['all', 'cw', 'te'] as const).map((v) => (
              <button key={v} type="button" className={`btn px-2 py-1 text-xs ${active === v ? 'btn-accent' : ''}`} data-testid={`daily-plan-create-view-${v}`} onClick={() => setView(v)}>{t(`dailyPlan.discipline_${v}`)}</button>
            ))}
          </span>
        )}
      </div>
      <div className="max-h-72 space-y-1 overflow-y-auto" data-testid="daily-plan-create-sites">
        {sites.length === 0 && !q.isPending && <p className="text-sm text-mute">{t('dailyPlan.no_candidates')}</p>}
        {sites.map((x: NeedsActionSite) => (
          <label key={x.site_id} className="flex items-center gap-2 rounded px-2 py-1 text-sm hover:bg-slate-50 dark:hover:bg-slate-800" data-testid={`daily-plan-create-site-${x.site_code}`}>
            <input type="checkbox" checked={picked.has(x.site_id)} onChange={() => toggle(x.site_id)} />
            <span className="font-semibold">{x.site_code}</span>
            <span className="text-mute">{x.site_name}</span>
            <span className="ms-auto flex gap-1">
              {(['procurement', 'access'] as const).filter((b) => x.blockers?.[b]).map((b) => <span key={b} className="chip bg-amber-100 text-amber-800" title={t(`trip.blocked.${b}`)} data-testid={`daily-plan-create-blocked-${x.site_code}-${b}`}>{t(`trip.blocked_short.${b}`)}</span>)}
              {x.why.map((w) => <span key={w} className="chip">{t(`dailyPlan.why_${w}`)}{w === 'open_problem' && x.open_problems > 0 ? ` (${x.open_problems})` : ''}</span>)}
            </span>
          </label>
        ))}
      </div>
    </FormDialog>
  );
}

/** Claim and triage of a plan day (target: region + date). Never blocks editing or the lock. */
function PlanTriageChip({ date, region, name }: { date: string; region: number; name: string }) {
  const { t } = useTranslation();
  const q = usePlanTriage(date, region);
  const ops = usePlanTriageOps(date, region);
  const [deciding, setDeciding] = useState<'accepted' | 'deferred' | null>(null);
  const d = q.data;
  if (!d) return null;
  return (
    <>
      <span className="chip" data-testid={`daily-plan-triage-${region}`}>{t(`dpTriage.${d.triage_state ?? 'pending'}`)}</span>
      {d.claimed_by?.display_name && <span className="chip" data-testid={`daily-plan-claimed-${region}`}>{t('dpTriage.claimed_by', { name: d.claimed_by.display_name })}</span>}
      {d.can_triage && <>
        {d.claimed_by
          ? <button type="button" className="btn px-2 py-1 text-xs" data-testid={`daily-plan-release-${region}`} onClick={() => ops.release.mutate()}>{t('dpTriage.release')}</button>
          : <button type="button" className="btn px-2 py-1 text-xs" data-testid={`daily-plan-claim-${region}`} onClick={() => ops.claim.mutate()}>{t('dpTriage.claim')}</button>}
        <button type="button" className="btn px-2 py-1 text-xs" data-testid={`daily-plan-accept-${region}`} onClick={() => setDeciding('accepted')}>{t('dpTriage.accept')}</button>
        <button type="button" className="btn px-2 py-1 text-xs" data-testid={`daily-plan-defer-${region}`} onClick={() => setDeciding('deferred')}>{t('dpTriage.defer')}</button>
      </>}
      {deciding && (
        <FormDialog open onClose={() => setDeciding(null)} testid="daily-plan-triage-dialog" title={t('dpTriage.title', { region: name, date })} submitLabel={t(deciding === 'accepted' ? 'dpTriage.accept' : 'dpTriage.defer')}
          busy={ops.decide.isPending} error={ops.decide.isError ? errText(ops.decide.error, t) : null}
          onSubmit={(note) => ops.decide.mutate({ state: deciding, note }, { onSuccess: () => setDeciding(null) })} />
      )}
    </>
  );
}
