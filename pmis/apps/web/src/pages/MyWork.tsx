import { LayoutPanel, type ViewOption } from '@/components/LayoutPanel';
import { AlertTriangle, BarChart3, CalendarDays, Check, Clock, Columns3, HandMetal, Images, Inbox, List, Pencil, Rss } from 'lucide-react';
import { ScreenSettingsLink } from '@/components/ScreenSettingsLink';
import { Fragment, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useSearchParams } from 'react-router-dom';
import { downloadFile } from '@/api/client';
import { useTimeTrackingSettings } from '@/api/timeTracking';
import { useMe, useMyTasks } from '@/api/hooks';
import type { TaskSummary } from '@/api/types';
import { Holders } from '@/components/HolderChip';
import { MyWorkBulk } from '@/components/MyWorkBulk';
import { MyDayStrip } from '@/components/MyDayStrip';
import { MyWorkCalendar } from '@/components/MyWorkCalendar';
import { CalendarGrid } from '@/components/CalendarGrid';
import { ChartView, type ChartKind } from '@/components/ChartView';
import { useRememberedView } from '@/lib/viewPreference';
import type { MeasureSlice } from '@/lib/viewAnalytics';
import { PersonTag } from '@/components/PersonTag';
import { TaskDrawer } from '@/components/TaskDrawer';
import { BallSince, ExternalParty, SlaOverrun, StaleBadge } from '@/components/TaskTiming';
import { TasksBoard } from '@/components/TasksBoard';
import { SavedViews } from '@/components/SavedViews';
import { GroupSummary, type SummarySegment } from '@/components/GroupSummary';
import { UnifiedFilter } from '@/components/UnifiedFilter';
import { ColumnMenu, Empty, HeaderRow, pin, rowPad, totalWidth, tracks, Trunc, useTablePrefs, type TableApi } from '@/components/TableKit';
import { displayAttrs, PastedChip, ROWNO_COL, RowNo, SearchBox, TableCount, TableToolbar } from '@/components/TableStandard';
import { ExportMenu } from '@/components/RecordTools';
import { decodeFilter, encodeFilter, type FilterTree } from '@/api/views';
import type { ColDef } from '@/lib/tablePrefs';

const SLA_CHIP: Record<string, string> = { green: 'bg-doneBg text-doneInk', amber: 'bg-waitBg text-waitInk', red: 'bg-lateBg text-lateInk', none: 'bg-lockBg text-lockInk' };

/** The card is a button: Enter or click opens the task drawer straight away (plan E1); the drawer returns focus to the card. */
export function TaskCard({ task, onOpen }: { task: TaskSummary; onOpen?: (id: string) => void }) {
  const { t, i18n } = useTranslation();
  const name = i18n.language === 'ar' && task.name_ar ? task.name_ar : task.name_en;
  const claimed = task.ball_in_court?.claimed_by;
  return (
    <li data-kbrow className="cursor-pointer rounded-md border border-line bg-card p-3 hover:bg-hover" data-testid={`task-card-${task.id}`} onClick={(e) => { if (!(e.target as HTMLElement).closest('button,a')) onOpen?.(task.id); }}>
      <div><button type="button" className="sr-only" data-testid={`task-card-open-${task.id}`} onClick={() => onOpen?.(task.id)}>{task.site_code} {task.task_code}</button><b className="mono">{task.site_code}</b> {task.task_code} · {name}</div>
      <div className="mt-1 flex flex-wrap items-center gap-2 text-sm text-mute">
        {task.sla?.colour && <span className={`chip ${SLA_CHIP[task.sla.colour]}`}>{t('approvals.sla')} {task.sla.elapsed_wd ?? '–'}/{task.sla.max_wd ?? '–'} {t('approvals.wd')}</span>}
        <SlaOverrun task={task} />
        {claimed ? <PersonTag name={claimed.display_name} employeeId={claimed.employee_id} />
          : <Holders holders={task.ball_in_court?.holders ?? []} />}
        <ExternalParty task={task} /><BallSince task={task} /><StaleBadge task={task} />
      </div>
      {task.last_return_note && <div className="mt-1 text-sm text-lateInk">{t('approvals.returned_note', { note: task.last_return_note })}</div>}
    </li>
  );
}

// W8: My Work as a table like the Site Master lists: #, Site ID, Task, SLA, Ball in court, Since, grouped under the three buckets
const DEFS: ColDef[] = [ROWNO_COL, { id: 'site', w: 110, min: 80, pinned: true }, { id: 'task', w: 300, min: 140 }, { id: 'sla', w: 220, min: 120 }, { id: 'ball', w: 220, min: 120 }, { id: 'since', w: 200, min: 120 }];
const LABEL: Record<string, string> = { rowno: 'tstd.rowno', site: 'sites.code', task: 'grid.task', sla: 'grid.sla', ball: 'grid.ball', since: 'tstd.since' };
const SLA_KEYS = ['red', 'amber', 'green', 'none'] as const;
const SLA_TONE: Record<string, string> = { red: 'bg-lateInk', amber: 'bg-waitInk', green: 'bg-doneInk', none: 'bg-lockInk' };
const slaOf = (x: TaskSummary): string => (x.sla?.colour && SLA_KEYS.includes(x.sla.colour as (typeof SLA_KEYS)[number]) ? x.sla.colour : 'none');
const BUCKETS = [['late', AlertTriangle], ['do_now', Pencil], ['waiting', Clock], ['pool', HandMetal]] as const;

function Row({ task, n, tbl, onOpen, checked, onCheck }: { task: TaskSummary; n: number; tbl: TableApi; onOpen: (id: string) => void; checked: boolean; onCheck: () => void }) {
  const { t, i18n } = useTranslation();
  const name = i18n.language === 'ar' && task.name_ar ? task.name_ar : task.name_en;
  const claimed = task.ball_in_court?.claimed_by;
  const cell = (id: string): ReactNode => {
    switch (id) {
      case 'rowno': return <span className="flex items-center gap-1"><input type="checkbox" aria-label={`${task.site_code} ${task.task_code}`} data-testid={`mywork-check-${task.id}`} checked={checked} onChange={onCheck} /><RowNo n={n} /></span>;
      case 'site': return <b className="mono">{task.site_code}</b>;
      case 'task': return <span className="block min-w-0"><button type="button" className="flex w-full min-w-0 items-center gap-1 text-start" data-testid={`task-card-open-${task.id}`} onClick={() => onOpen(task.id)}><span className="mono shrink-0 font-semibold">{task.task_code}</span><Trunc text={name} /></button>
        {task.last_return_note && <span className="block truncate text-xs text-lateInk">{t('approvals.returned_note', { note: task.last_return_note })}</span>}</span>;
      case 'sla': return <span className="flex flex-wrap items-center gap-1">{task.sla?.colour ? <span className={`chip ${SLA_CHIP[task.sla.colour]}`}>{task.sla.elapsed_wd ?? '–'}/{task.sla.max_wd ?? '–'} {t('approvals.wd')}</span> : <Empty />}<SlaOverrun task={task} /></span>;
      case 'ball': return <span className="flex flex-wrap items-center gap-1">{claimed ? <PersonTag name={claimed.display_name} employeeId={claimed.employee_id} /> : <Holders holders={task.ball_in_court?.holders ?? []} />}<ExternalParty task={task} /></span>;
      default: return <span className="flex flex-wrap items-center gap-1"><BallSince task={task} /><StaleBadge task={task} /></span>;
    }
  };
  return (
    <div role="listitem" data-testid={`task-card-${task.id}`} data-zebra={n % 2 === 0 ? '1' : '0'} className={`gx-row grid cursor-pointer items-center border-b border-line text-sm ${rowPad(tbl.density)}`}
      style={{ gridTemplateColumns: tracks(tbl.cols, false), minWidth: totalWidth(tbl.cols, false) }} onClick={(e) => { if (!(e.target as HTMLElement).closest('button,a,input,label')) onOpen(task.id); }}>
      {tbl.cols.map((c) => { const p = pin(c, false, tbl.cols); return <div key={c.id} data-col={c.id} className={`min-w-0 px-2 ${p.className}`} style={p.style}>{cell(c.id)}</div>; })}
    </div>
  );
}

/** DAY1-30: the layouts of My Work, the register View menu's shared ones that fit tasks (the register-only ones, wide table, map, pivot, risk matrix, timeline, need fields a task does not have). */
export const MY_WORK_LAYOUTS = ['list', 'board', 'gallery', 'feed', 'calendar', 'chart'] as const;
export type MyWorkLayout = (typeof MY_WORK_LAYOUTS)[number];
const isMyWorkLayout = (l: string): l is MyWorkLayout => (MY_WORK_LAYOUTS as readonly string[]).includes(l);
type FlatRow = { x: TaskSummary; bucket: (typeof BUCKETS)[number][0] };
const GALLERY_COLS: Record<string, string> = { sm: 'grid-cols-1 sm:grid-cols-3 lg:grid-cols-5', md: 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3', lg: 'grid-cols-1 lg:grid-cols-2' };

/** Gallery (a grid of task cards, sized by the Layout panel's card size) and feed (one card per line) share the TaskCard of the list's old design. */
export function MyWorkCards({ rows, onOpen, size, feed }: { rows: FlatRow[]; onOpen: (id: string) => void; size: string; feed?: boolean }) {
  const { t } = useTranslation();
  if (!rows.length) return <p className="card p-6 text-center text-mute" data-testid={feed ? 'my-work-feed-empty' : 'my-work-gallery-empty'}>{t('myWork.empty_title')}</p>;
  return (
    <ul className={feed ? 'space-y-2' : `grid gap-2 ${GALLERY_COLS[size] ?? GALLERY_COLS.md}`} data-testid={feed ? 'my-work-feed' : 'my-work-gallery'}>
      {rows.map((r) => <TaskCard key={r.x.id} task={r.x} onOpen={onOpen} />)}
    </ul>
  );
}

/** The chart layout: my tasks counted by bucket or by SLA colour, as bars or a ring (the shared ChartView; the numbers are also listed as text). */
export function MyWorkChart({ rows, by, kind }: { rows: FlatRow[]; by: 'bucket' | 'sla'; kind: ChartKind }) {
  const { t } = useTranslation();
  const keys: readonly string[] = by === 'bucket' ? BUCKETS.map(([k]) => k) : SLA_KEYS;
  const slices: MeasureSlice[] = keys.map((k) => ({ key: k, label: by === 'bucket' ? t(`myWork.${k}`) : t(`gsum.sla_${k}`), value: rows.filter((r) => (by === 'bucket' ? r.bucket === k : slaOf(r.x) === k)).length }));
  return <div className="card p-3" data-testid="my-work-chart-card"><ChartView testid="my-work-chart" slices={slices} kind={kind} label={t(by === 'bucket' ? 'myWork.chart_by_bucket' : 'myWork.chart_by_sla')} /></div>;
}

const BOARD_EMPTY = { mine: '' };
const LIST_EMPTY = { q: '' };

export function MyWork() {
  const { t, i18n } = useTranslation();
  const me = useMe(true);
  const timeOn = useTimeTrackingSettings().enabled;
  const [open, setOpen] = useState<string | null>(null);
  const [pick, setPick] = useState<Set<string>>(new Set());
  const flip = (id: string) => setPick((c) => { const x = new Set(c); if (x.has(id)) x.delete(id); else x.add(id); return x; });
  // F5 (0.15.32): List (the three buckets) or Board (the tasks board by approval state); the layout, the "mine" switch and the F3 tree live in the URL
  const [sp, setSp] = useSearchParams();
  const layoutRaw = sp.get('layout') ?? '';
  const layout: MyWorkLayout = isMyWorkLayout(layoutRaw) ? layoutRaw : 'list';
  const board = layout === 'board';
  // DAY1-30: gallery, feed, calendar and chart share the board's toolbar and read the same three buckets
  const flat = layout !== 'list' && layout !== 'board';
  const chartBy = sp.get('chx') === 'sla' ? 'sla' : 'bucket';
  const chartKind: ChartKind = sp.get('chk') === 'pie' ? 'pie' : 'bar';
  const mine = sp.get('mine') === 'true';
  const adv = sp.get('adv') ?? '';
  // Item 9: the segment of the group summary bars that filters every group (kept in the URL, like the other filters of the screen)
  const slaPick = SLA_KEYS.find((k) => k === sp.get('sla')) ?? null;
  const advTree = decodeFilter(adv);
  // W8: the search (one word, or a pasted list of Site IDs) goes to the server with the + Filter tree; the counts come back from it
  const q = sp.get('q') ?? '';
  const setParams = (kv: Record<string, string>) => setSp((prev) => { const n = new URLSearchParams(prev); for (const [k, v] of Object.entries(kv)) { if (v) n.set(k, v); else n.delete(k); } return n; }, { replace: true });
  const f = { q, filter: adv || undefined };
  const late = useMyTasks('late', f), doNow = useMyTasks('do_now', f), waiting = useMyTasks('waiting', f), pool = useMyTasks('pool', f);
  const qs = { late, do_now: doNow, waiting, pool } as const;
  const total = [late, doNow, waiting, pool].reduce((n, x) => n + (x.data?.items.length ?? 0), 0);
  const screenTotal = [late, doNow, waiting, pool].reduce((n, x) => n + (x.data?.counts?.total ?? x.data?.items.length ?? 0), 0);
  const filtered = [late, doNow, waiting, pool].reduce((n, x) => n + (x.data?.counts?.filtered ?? x.data?.items.length ?? 0), 0);
  const loaded = [late, doNow, waiting, pool].every((x) => x.isSuccess);
  const active = !!(q.trim() || adv);
  const tbl = useTablePrefs('my-work', DEFS);
  const label = (id: string) => t(LABEL[id] ?? id);
  const clearAll = () => setParams({ q: '', adv: '' });
  const myViews: ViewOption[] = [
    { id: 'list', label: t('board.list'), hint: t('view.mywork_list_hint'), icon: <List size={14} />, testid: 'my-work-layout-list' },
    { id: 'board', label: t('board.board'), hint: t('view.mywork_board_hint'), icon: <Columns3 size={14} />, testid: 'my-work-layout-board' },
    { id: 'gallery', label: t('view.gallery'), hint: t('view.mywork_gallery_hint'), icon: <Images size={14} />, testid: 'my-work-layout-gallery' },
    { id: 'feed', label: t('view.feed'), hint: t('view.mywork_feed_hint'), icon: <Rss size={14} />, testid: 'my-work-layout-feed' },
    { id: 'calendar', label: t('calview.title'), hint: t('view.mywork_calendar_hint'), icon: <CalendarDays size={14} />, testid: 'my-work-layout-calendar' },
    { id: 'chart', label: t('chartv.title'), hint: t('view.mywork_chart_hint'), icon: <BarChart3 size={14} />, testid: 'my-work-layout-chart' },
  ];
  const remember = useRememberedView('my-work', sp.has('layout'), isMyWorkLayout, (l) => setParams({ layout: l === 'list' ? '' : l }));
  const pickView = (id: string) => { setParams({ layout: id === 'list' ? '' : id }); remember(id === 'list' ? '' : id); };
  // the rows of the flat layouts: every task of the three buckets, narrowed by the SLA segment like the list
  const flatRows: FlatRow[] = flat ? BUCKETS.flatMap(([k]) => (qs[k].data?.items ?? []).filter((x) => !slaPick || slaOf(x) === slaPick).map((x) => ({ x, bucket: k }))) : [];
  // V7: one Layout panel for My Work, as on every screen — the list/board switcher and, while the list is on, the Display options
  const switcher = <LayoutPanel testid="my-work-view" views={{ value: layout, options: myViews, onChange: pickView }}
    options={layout === 'chart' ? (
      <>
        <label className="flex items-center gap-2 text-sm"><span className="text-mute">{t('chartv.axis')}</span>
          <select className="input w-auto py-1" data-testid="my-work-chart-axis" value={chartBy} onChange={(e) => setParams({ chx: e.target.value === 'bucket' ? '' : e.target.value })}>
            <option value="bucket">{t('approvals.bucket')}</option><option value="sla">{t('approvals.sla')}</option>
          </select>
        </label>
        <label className="flex items-center gap-2 text-sm"><span className="text-mute">{t('chartv.kind')}</span>
          <select className="input w-auto py-1" data-testid="my-work-chart-kind" value={chartKind} onChange={(e) => setParams({ chk: e.target.value === 'bar' ? '' : e.target.value })}>
            <option value="bar">{t('chartv.bar')}</option><option value="pie">{t('chartv.pie')}</option>
          </select>
        </label>
      </>
    ) : undefined}
    cards={layout === 'gallery' ? { value: tbl.display.card, onChange: (v) => tbl.setDisplay({ card: v }) } : undefined}
    table={layout === 'list' ? tbl : undefined} grouped />;
  const switcher = <LayoutPanel testid="my-work-view" views={{ value: board ? 'board' : 'list', options: myViews, onChange: (id) => setParams({ layout: id === 'board' ? 'board' : '' }) }} table={board ? undefined : tbl} grouped />;
  const everyTask = [late, doNow, waiting, pool].flatMap((x) => x.data?.items ?? []);
  const pickedTasks = everyTask.filter((x) => pick.has(x.id));
  let n = 0;
  return (
    <div className="space-y-4" data-testid="page-my-work">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h1 className="text-2xl font-bold">{t('myWork.title')}</h1>
          <p className="text-mute">{t('myWork.hello', { name: me.data?.user.display_name.split(' ')[0] ?? '' })}</p>
        </div>
        <span className="ms-auto"><ScreenSettingsLink screen="my_work" /></span>
        {timeOn && <Link to="/my-work/timesheet" data-testid="my-work-go-timesheet" className="btn">{t('tt.title')}</Link>}
        <button type="button" className="btn" data-testid="my-work-ics" onClick={() => { void downloadFile('/me/tasks.ics').catch(() => undefined); }}><CalendarDays size={16} />{t('myWork.ics')}</button>
        <Link to="/approvals" data-testid="my-work-go-approvals" className="btn btn-accent"><Inbox size={16} />{t('myWork.go_approvals')}<span className="chip bg-card text-ink">{doNow.data?.items.length ?? 0}</span></Link>
      </div>
      <MyDayStrip />
      <MyWorkCalendar late={late.data?.items ?? []} doNow={doNow.data?.items ?? []} onOpen={setOpen} />
      {board || flat ? (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2" data-testid="tasks-board-toolbar">
            <SavedViews screen="tasks-board" value={{ mine: mine ? 'true' : '', ...(advTree ? { advanced: advTree } : {}) }} empty={BOARD_EMPTY}
              onApply={(v) => setParams({ mine: String((v as Record<string, unknown>).mine ?? ''), adv: encodeFilter((v as { advanced?: FilterTree }).advanced) })} />
            <UnifiedFilter screen="tasks-board" value={advTree} onChange={(tree) => setParams({ adv: encodeFilter(tree) })} onClearAll={() => setParams({ adv: '', mine: '' })}
              extras={[{ key: 'mine', label: t('board.mine'), group: 'work', kind: 'bool', value: mine ? '1' : '', set: (v) => setParams({ mine: v ? 'true' : '' }) }]} />
            <span className="ms-auto">{switcher}</span>
          </div>
          {board && <TasksBoard query={{ filter: adv || undefined, mine: mine || undefined }} />}
          {layout === 'gallery' && <MyWorkCards rows={flatRows} onOpen={setOpen} size={tbl.display.card} />}
          {layout === 'feed' && <MyWorkCards rows={flatRows} onOpen={setOpen} size="md" feed />}
          {layout === 'calendar' && (
            <div className="card p-3" data-testid="my-work-calendar-layout">
              <CalendarGrid testid="my-work-cal-layout" onOpen={setOpen}
                items={flatRows.map(({ x, bucket }) => ({ id: x.id, label: `${x.site_code} ${(i18n.language === 'ar' && x.name_ar) || x.name_en}`, date: x.sla?.due_date ?? x.planned_date ?? '', late: bucket === 'late' }))} />
            </div>
          )}
          {layout === 'chart' && <MyWorkChart rows={BUCKETS.flatMap(([k]) => (qs[k].data?.items ?? []).filter((x) => !slaPick || slaOf(x) === slaPick).map((x) => ({ x, bucket: k })))} by={chartBy} kind={chartKind} />}
          {flat && <TaskDrawer taskId={open} onClose={() => setOpen(null)} />}
        </div>
      ) : (<>
      <TableToolbar testid="my-work-toolbar"
        views={<SavedViews screen="my-work" value={{ q, ...(advTree ? { advanced: advTree } : {}) }} empty={LIST_EMPTY} table={tbl}
          onApply={(v) => setParams({ q: String((v as Record<string, unknown>).q ?? ''), adv: encodeFilter((v as { advanced?: FilterTree }).advanced) })} />}
        search={<SearchBox testid="my-work-search" value={q} onChange={(v) => setParams({ q: v })} />}
        filter={<UnifiedFilter screen="tasks-board" value={advTree} onChange={(tree) => setParams({ adv: encodeFilter(tree) })} onClearAll={clearAll} />}
        extra={<PastedChip search={late.data?.search ?? doNow.data?.search ?? waiting.data?.search} />}
        count={<TableCount testid="my-work-count" noun="tasks" total={screenTotal} filtered={filtered} active={active} onClear={clearAll} />}
        columns={<ColumnMenu density={false} api={tbl} label={label} />}
        layout={switcher}
        exporter={<ExportMenu testid="my-work-export-menu" csv={{ testid: 'my-work-export', name: 'my-work', head: ['#', t('approvals.bucket'), label('site'), t('grid.code'), label('task'), label('sla')],
          rows: () => { let i = 0; return BUCKETS.flatMap(([k]) => (qs[k].data?.items ?? []).map((x) => [++i, t(`myWork.${k}`), x.site_code, x.task_code, (i18n.language === 'ar' && x.name_ar) || x.name_en, x.sla?.colour ?? ''])); } }} />} />
      {pickedTasks.length > 0 && <MyWorkBulk picked={pickedTasks} onDone={() => setPick(new Set())} />}
      <div className="card gx relative overflow-auto" {...displayAttrs(tbl.display)} data-testid="my-work-table">
        <div className="sticky top-0 z-20"><HeaderRow api={tbl} label={label} testid="my-work-head" /></div>
        <div style={{ minWidth: totalWidth(tbl.cols, false) }}>
          {BUCKETS.map(([id, Icon]) => {
            const all = qs[id].data?.items ?? [];
            const items = slaPick ? all.filter((x) => slaOf(x) === slaPick) : all;
            const segments: SummarySegment[] = SLA_KEYS.map((k) => ({ key: k, label: t(`gsum.sla_${k}`), count: all.filter((x) => slaOf(x) === k).length, tone: SLA_TONE[k] }));
            return (
              <Fragment key={id}>
                <section data-testid={`my-work-bucket-${id}`} aria-label={t(`myWork.${id}`)}>
                  <h2 className="flex items-center gap-2 border-b border-line bg-card2 px-3 py-2 text-sm font-bold"><input type="checkbox" aria-label={t('mywork_bulk.select_group', { group: t(`myWork.${id}`) })} data-testid={`mywork-select-${id}`} checked={items.length > 0 && items.every((x) => pick.has(x.id))} onChange={() => setPick((c) => { const x = new Set(c); const all = items.every((y) => x.has(y.id)); for (const y of items) { if (all) x.delete(y.id); else x.add(y.id); } return x; })} /><Icon size={16} />{t(`myWork.${id}`)}
                    <span className="chip border border-line" data-testid={`my-work-count-${id}`}>{slaPick ? items.length : (qs[id].data?.counts?.filtered ?? items.length)}</span>
                    <GroupSummary testid={`my-work-summary-${id}`} group={t(`myWork.${id}`)} segments={segments} active={slaPick} onPick={(k) => setParams({ sla: k ?? '' })} show={tbl.display.groupbar} /></h2>
                  {items.length ? <div role="list">{items.map((x) => <Row key={x.id} task={x} n={++n} tbl={tbl} onOpen={setOpen} checked={pick.has(x.id)} onCheck={() => flip(x.id)} />)}</div> : <p className="p-3 text-center text-sm text-mute">{t('myWork.nothing')}</p>}
                </section>
              </Fragment>
            );
          })}
        </div>
      </div>
      <TaskDrawer taskId={open} onClose={() => setOpen(null)} />
      {loaded && total === 0 && !active && (
        <div className="card p-10 text-center" data-testid="my-work-empty"><Check className="mx-auto" /><h2 className="font-bold">{t('myWork.empty_title')}</h2><p className="text-mute">{t('myWork.empty_body')}</p></div>
      )}
      </>)}
    </div>
  );
}
