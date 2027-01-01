import { LayoutPanel, type ViewOption } from '@/components/LayoutPanel';
import { AlertTriangle, CalendarDays, Check, Clock, Columns3, HandMetal, Inbox, List, Pencil } from 'lucide-react';
import { ScreenSettingsLink } from '@/components/ScreenSettingsLink';
import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useSearchParams } from 'react-router-dom';
import { downloadFile } from '@/api/client';
import { useTimeTrackingSettings } from '@/api/timeTracking';
import { useMe, useMyTasks } from '@/api/hooks';
import { useQueries } from '@tanstack/react-query';
import { methodologyKeys, type AgileBoard } from '@/api/methodology';
import { api } from '@/api/client';
import { usePmoPortfolioRollup } from '@/api/pmo';
import type { TaskSummary } from '@/api/types';
import { Holders } from '@/components/HolderChip';
import { MyWorkBulk } from '@/components/MyWorkBulk';
import { MyDayStrip } from '@/components/MyDayStrip';
import { MyWorkCalendar } from '@/components/MyWorkCalendar';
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
import { mobileDebounceMs, useDebouncedValue } from '@/lib/mobilePerf';

const SLA_CHIP: Record<string, string> = { green: 'bg-doneBg text-doneInk', amber: 'bg-waitBg text-waitInk', red: 'bg-lateBg text-lateInk', none: 'bg-lockBg text-lockInk' };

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
  const board = sp.get('layout') === 'board';
  const mine = sp.get('mine') === 'true';
  const adv = sp.get('adv') ?? '';
  // Item 9: the segment of the group summary bars that filters every group (kept in the URL, like the other filters of the screen)
  const slaPick = SLA_KEYS.find((k) => k === sp.get('sla')) ?? null;
  const advTree = decodeFilter(adv);
  // W8: the search (one word, or a pasted list of Site IDs) goes to the server with the + Filter tree; the counts come back from it
  const q = sp.get('q') ?? '';
  const setParams = (kv: Record<string, string>) => setSp((prev) => { const n = new URLSearchParams(prev); for (const [k, v] of Object.entries(kv)) { if (v) n.set(k, v); else n.delete(k); } return n; }, { replace: true });
  // Connect Mobile perf: search typing is debounced (longer on a slow connection) so only the
  // settled term reaches the server; the superseded request aborts via its query signal.
  const [searchText, setSearchText] = useState(q);
  const debouncedSearch = useDebouncedValue(searchText, mobileDebounceMs('search'));
  const committedSearch = useRef(q);
  useEffect(() => {
    if (debouncedSearch === committedSearch.current) return;
    committedSearch.current = debouncedSearch;
    setParams({ q: debouncedSearch });
    // setParams is recreated per render; the committed ref is the guard against loops.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- setParams is recreated per render; the committed-search ref guards against loops
  }, [debouncedSearch]);
  useEffect(() => {
    // A search arriving from outside typing (saved view, link, clear) wins over the local text.
    if (q !== committedSearch.current) { committedSearch.current = q; setSearchText(q); }
  }, [q]);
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
  const clearAll = () => { committedSearch.current = ''; setSearchText(''); setParams({ q: '', adv: '' }); };
  const myViews: ViewOption[] = [
    { id: 'list', label: t('board.list'), hint: t('view.mywork_list_hint'), icon: <List size={14} />, testid: 'my-work-layout-list' },
    { id: 'board', label: t('board.board'), hint: t('view.mywork_board_hint'), icon: <Columns3 size={14} />, testid: 'my-work-layout-board' },
  ];
  // V7: one Layout panel for My Work, as on every screen — the list/board switcher and, while the list is on, the Display options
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
      <MyAgileItems userId={me.data?.user.id} />
      <MyWorkCalendar late={late.data?.items ?? []} doNow={doNow.data?.items ?? []} onOpen={setOpen} />
      {board ? (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2" data-testid="tasks-board-toolbar">
            <SavedViews screen="tasks-board" value={{ mine: mine ? 'true' : '', ...(advTree ? { advanced: advTree } : {}) }} empty={BOARD_EMPTY}
              onApply={(v) => setParams({ mine: String((v as Record<string, unknown>).mine ?? ''), adv: encodeFilter((v as { advanced?: FilterTree }).advanced) })} />
            <UnifiedFilter screen="tasks-board" value={advTree} onChange={(tree) => setParams({ adv: encodeFilter(tree) })} onClearAll={() => setParams({ adv: '', mine: '' })}
              extras={[{ key: 'mine', label: t('board.mine'), group: 'work', kind: 'bool', value: mine ? '1' : '', set: (v) => setParams({ mine: v ? 'true' : '' }) }]} />
            <span className="ms-auto">{switcher}</span>
          </div>
          <TasksBoard query={{ filter: adv || undefined, mine: mine || undefined }} />
        </div>
      ) : (<>
      <TableToolbar testid="my-work-toolbar"
        views={<SavedViews screen="my-work" value={{ q, ...(advTree ? { advanced: advTree } : {}) }} empty={LIST_EMPTY} table={tbl}
          onApply={(v) => setParams({ q: String((v as Record<string, unknown>).q ?? ''), adv: encodeFilter((v as { advanced?: FilterTree }).advanced) })} />}
        search={<SearchBox testid="my-work-search" value={searchText} onChange={setSearchText} />}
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

/** DOM-35: the caller's open agile work items across the projects of the
 * portfolio rollup, read from each project's real agile board and linked
 * back to that project's delivery page. */
function MyAgileItems({ userId }: { userId: string | undefined }) {
  const { t } = useTranslation();
  const rollup = usePmoPortfolioRollup(!!userId);
  const projects = (rollup.data?.projects ?? []).filter((p) => p.project);
  const boards = useQueries({
    queries: projects.map((p) => ({
      queryKey: methodologyKeys.board(p.project!.id),
      queryFn: () => api.get<AgileBoard>(`/projects/${p.project!.id}/agile/board`),
      enabled: !!userId,
    })),
  });
  const mine = projects.flatMap((p, i) =>
    (boards[i]?.data?.items ?? [])
      .filter((item) => item.assignee_id === userId && item.status !== 'done')
      .map((item) => ({ project: p.project!, item })));
  const loading = rollup.isLoading || boards.some((b) => b.isLoading);
  return (
    <section className="card space-y-2 p-4" data-testid="my-work-agile">
      <h2 className="font-bold">{t('myWork.agile_title')}</h2>
      {loading && <p className="text-sm text-mute" data-testid="my-work-agile-loading">{t('myWork.agile_loading')}</p>}
      {!loading && mine.length === 0 && (
        <p className="text-sm text-mute" data-testid="my-work-agile-empty">{t('myWork.agile_empty')}</p>
      )}
      {mine.length > 0 && (
        <ul className="space-y-1 text-sm">
          {mine.map(({ project, item }) => (
            <li key={item.id} data-testid={`my-work-agile-item-${item.id}`} className="flex flex-wrap items-center gap-2">
              <Link className="text-accent hover:underline" to={`/projects/${project.id}/agile`}>
                {project.code}
              </Link>
              <span className="font-semibold">{item.title}</span>
              <span className="chip">{t(`methodology.status_${item.status}`, { defaultValue: item.status })}</span>
              {item.due_at && <span className="text-xs text-mute">{t('myWork.agile_due', { date: item.due_at.slice(0, 10) })}</span>}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
