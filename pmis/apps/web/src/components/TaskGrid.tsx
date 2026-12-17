import * as Popover from '@radix-ui/react-popover';
import { ChevronDown, ChevronRight, Download, FileText, Lock, Upload, UserX } from 'lucide-react';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ClipboardEvent, type ComponentProps, type KeyboardEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError } from '@/api/client';
import { downloadTemplate, useUploadBatch } from '@/api/registers';
import { useDatePatch } from '@/api/sites';
import type { SiteTasks, TaskSummary } from '@/api/types';
import { taskErrorMessage } from '@/lib/taskErrors';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { registerErrorMessage } from '@/lib/registerErrors';
import type { ColDef } from '@/lib/tablePrefs';
import { Holders } from './HolderChip';
import { OverrideBadge } from './OverrideBadge';
import { MoreMenu } from './PageHeader';
import { EmptyState, NoResults } from './States';
import { FieldHistory } from '@/components/logs/FieldHistory';
import { useExtra } from '@/lib/uiExtras';
import { ActiveChips, BulkBar, ColumnMenu, Empty, HEADER_H, HeaderRow, NotApplicable, pin, QuickFilter, SelectBox, totalWidth, tracks, Trunc, useTablePrefs } from './TableKit';
import { displayAttrs, ROWNO_COL, RowNo, SearchBox, TableCount, TableToolbar, WRAP_EXTRA } from './TableStandard';
import { SavedViews } from './SavedViews';
import { LayoutPanel } from './LayoutPanel';
import { UnifiedFilter } from './UnifiedFilter';
import { decodeFilter, encodeFilter, type FilterTree } from '@/api/views';
import { parseTsv, toTsv } from '@/lib/rangeClip';
import { fmtDate } from '@/lib/time';
import { useToast } from './Toast';
import { useVirtual } from './useVirtual';
import { BallSince, ExternalParty, SlaOverrun, StaleBadge, TIMING_SORTS, ballHolders, sortByTiming, type TimingSort } from './TaskTiming';

const ROWS = { comfortable: 56, normal: 48, compact: 40 } as const;
const DATE_FIELD = { plan: 'planned_date', actual: 'actual_date' } as const;
type DateCol = keyof typeof DATE_FIELD;
// Column ids double as the saved-preference keys; `code` is the pinned identity column.
// W8 item 3: the list of the site page, like the Site Master lists: #, Code, Task, Status, Plan, Actual, SLA (due and state), Ball in court,
// Documents (missing), Last update; the template buttons stay as the last column.
const DEFS: ColDef[] = [
  ROWNO_COL, { id: 'code', w: 72, min: 56, pinned: true }, { id: 'task', w: 240, min: 120 }, { id: 'status', w: 140, min: 90 }, { id: 'plan', w: 120, min: 100 }, { id: 'actual', w: 120, min: 100 },
  { id: 'sla', w: 190, min: 90 }, { id: 'ball', w: 200, min: 100 }, { id: 'docs', w: 110, min: 64 }, { id: 'updated', w: 110, min: 90 }, { id: 'template', w: 100, min: 84 },
];
const LABEL: Record<string, string> = { rowno: 'tstd.rowno', updated: 'tstd.last_update', code: 'grid.code', task: 'grid.task', ball: 'grid.ball', plan: 'grid.plan', actual: 'grid.actual', sla: 'grid.sla', status: 'grid.status', docs: 'grid.docs', template: 'grid.template' };
const QUICK = {
  late: (x: TaskSummary) => x.sla?.colour === 'red', docs: (x: TaskSummary) => !!x.slots_required && (x.slots_filled ?? 0) < x.slots_required,
  // F2 (0.15.30): near the SLA limit (amber) and stale (idle for the stale limit)
  amber: (x: TaskSummary) => x.sla?.colour === 'amber', stale: (x: TaskSummary) => !!x.stale,
} as const;
const TASK_VIEW_EMPTY = { tq: '', tf: '', tb: '', ts: '' };
const QUICK_LABEL: Record<string, string> = { late: 'table.late', docs: 'table.missing_docs', amber: 'timing.filter_amber', stale: 'timing.filter_stale' };
type Quick = keyof typeof QUICK;
export const STATE_TONE: Record<string, string> = { approved: 'bg-doneBg text-doneInk', entry: 'bg-openBg text-openInk', open: 'bg-openBg text-openInk', in_review: 'bg-waitBg text-waitInk', in_approval: 'bg-waitBg text-waitInk', locked: 'bg-lockBg text-lockInk', na: 'bg-lockBg text-lockInk' };
const SLA_TONE: Record<string, string> = { green: 'bg-doneBg text-doneInk', amber: 'bg-waitBg text-waitInk', red: 'bg-lateBg text-lateInk', none: 'bg-lockBg text-lockInk' };
const editable = (t: TaskSummary) => t.state === 'entry' || t.state === 'open';
const isIso = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));

type Row = { kind: 'stage'; code: string; name: string; done: number; total: number } | { kind: 'task'; task: TaskSummary };

function WhyLocked({ task }: { task: TaskSummary }) {
  const { t } = useTranslation();
  return (
    <Popover.Root>
      <Popover.Trigger asChild><button type="button" className="btn px-2 py-0.5 text-xs" data-testid={`why-locked-${task.id}`}><Lock size={12} />{t('grid.why_locked')}</button></Popover.Trigger>
      <Popover.Portal>
        <Popover.Content sideOffset={6} className="card z-50 w-72 p-3 text-sm" data-testid="why-locked-card">
          <b>{t('grid.locked_title')}</b>
          {task.lock_reasons?.length ? <ul className="mt-1 list-disc ps-4">{task.lock_reasons.map((r, i) => <li key={i}>{r.message}</li>)}</ul> : <p className="text-mute">{t('grid.locked_none')}</p>}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

function TemplateButtons({ task }: { task: TaskSummary }) {
  const { t } = useTranslation();
  const toast = useToast();
  const nav = useNavigate();
  const file = useRef<HTMLInputElement>(null);
  const upload = useUploadBatch();
  const fail = (e: unknown) => toast(e instanceof ApiError && (e.code === 'template_rejected' || e.status === 413) ? registerErrorMessage(t, e) : t('errors.generic'), 'err');
  const down = () => downloadTemplate(task.template_id ?? '', { taskId: task.id }).then((n) => toast(t('grid.downloaded', { name: n })), fail);
  const up = (f?: File) => {
    if (!f) return;
    // the file is staged at once; a batch of a register opens its review (the Entry then L2 flow decides the rows)
    upload.mutate({ file: f, template_id: task.template_id ?? '', task_id: task.id }, {
      onSuccess: (b) => { toast(t('grid.uploaded')); if (b.register_key) nav(`/registers/${b.register_key}/batches/${b.id}`); },
      onError: fail,
    });
  };
  return (
    <span className="flex gap-1">
      <button type="button" className="btn px-2" disabled={!task.template_id} aria-label={t('grid.template_download', { code: task.task_code })} data-testid={`task-template-download-${task.id}`} onClick={() => void down()}><Download size={14} /></button>
      <button type="button" className="btn px-2" disabled={!task.template_id} aria-label={t('grid.template_upload', { code: task.task_code })} data-testid={`task-template-upload-${task.id}`} onClick={() => file.current?.click()}><Upload size={14} /></button>
      <input ref={file} type="file" accept=".xlsx" hidden data-testid={`task-template-file-${task.id}`} onChange={(e) => { up(e.target.files?.[0]); e.target.value = ''; }} />
    </span>
  );
}

/** Search of the task list (W8 item 5, on the loaded tasks of the site, which the grid loads whole): one word = contains on code and name; a pasted list = each task code. */
export function taskMatches(x: TaskSummary, q: string, name: string): boolean {
  const tokens = q.split(/[\s,;]+/).map((y) => y.trim()).filter(Boolean);
  if (!tokens.length) return true;
  if (tokens.length > 1) return tokens.some((y) => y.toUpperCase() === x.task_code.toUpperCase());
  const n = tokens[0]!.toLowerCase();
  return x.task_code.toLowerCase().includes(n) || name.toLowerCase().includes(n) || x.name_en.toLowerCase().includes(n);
}

export function TaskGrid({ siteId, stages, onOpen, selected, onVisible, views, layoutTestid, exporter }: {
  siteId: string; stages: SiteTasks['stages']; onOpen: (id: string) => void; selected?: string | null; onVisible?: (ids: string[]) => void;
  /** W8: the layouts of the site page (List, Timeline) in the unified Layout panel (decision V1), and Export current view, in the shared toolbar */
  views?: ComponentProps<typeof LayoutPanel>['views']; layoutTestid?: string; exporter?: ReactNode;
}) {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const patch = useDatePatch(siteId);
  const [sp, setSp] = useSearchParams();
  const api2 = useTablePrefs('task-grid', DEFS);
  const histOn = useExtra('cell_history');
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [active, setActive] = useState({ row: 0, col: 0 });
  // N-054: the selected rectangle (grid row x keyboard column) for range copy/paste/fill-down, and the written/skipped note of the last write
  const [sel, setSel] = useState<{ a: { r: number; c: number }; b: { r: number; c: number } } | null>(null);
  const [rangeNote, setRangeNote] = useState<{ done: number; skipped: number } | null>(null);
  const [edit, setEdit] = useState<{ id: string; field: DateCol } | null>(null);
  const [draft, setDraft] = useState('');
  const [bad, setBad] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const box = useRef<HTMLDivElement>(null);
  const cancelled = useRef(false); // Esc unmounts the input; its blur must not save
  const ar = i18n.language === 'ar';
  const ROW = ROWS[api2.density] + (api2.display.wrap ? WRAP_EXTRA : 0);
  const hasSel = true;

  // Quick filters work on the loaded tasks of this site (the grid loads them all); the URL keeps them (plan F9).
  const qkey = sp.get('tf') ?? '';
  const quick = qkey.split(',').filter((x): x is Quick => x in QUICK);
  const setQuick = (next: Quick[]) => setSp((p) => { const n = new URLSearchParams(p); if (next.length) n.set('tf', next.join(',')); else n.delete('tf'); return n; }, { replace: true });
  const toggleQuick = (q: Quick) => setQuick(quick.includes(q) ? quick.filter((x) => x !== q) : [...quick, q]);
  // F2: the ball holder filter (tb) and the timing sort inside each stage (ts), kept in the URL like the quick filters
  const holder = sp.get('tb') ?? '';
  const sortKey = (TIMING_SORTS as string[]).includes(sp.get('ts') ?? '') ? (sp.get('ts') as TimingSort) : '';
  const setParam = (k: string, v: string) => setSp((p) => { const n = new URLSearchParams(p); if (v) n.set(k, v); else n.delete(k); return n; }, { replace: true });
  const holderOptions = useMemo(() => {
    const m = new Map<string, string>();
    for (const st of stages) for (const x of st.tasks) for (const h of ballHolders(x)) m.set(h.id, h.label);
    return [...m.entries()].sort((a, b) => a[1].localeCompare(b[1]));
  }, [stages]);
  // W8: the search (tq) and the + Filter tree (tadv, compiled by the server on GET /sites/{id}/tasks) live in the URL like the quick filters
  const tq = sp.get('tq') ?? '';
  const tadv = sp.get('tadv') ?? '';
  const advTree = decodeFilter(tadv);
  const shown = useMemo(() => stages.map((st) => ({ ...st, shown: sortByTiming(st.tasks.filter((x) => quick.every((q) => QUICK[q](x)) && (!holder || ballHolders(x).some((h) => h.id === holder)) && taskMatches(x, tq, (ar && x.name_ar) || x.name_en)), sortKey, (x) => x) })), [stages, qkey, holder, sortKey, tq, ar]); // eslint-disable-line react-hooks/exhaustive-deps
  const totalTasks = stages.reduce((n, st) => n + st.tasks.length, 0);
  const shownTasks = shown.flatMap((st) => st.shown);
  const listKey = shownTasks.map((x) => x.id).join(',');
  const rowNo = useMemo(() => new Map(shownTasks.map((x, i) => [x.id, i + 1])), [listKey]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { onVisible?.(listKey ? listKey.split(',') : []); }, [listKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const rows = useMemo<Row[]>(() => shown.flatMap((s) => {
    if ((quick.length || holder) && !s.shown.length) return [];
    const done = s.tasks.filter((x) => x.state === 'approved').length;
    const head: Row = { kind: 'stage', code: s.code, name: (ar && s.name_ar) || s.name_en, done, total: s.tasks.length };
    return collapsed.has(s.code) ? [head] : [head, ...s.shown.map((task): Row => ({ kind: 'task', task }))];
  }), [shown, collapsed, ar, quick.length, holder]);
  const viewport = Math.max(360, (typeof window === 'undefined' ? 800 : window.innerHeight) - 300);
  const v = useVirtual(rows.length, ROW, viewport);
  const cols = api2.cols, W = totalWidth(cols, hasSel);
  const label = (id: string) => t(LABEL[id]);
  const kcols = ['code', ...cols.map((c) => c.id).filter((c): c is DateCol => c in DATE_FIELD)]; // keyboard columns: the row (opens the drawer), then the visible date columns

  useLayoutEffect(() => { // scroll position is restored when coming back to the site (plan F9)
    const el = box.current, y = Number(sessionStorage.getItem(`sham.scroll.grid.${siteId}`) ?? 0);
    if (el && y) el.scrollTop = y;
  }, [siteId]);
  useEffect(() => { // keep the active row inside the window when moving by keyboard
    const el = box.current;
    if (!el) return;
    const top = active.row * ROW + HEADER_H;
    if (top - HEADER_H < el.scrollTop) el.scrollTop = top - HEADER_H;
    else if (top + ROW > el.scrollTop + viewport) el.scrollTop = top + ROW - viewport;
  }, [active.row, viewport, ROW]);

  const startEdit = (task: TaskSummary, field: DateCol) => { cancelled.current = false; setDraft(task[DATE_FIELD[field]] ?? ''); setBad(false); setEdit({ id: task.id, field }); };
  const stop = () => { setEdit(null); box.current?.focus(); };
  const commit = (task: TaskSummary) => {
    if (!edit || cancelled.current) return;
    const field = DATE_FIELD[edit.field], val = draft.trim();
    if (val && !isIso(val)) { setBad(true); return; }
    if ((val || null) !== (task[field] ?? null)) {
      patch.mutate({ task, patch: { [field]: val || null } }, { onError: (e) => { const m = taskErrorMessage(t, e); if (m) toast(m, 'err'); } });
    }
    stop();
  };
  // N-054: range copy, paste from Excel and fill-down, like the Site Master grid (#798): the same clipboard shape (lib/rangeClip),
  // gated by the same Display option `rangeedit`; every written cell goes through the same one-cell save as the inline editor, and a
  // cell that cannot take it (a stage row, the code column, a locked task, a non-date value) is skipped and counted, never written.
  const rangeEdit = api2.display.rangeedit;
  const rect = sel ? { r0: Math.min(sel.a.r, sel.b.r), r1: Math.max(sel.a.r, sel.b.r), c0: Math.min(sel.a.c, sel.b.c), c1: Math.max(sel.a.c, sel.b.c) } : null;
  const inRect = (r: number, c: number) => !!rect && r >= rect.r0 && r <= rect.r1 && c >= rect.c0 && c <= rect.c1;
  const cellText = (r: number, c: number): string => {
    const row = rows[r];
    if (row?.kind !== 'task') return '';
    const k = kcols[c];
    if (k === 'code') return row.task.task_code;
    return k && k in DATE_FIELD ? (row.task[DATE_FIELD[k as DateCol]] ?? '') : '';
  };
  const writeCell = (r: number, c: number, text: string): boolean => {
    const row = rows[r], k = kcols[c];
    if (row?.kind !== 'task' || !k || !(k in DATE_FIELD) || !editable(row.task)) return false;
    const field = DATE_FIELD[k as DateCol], val = text.trim();
    if (val && !isIso(val)) return false;
    if ((val || null) !== (row.task[field] ?? null)) patch.mutate({ task: row.task, patch: { [field]: val || null } }, { onError: (e) => { const m = taskErrorMessage(t, e); if (m) toast(m, 'err'); } });
    return true;
  };
  const copyRange = (e: ClipboardEvent) => {
    if (!rangeEdit || !rect || edit) return;
    const out: string[][] = [];
    for (let r = rect.r0; r <= rect.r1; r++) { const line: string[] = []; for (let c = rect.c0; c <= rect.c1; c++) line.push(cellText(r, c)); out.push(line); }
    e.clipboardData?.setData('text/plain', toTsv(out));
    e.preventDefault();
  };
  const pasteRange = (e: ClipboardEvent) => {
    if (!rangeEdit || !rect || edit) return;
    const grid = parseTsv(e.clipboardData?.getData('text/plain') ?? '');
    if (!grid.length) return;
    e.preventDefault();
    let done = 0, skipped = 0;
    // one value pasted on a range fills the whole range; a block goes from the top-left cell of the range
    const single = grid.length === 1 && grid[0]!.length === 1;
    const nRows = single ? rect.r1 - rect.r0 + 1 : grid.length;
    const nCols = single ? rect.c1 - rect.c0 + 1 : Math.max(...grid.map((g) => g.length));
    for (let i = 0; i < nRows; i++) for (let j = 0; j < nCols; j++) {
      const r = rect.r0 + i, c = rect.c0 + j;
      if (r >= rows.length || c >= kcols.length) continue;
      const text = single ? grid[0]![0]! : (grid[i]?.[j] ?? '');
      if (writeCell(r, c, text)) done++; else skipped++;
    }
    setRangeNote({ done, skipped });
    if (!single) setSel({ a: { r: rect.r0, c: rect.c0 }, b: { r: Math.min(rows.length - 1, rect.r0 + nRows - 1), c: Math.min(kcols.length - 1, rect.c0 + nCols - 1) } });
  };
  const fillDown = () => {
    if (!rangeEdit || !rect || rect.r1 === rect.r0) return;
    let done = 0, skipped = 0;
    for (let c = rect.c0; c <= rect.c1; c++) { const top = cellText(rect.r0, c); for (let r = rect.r0 + 1; r <= rect.r1; r++) { if (writeCell(r, c, top)) done++; else skipped++; } }
    setRangeNote({ done, skipped });
  };
  const flipPick = (id: string) => setPicked((p) => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const allIds = shownTasks.map((x) => x.id);
  const allPicked = allIds.length > 0 && allIds.every((id) => picked.has(id));
  const pickedTasks = shownTasks.filter((x) => picked.has(x.id));

  const onKey = (e: KeyboardEvent) => {
    if (edit) return;
    // a plain arrow moves the active cell and the range anchor with it; Shift+Arrow extends the range (N-054)
    const step = (dr: number, dc: number) => {
      e.preventDefault();
      const n = { row: Math.min(rows.length - 1, Math.max(0, active.row + dr)), col: Math.min(kcols.length - 1, Math.max(0, active.col + dc)) };
      setActive(n);
      setSel((s) => e.shiftKey && s ? { a: s.a, b: { r: n.row, c: n.col } } : { a: { r: n.row, c: n.col }, b: { r: n.row, c: n.col } });
    };
    const flip = document.documentElement.dir === 'rtl' ? -1 : 1;
    if (e.key === 'ArrowDown') step(1, 0);
    else if (e.key === 'ArrowUp') step(-1, 0);
    else if (e.key === 'ArrowRight') step(0, flip);
    else if (e.key === 'ArrowLeft') step(0, -flip);
    else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'd') { e.preventDefault(); fillDown(); }
    else if (e.key === ' ') { const r = rows[active.row]; if (r?.kind === 'task') { e.preventDefault(); flipPick(r.task.id); } }
    else if (e.key === 'Enter') {
      const r = rows[active.row];
      if (!r) return;
      e.preventDefault();
      if (r.kind === 'stage') setCollapsed((c) => { const n = new Set(c); if (n.has(r.code)) n.delete(r.code); else n.add(r.code); return n; });
      else if (active.col > 0 && editable(r.task)) startEdit(r.task, kcols[active.col] as DateCol);
      else onOpen(r.task.id);
    }
  };

  const dateCell = (task: TaskSummary, field: DateCol, rowIx: number) => {
    const name = field, key = DATE_FIELD[field];
    const isActive = active.row === rowIx && kcols[active.col] === field;
    if (edit?.id === task.id && edit.field === field) {
      return (
        <input ref={(el) => { if (el && !el.dataset.focused) { el.dataset.focused = '1'; el.focus(); } }} className={`input mono px-1 py-1 ${bad ? 'border-late' : ''}`} dir="ltr" inputMode="numeric" placeholder="YYYY-MM-DD" aria-label={t(`grid.${name}`)} aria-invalid={bad} data-testid={`grid-input-${task.id}-${name}`}
          value={draft} onChange={(e) => { setDraft(e.target.value); setBad(false); }} onBlur={() => commit(task)}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); commit(task); } else if (e.key === 'Escape') { e.stopPropagation(); cancelled.current = true; stop(); } }} />
      );
    }
    const btn = (
      <button type="button" tabIndex={-1} data-testid={`grid-cell-${task.id}-${name}`} dir="ltr"
        className={`mono rounded px-1 py-1 text-start text-sm ${editable(task) ? 'hover:bg-hover' : ''} ${isActive ? 'outline outline-2 outline-accent' : ''}`}
        onClick={() => { setActive({ row: rowIx, col: Math.max(0, kcols.indexOf(field)) }); if (editable(task)) startEdit(task, field); }}>
        {task[key] ?? (task.state === 'na' ? <NotApplicable /> : <Empty />)}
      </button>
    );
    // R3-37: the history popover of the date, when the person switched it on (Settings > On this device)
    return histOn ? <span className="flex items-center gap-1">{btn}<FieldHistory entityType="task" entityId={task.id} field={key} label={t(`grid.${name}`)} /></span> : btn;
  };

  const cell = (id: string, task: TaskSummary, ix: number, name: string) => {
    switch (id) {
      case 'code': return <button type="button" tabIndex={-1} className={`mono text-start font-bold ${active.row === ix && active.col === 0 ? 'outline outline-2 outline-accent' : ''}`} data-testid={`grid-open-${task.id}`} onClick={() => { setActive({ row: ix, col: 0 }); onOpen(task.id); }}>{task.task_code}</button>;
      case 'task': return <button type="button" tabIndex={-1} className="flex w-full min-w-0 items-center gap-1 text-start" onClick={() => onOpen(task.id)}><Trunc text={name} />{task.return_count ? <span className="chip shrink-0 bg-lateBg text-lateInk">{t('grid.returned')}</span> : null}</button>;
      case 'ball': return <span className="flex flex-wrap items-center gap-1">{task.state === 'approved' || task.state === 'na' ? (task.state === 'na' ? <NotApplicable /> : <Empty />) : <><Holders holders={task.ball_in_court?.holders ?? []} /><ExternalParty task={task} /><BallSince task={task} /></>}{task.holder_absent && <span className="chip bg-waitBg text-waitInk" data-testid={`absent-${task.id}`}><UserX size={12} className="me-1" />{t('grid.absent')}</span>}</span>;
      case 'plan': case 'actual': return dateCell(task, id, ix);
      case 'sla': return task.sla?.measured === false ? <span className="chip bg-lockBg text-lockInk" data-testid={`sla-not-measured-${task.id}`}>{t('sla.not_measured')}</span>
        : task.sla?.max_wd != null ? <span className="inline-flex flex-wrap items-center gap-1">{task.sla.due_date && <span className="mono text-xs" data-testid={`sla-due-${task.id}`} title={t('tstd.sla_due')}>{fmtDate(task.sla.due_date, i18n.language)}</span>}<span data-testid={`sla-${task.id}`} data-colour={task.sla.colour} className={`chip ${SLA_TONE[task.sla.colour ?? 'none']}`}>{task.sla.min_wd}–{task.sla.max_wd} {t('approvals.wd')}{task.sla.colour === 'red' ? ` · ${t('grid.late')}` : ''}</span>
          <SlaOverrun task={task} />
          {/* 0.12.0 (D4b): a tentative holiday inside the period; Q135: Pending SLA Confirmation */}
          {task.sla.due_date_tentative && <span className="chip bg-waitBg text-waitInk" data-testid={`sla-tentative-${task.id}`} title={t('sla.tentative_title', { dates: (task.sla.tentative_holidays ?? []).join(', ') })}>{t('sla.tentative_date')}</span>}
          {task.sla.pending_confirmation && <span className="chip bg-waitBg text-waitInk" data-testid={`sla-pending-${task.id}`}>{t('sla.pending_confirmation')}</span>}</span> : <Empty />;
      case 'status': return <span className="flex flex-wrap items-center gap-1"><span className={`chip ${STATE_TONE[task.state]}`}>{t(`taskState.${task.state}`)}</span>{task.state === 'locked' && <WhyLocked task={task} />}<StaleBadge task={task} />{task.historical_no_documents ? <OverrideBadge taskId={task.id} /> : task.historical_direct_approved ? <OverrideBadge taskId={task.id} direct /> : task.lock_bypassed ? <OverrideBadge taskId={task.id} bypass={task.lock_bypass_reason} /> : null}</span>;
      case 'docs': { const missing = Math.max(0, (task.slots_required ?? 0) - (task.slots_filled ?? 0)); return <span className="flex items-center gap-1"><span className={`chip ${task.slots_required && task.slots_filled === task.slots_required ? 'bg-doneBg text-doneInk' : 'bg-lockBg text-lockInk'}`} data-testid={`slots-${task.id}`}><FileText size={12} className="me-1" />{task.slots_filled ?? 0}/{task.slots_required ?? 0}</span>{missing > 0 && <span className="chip bg-lateBg text-lateInk" data-testid={`docs-missing-${task.id}`} title={t('tstd.docs_missing', { count: missing })}>-{missing}</span>}</span>; }
      case 'updated': return task.last_activity_at ? <span className="mono text-xs" data-testid={`updated-${task.id}`} title={task.last_activity_at}>{fmtDate(task.last_activity_at.slice(0, 10), i18n.language)}</span> : <Empty />;
      default: return <TemplateButtons task={task} />;
    }
  };

  const chips = [
    ...quick.map((q) => ({ key: `tf-${q}`, label: `${t(QUICK_LABEL[q])} ${t('table.loaded_only')}`, onRemove: () => setQuick(quick.filter((x) => x !== q)) })),
    ...(holder ? [{ key: 'tb', label: `${t('timing.holder')}: ${holderOptions.find(([id]) => id === holder)?.[1] ?? '…'}`, onRemove: () => setParam('tb', '') }] : []),
  ];
  const clearAll = () => setSp((p) => { const n = new URLSearchParams(p); for (const k of ['tf', 'tb', 'tq', 'tadv']) n.delete(k); return n; }, { replace: true });
  const copy = () => { void navigator.clipboard?.writeText(pickedTasks.map((x) => x.task_code).join('\n')); toast(t('table.copied', { count: pickedTasks.length })); };
  const downloads = pickedTasks.filter((x) => x.template_id);
  const downAll = async () => { let n = 0; for (const x of downloads) { try { await downloadTemplate(x.template_id ?? '', { taskId: x.id }); n += 1; } catch { toast(t('errors.generic'), 'err'); break; } } if (n) toast(t('table.tpl_done', { count: n })); };

  return (
    <div data-testid="task-grid-wrap">
      {/* W8 item 3: the shared table toolbar of the site-data screens; the quick filters of the loaded tasks stay in the row below */}
      <TableToolbar testid="task-grid-toolbar"
        views={<SavedViews screen="site-tasks" sharedScreen value={{ tq, tf: qkey, tb: holder, ts: sortKey, ...(advTree ? { advanced: advTree } : {}) }} empty={TASK_VIEW_EMPTY} table={api2}
          onApply={(x) => { const r = x as Record<string, unknown>; setSp((p) => { const n = new URLSearchParams(p); for (const k of ['tq', 'tf', 'tb', 'ts'] as const) { const val = String(r[k] ?? ''); if (val) n.set(k, val); else n.delete(k); } const enc = encodeFilter(r.advanced as FilterTree | undefined); if (enc) n.set('tadv', enc); else n.delete('tadv'); return n; }, { replace: true }); }} />}
        search={<SearchBox testid="task-grid-search" value={tq} onChange={(x) => setParam('tq', x)} placeholder={t('tstd.search_tasks')} />}
        filter={<UnifiedFilter screen="site-tasks" value={advTree} onChange={(tree) => setParam('tadv', encodeFilter(tree))} onClearAll={clearAll} />}
        count={<TableCount testid="task-grid-count" noun="tasks" total={totalTasks} filtered={shownTasks.length} active={!!(tq || tadv || quick.length || holder)} selected={picked.size} onClear={clearAll} />}
        layout={<LayoutPanel testid={layoutTestid ?? 'task-grid-layout'} views={views} table={api2} ranged />}
        columns={<ColumnMenu density={false} api={api2} label={label} />}
        exporter={exporter}
        more={<MoreMenu items={[{ id: 'reset', label: t('table.reset'), testid: 'more-reset-cols', onSelect: api2.reset }]} />} />
      <div role="toolbar" aria-label={t('table.quick')} className="mb-2 flex flex-wrap items-center gap-2" data-testid="task-grid-tools">
        <QuickFilter testid="tf-late" on={quick.includes('late')} onClick={() => toggleQuick('late')}>{t('table.late')} {t('table.loaded_only')}</QuickFilter>
        <QuickFilter testid="tf-docs" on={quick.includes('docs')} onClick={() => toggleQuick('docs')}>{t('table.missing_docs')} {t('table.loaded_only')}</QuickFilter>
        <QuickFilter testid="tf-amber" on={quick.includes('amber')} onClick={() => toggleQuick('amber')}>{t('timing.filter_amber')}</QuickFilter>
        <QuickFilter testid="tf-stale" on={quick.includes('stale')} onClick={() => toggleQuick('stale')}>{t('timing.filter_stale')}</QuickFilter>
        <label className="flex items-center gap-1 text-sm"><span className="text-mute">{t('timing.holder')}</span>
          <select className="input py-1" data-testid="tf-holder" value={holder} onChange={(e) => setParam('tb', e.target.value)}>
            <option value="">{t('timing.holder_all')}</option>
            {holderOptions.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </select>
        </label>
        <label className="flex items-center gap-1 text-sm"><span className="text-mute">{t('timing.sort')}</span>
          <select className="input py-1" data-testid="tf-sort" value={sortKey} onChange={(e) => setParam('ts', e.target.value)}>
            {TIMING_SORTS.map((k) => <option key={k} value={k}>{t(`timing.sort_${k}`)}</option>)}
          </select>
        </label>
      </div>
      <ActiveChips chips={chips} onClear={clearAll} />
      <div className="card overflow-hidden" data-testid="task-grid" {...displayAttrs(api2.display)}>
        <div ref={box} role="grid" tabIndex={0} aria-label={t('grid.title')} aria-rowcount={rows.length} aria-multiselectable data-testid="task-grid-body" data-range-edit={rangeEdit ? 'true' : undefined} className="relative overflow-auto outline-hidden focus-visible:ring-2 focus-visible:ring-accent" style={{ height: viewport }}
          onCopy={copyRange} onPaste={pasteRange}
          onScroll={(e) => { v.onScroll(e); sessionStorage.setItem(`sham.scroll.grid.${siteId}`, String(e.currentTarget.scrollTop)); }} onKeyDown={onKey}>
          <HeaderRow api={api2} label={label} testid="task-grid-head" select={{ checked: allPicked, indeterminate: picked.size > 0, onChange: () => setPicked(allPicked ? new Set() : new Set(allIds)), label: t('table.select_all'), testid: 'grid-select-all' }} />
          <div role="rowgroup" className="relative" style={{ height: v.total, minWidth: W }}>
            {rows.slice(v.start, v.end).map((r, k) => {
              const ix = v.start + k, pos = { insetBlockStart: ix * ROW, height: ROW };
              if (r.kind === 'stage') {
                const open = !collapsed.has(r.code);
                return (
                  <div key={r.code} role="row" aria-rowindex={ix + 1} data-testid={`grid-stage-${r.code}`} className={`absolute inset-x-0 flex items-center gap-2 border-b border-line bg-card2 px-3 font-semibold ${active.row === ix ? 'outline outline-2 -outline-offset-2 outline-accent' : ''}`} style={pos}>
                    <div role="gridcell" className="flex min-w-0 items-center gap-2">
                      <button type="button" tabIndex={-1} aria-expanded={open} aria-label={r.name} onClick={() => setCollapsed((c) => { const n = new Set(c); if (open) n.add(r.code); else n.delete(r.code); return n; })}>{open ? <ChevronDown size={16} className="rtl:rotate-90" /> : <ChevronRight size={16} className="rtl:rotate-180" />}</button>
                      {r.name} <span className="mono text-mute">{r.done}/{r.total}</span>
                    </div>
                  </div>
                );
              }
              const task = r.task, name = (ar && task.name_ar) || task.name_en, on = picked.has(task.id), cur = selected === task.id;
              return (
                <div key={task.id} role="row" aria-rowindex={ix + 1} aria-selected={on || cur} data-testid={`grid-row-${task.id}`} data-task={task.task_code} data-state={task.state} data-current={cur || undefined}
                  data-zebra={(rowNo.get(task.id) ?? 0) % 2 === 0 ? '1' : '0'} className={`absolute inset-x-0 grid items-center border-b border-line text-sm ${on ? 'bg-accentSoft' : active.row === ix ? 'bg-hover' : api2.display.zebra && (rowNo.get(task.id) ?? 0) % 2 === 0 ? 'bg-card2' : 'bg-card'} ${cur ? 'ring-2 ring-inset ring-accent' : ''}`} style={{ ...pos, gridTemplateColumns: tracks(cols, hasSel) }}>
                  <div role="gridcell" className="sticky start-0 z-10 flex justify-center bg-inherit"><SelectBox checked={on} onChange={() => flipPick(task.id)} label={t('table.select_row', { code: task.task_code })} testid={`grid-select-${task.id}`} /></div>
                  {cols.map((c) => { const p = pin(c, hasSel, cols); const kc = kcols.indexOf(c.id); return (
                    <div key={c.id} role="gridcell" data-col={c.id} className={`min-w-0 px-2 ${p.className} ${rangeEdit && kc >= 0 && inRect(ix, kc) ? 'ring-1 ring-inset ring-accent bg-accent/5' : ''}`} style={p.style}
                      onMouseDown={rangeEdit && kc >= 0 ? (e) => { if (e.button !== 0 || edit) return; if (e.shiftKey && sel) setSel({ a: sel.a, b: { r: ix, c: kc } }); else setSel({ a: { r: ix, c: kc }, b: { r: ix, c: kc } }); } : undefined}>
                      {c.id === 'rowno' ? <RowNo n={rowNo.get(task.id) ?? ix + 1} /> : cell(c.id, task, ix, name)}
                    </div>); })}
                </div>
              );
            })}
          </div>
        </div>
        {!rows.length && (totalTasks ? <NoResults testid="grid-empty" onClear={clearAll} /> : <EmptyState testid="grid-empty" title={t('table.no_data')} />)}
      </div>
      {rangeNote ? <div role="status" data-testid="task-grid-range-note" className="mt-1 px-1 text-xs text-mute">{t('siteMaster.range_done', { done: rangeNote.done, skipped: rangeNote.skipped })}</div> : null}
      <BulkBar testid="grid-bulk" count={picked.size} loaded={totalTasks} total={totalTasks} onClear={() => setPicked(new Set())}>
        {picked.size === 1 && <button type="button" className="btn" data-testid="grid-bulk-open" onClick={() => onOpen(pickedTasks[0].id)}>{t('table.open_selected')}</button>}
        <button type="button" className="btn" data-testid="grid-bulk-copy" onClick={copy}>{t('table.copy_codes')}</button>
        <button type="button" className="btn" data-testid="grid-bulk-templates" disabled={!downloads.length} onClick={() => void downAll()}><Download size={14} />{t('table.download_templates')}</button>
      </BulkBar>
    </div>
  );
}
