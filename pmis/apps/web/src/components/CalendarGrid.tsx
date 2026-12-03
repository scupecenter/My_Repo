import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { DndRoot, DragItem, DropZone } from './dnd/Dnd';
import { useTranslation } from 'react-i18next';
import { monthGrid, type DayItem } from '@/lib/monthGrid';

export type CalView = 'month' | 'week' | 'day' | 'agenda';
const VIEWS: CalView[] = ['month', 'week', 'day', 'agenda'];
const pad = (n: number) => String(n).padStart(2, '0');
const iso = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const DAY_MS = 86_400_000;
const dayNo = (s: string) => Math.floor(Date.parse(`${s}T00:00:00Z`) / DAY_MS);
const addDays = (s: string, n: number) => new Date((dayNo(s) + n) * DAY_MS).toISOString().slice(0, 10);
/** the last day of an item: its end when it is a valid bar, else its own day */
const endOf = (i: DayItem) => (i.end && /^\d{4}-\d{2}-\d{2}$/.test(i.end) && i.end > i.date ? i.end : i.date);

/**
 * The shared month calendar (decision V2): any screen hands it dated items and it draws the month grid, EN/AR with localized month and
 * weekday names (the grid itself stays LTR). Items with no valid date are counted apart, never dropped silently.
 * N-061: the same items can be shown as month (default), week, day or agenda. With `onMove` an item can be dragged to another day (the screen decides what a
 * move does and whether the caller may); without it nothing is draggable.
 * E14: an item with an `end` is a bar over its days; with `onResize` its end handle can be dragged to another day, or moved a day at a time with the arrow keys.
 */
export function CalendarGrid({ testid, items, onOpen, head, onMove, onResize }: {
  testid: string;
  items: DayItem[];
  onOpen: (id: string) => void;
  /** an optional line above the grid (the screen's own status or legend) */
  head?: ReactNode;
  /** drag an item to another day (YYYY-MM-DD); the screen saves it. Left out = no drag. */
  onMove?: (id: string, date: string) => void;
  /** the end of a bar moved to another day (YYYY-MM-DD, never before its start); the screen saves it. Left out = no handle. */
  onResize?: (id: string, date: string) => void;
}) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language === 'ar' ? 'ar' : 'en';
  const [view, setView] = useState<CalView>('month');
  const [anchor, setAnchor] = useState(() => { const n = new Date(); return new Date(n.getFullYear(), n.getMonth(), n.getDate()); });
  const ym = { y: anchor.getFullYear(), m: anchor.getMonth() + 1 };
  const g = monthGrid(ym.y, ym.m, items, 6);
  const step = (d: number) => setAnchor((p) => view === 'week' ? new Date(p.getFullYear(), p.getMonth(), p.getDate() + 7 * d) : view === 'day' ? new Date(p.getFullYear(), p.getMonth(), p.getDate() + d) : new Date(p.getFullYear(), p.getMonth() + d, 1));
  const monthTitle = anchor.toLocaleDateString(lang, { month: 'long', year: 'numeric' });
  const weekdays = Array.from({ length: 7 }, (_, i) => new Date(Date.UTC(2026, 10, 7 + i)).toLocaleDateString(lang, { weekday: 'short', timeZone: 'UTC' }));
  const dated = items.filter((i) => /^\d{4}-\d{2}-\d{2}$/.test(i.date));
  const undated = items.length - dated.length;
  const byDay = (d: string) => dated.filter((i) => i.date <= d && d <= endOf(i));
  // the week of the anchor, starting on Saturday like the month grid
  const lead = (anchor.getDay() - 6 + 7) % 7;
  const weekDays = Array.from({ length: 7 }, (_, i) => iso(new Date(anchor.getFullYear(), anchor.getMonth(), anchor.getDate() - lead + i)));
  const title = view === 'week' ? `${weekDays[0]} – ${weekDays[6]}` : view === 'day' ? anchor.toLocaleDateString(lang, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }) : monthTitle;
  // MO-4: the same drag layer as the boards; the screen's onMove decides what a move does and whether the caller may
  const chip = (i: DayItem, full = false, draggable = false, day = i.date) => {
    const last = endOf(i);
    const cont = day !== i.date;
    const handle = !!onResize && !!i.resizable && day === last && draggable;
    const tone = i.late ? 'bg-lateBg text-lateInk' : 'bg-openBg text-openInk';
    const keyResize = (e: React.KeyboardEvent) => {
      if (!handle || (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') || !(e.target as HTMLElement).closest('[data-resize-handle]')) return;
      e.preventDefault();
      const next = addDays(last, e.key === 'ArrowRight' ? 1 : -1);
      if (next >= i.date && next !== last) onResize?.(i.id, next);
    };
    return (
      <div key={`${i.id}-${day}`} className="mt-0.5 flex w-full items-stretch gap-px" onKeyDown={keyResize} data-span={last !== i.date ? (cont ? 'cont' : 'start') : undefined}>
        <DragItem as="button" id={cont ? `${i.id}~${day}` : i.id} label={i.label} disabled={!onMove || !draggable} type="button" onClick={() => onOpen(i.id)} title={i.label}
          className={`block min-w-0 flex-1 rounded px-1 text-start ${full ? '' : 'truncate'} ${tone} ${cont ? 'rounded-s-none opacity-80' : ''} ${handle ? 'rounded-e-none' : ''}`} data-testid={`${testid}-item`}>{cont ? '‹ ' : ''}{i.label}</DragItem>
        {handle && (
          <DragItem as="button" id={`${i.id}#end`} label={t('calview.resize', { item: i.label })} type="button" data-resize-handle data-testid={`${testid}-resize`}
            aria-label={t('calview.resize', { item: i.label })} title={t('calview.resize_tip')}
            className={`w-2 shrink-0 cursor-ew-resize rounded-e ${tone} border-s border-line`}>{' '}</DragItem>
        )}
      </div>
    );
  };
  const chip = (i: DayItem, full = false, draggable = false) => (
    <DragItem as="button" key={i.id} id={i.id} label={i.label} disabled={!onMove || !draggable || i.movable === false} type="button" onClick={() => onOpen(i.id)} title={i.label}
      className={`mt-0.5 block w-full rounded px-1 text-start ${full ? '' : 'truncate'} ${i.late ? 'bg-lateBg text-lateInk' : 'bg-openBg text-openInk'}`} data-testid={`${testid}-item`}>{i.label}</DragItem>
  );
  const cell = (date: string, dim: boolean, max: number | null) => {
    const its = byDay(date);
    return (
      <DropZone key={date} id={date} label={date} role="gridcell" data-date={date} className={`min-h-16 bg-card2 p-1 data-[over=true]:outline data-[over=true]:outline-2 data-[over=true]:outline-accent ${dim ? 'opacity-40' : ''}`}>
        <div className="tnum text-mute">{Number(date.slice(8))}</div>
        {(max === null ? its : its.slice(0, max)).map((i) => chip(i, max === null, true, date))}
        {max !== null && its.length > max && <div className="text-mute">+{its.length - max}</div>}
      </DropZone>
    );
  };
  const agenda = [...dated].filter((i) => i.date.slice(0, 7) === `${ym.y}-${pad(ym.m)}`).sort((a, b) => a.date.localeCompare(b.date) || a.label.localeCompare(b.label));
  const onDrop = (rawId: string, date: string) => {
    if (rawId.endsWith('#end')) {
      const it = dated.find((x) => x.id === rawId.slice(0, -4));
      if (it && onResize && date >= it.date && date !== endOf(it)) onResize(it.id, date);
      return;
    }
    const [id = '', from] = rawId.split('~');
    const it = dated.find((x) => x.id === id);
    if (!it || !onMove) return;
    // a bar grabbed on a later day moves by the distance dropped from that day, so its start follows the grip
    const start = from ? addDays(it.date, dayNo(date) - dayNo(from)) : date;
    if (start !== it.date) onMove(id, start);
  };
  const onDrop = (id: string, date: string) => { const it = dated.find((x) => x.id === id); if (it && it.movable !== false && it.date !== date && onMove) onMove(id, date); };
  const body = (
    <div data-testid={testid}>
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <button type="button" className="btn px-2 py-1" aria-label={t('calview.prev')} data-testid={`${testid}-prev`} onClick={() => step(-1)}><ChevronLeft size={14} /></button>
        <b data-testid={`${testid}-title`}>{title}</b>
        <button type="button" className="btn px-2 py-1" aria-label={t('calview.next')} data-testid={`${testid}-next`} onClick={() => step(1)}><ChevronRight size={14} /></button>
        <div className="flex gap-1" role="group" aria-label={t('calview.views')}>
          {VIEWS.map((v) => <button key={v} type="button" className={`btn px-2 py-1 ${view === v ? 'btn-accent' : ''}`} aria-pressed={view === v} data-testid={`${testid}-view-${v}`} onClick={() => setView(v)}>{t(`calview.view_${v}`)}</button>)}
        </div>
        {undated > 0 && <span className="ms-auto text-xs text-mute" data-testid={`${testid}-undated`}>{t('calview.undated', { n: undated })}</span>}
        {head}
      </div>
      {view === 'month' && (
        <div className="grid grid-cols-7 gap-px text-xs" role="grid" dir="ltr">
          {weekdays.map((h) => <div key={h} className="p-1 text-center font-semibold text-mute">{h}</div>)}
          {g.cells.map((c) => cell(c.date, !c.inMonth, 3))}
        </div>
      )}
      {view === 'week' && (
        <div className="grid grid-cols-7 gap-px text-xs" role="grid" dir="ltr">
          {weekdays.map((h) => <div key={h} className="p-1 text-center font-semibold text-mute">{h}</div>)}
          {weekDays.map((d) => cell(d, false, null))}
        </div>
      )}
      {view === 'day' && (
        <div className="grid grid-cols-1 gap-px text-sm" role="grid" dir="ltr">{cell(iso(anchor), false, null)}</div>
      )}
      {view === 'agenda' && (
        <ul className="space-y-1 text-sm" data-testid={`${testid}-agenda`}>
          {!agenda.length && <li className="text-mute">{t('calview.agenda_empty')}</li>}
          {agenda.map((i) => (
            <li key={i.id} className="flex items-center gap-2"><span className="tnum w-44 text-mute" dir="ltr">{endOf(i) !== i.date ? `${i.date} → ${endOf(i)}` : i.date}</span>{chip(i, true)}</li>
          ))}
        </ul>
      )}
    </div>
  );
  return onMove || onResize ? <DndRoot onDrop={onDrop}>{body}</DndRoot> : body;
}
