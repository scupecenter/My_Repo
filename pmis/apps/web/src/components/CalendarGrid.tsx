import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { monthGrid, type DayItem } from '@/lib/monthGrid';
import { useViewChoice } from './ViewOptions';

const TONES = ['bg-openBg text-openInk', 'bg-waitBg text-waitInk', 'bg-doneBg text-doneInk', 'bg-lockBg text-lockInk'];
export type CalView = 'month' | 'week' | 'day' | 'agenda';
const VIEWS: CalView[] = ['month', 'week', 'day', 'agenda'];
const pad = (n: number) => String(n).padStart(2, '0');
const iso = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/**
 * The shared month calendar (decision V2): any screen hands it dated items and it draws the month grid, EN/AR with localized month and
 * weekday names (the grid itself stays LTR). Items with no valid date are counted apart, never dropped silently.
 * N-061: the same items can be shown as month (default), week, day or agenda. With `onMove` an item can be dragged to another day (the screen decides what a
 * move does and whether the caller may); without it nothing is draggable.
 */
export function CalendarGrid({ testid, items, onOpen, head, onMove, screen: screenName }: {
  testid: string;
  items: DayItem[];
  onOpen: (id: string) => void;
  /** an optional line above the grid (the screen's own status or legend) */
  head?: ReactNode;
  /** drag an item to another day (YYYY-MM-DD); the screen saves it. Left out = no drag. */
  onMove?: (id: string, date: string) => void;
  /** the screen's key: the month/week/day/agenda choice is kept for it on this device (Unification 2). Left out = the choice resets, as before. */
  screen?: string;
}) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language === 'ar' ? 'ar' : 'en';
  const [keptView, pickView] = useViewChoice('cal', screenName, VIEWS, 'month');
  const [viewState, setViewState] = useState<CalView>('month');
  const view = keptView ?? viewState;
  const setView = (v: CalView) => { if (pickView) pickView(v); else setViewState(v); };
  const [anchor, setAnchor] = useState(() => { const n = new Date(); return new Date(n.getFullYear(), n.getMonth(), n.getDate()); });
  const ym = { y: anchor.getFullYear(), m: anchor.getMonth() + 1 };
  const g = monthGrid(ym.y, ym.m, items, 6);
  const step = (d: number) => setAnchor((p) => view === 'week' ? new Date(p.getFullYear(), p.getMonth(), p.getDate() + 7 * d) : view === 'day' ? new Date(p.getFullYear(), p.getMonth(), p.getDate() + d) : new Date(p.getFullYear(), p.getMonth() + d, 1));
  const monthTitle = anchor.toLocaleDateString(lang, { month: 'long', year: 'numeric' });
  const weekdays = Array.from({ length: 7 }, (_, i) => new Date(Date.UTC(2026, 10, 7 + i)).toLocaleDateString(lang, { weekday: 'short', timeZone: 'UTC' }));
  const dated = items.filter((i) => /^\d{4}-\d{2}-\d{2}$/.test(i.date));
  const undated = items.length - dated.length;
  const byDay = (d: string) => dated.filter((i) => i.date === d);
  // the week of the anchor, starting on Saturday like the month grid
  const lead = (anchor.getDay() - 6 + 7) % 7;
  const weekDays = Array.from({ length: 7 }, (_, i) => iso(new Date(anchor.getFullYear(), anchor.getMonth(), anchor.getDate() - lead + i)));
  const title = view === 'week' ? `${weekDays[0]} – ${weekDays[6]}` : view === 'day' ? anchor.toLocaleDateString(lang, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }) : monthTitle;
  const drag = (date: string) => onMove ? {
    onDragOver: (e: React.DragEvent) => e.preventDefault(),
    onDrop: (e: React.DragEvent) => { e.preventDefault(); const id = e.dataTransfer.getData('text/plain'); const it = dated.find((x) => x.id === id); if (it && it.movable !== false && it.date !== date) onMove(id, date); },
  } : {};
  const chip = (i: DayItem, full = false) => (
    <button key={i.id} type="button" onClick={() => onOpen(i.id)} title={i.label} draggable={!!onMove && i.movable !== false}
      onDragStart={onMove && i.movable !== false ? (e) => e.dataTransfer.setData('text/plain', i.id) : undefined}
      className={`mt-0.5 block w-full rounded px-1 text-start ${full ? '' : 'truncate'} ${i.late ? 'bg-lateBg text-lateInk' : (TONES[(i.tone ?? 0) % TONES.length] ?? TONES[0])}`} data-testid={`${testid}-item`}>{i.label}</button>
  );
  const cell = (date: string, dim: boolean, max: number | null) => {
    const its = byDay(date);
    return (
      <div key={date} role="gridcell" data-date={date} className={`min-h-16 bg-card2 p-1 ${dim ? 'opacity-40' : ''}`} {...drag(date)}>
        <div className="tnum text-mute">{Number(date.slice(8))}</div>
        {(max === null ? its : its.slice(0, max)).map((i) => chip(i, max === null))}
        {max !== null && its.length > max && <div className="text-mute">+{its.length - max}</div>}
      </div>
    );
  };
  const agenda = [...dated].filter((i) => i.date.slice(0, 7) === `${ym.y}-${pad(ym.m)}`).sort((a, b) => a.date.localeCompare(b.date) || a.label.localeCompare(b.label));
  return (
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
            <li key={i.id} className="flex items-center gap-2"><span className="tnum w-24 text-mute" dir="ltr">{i.date}</span>{chip(i, true)}</li>
          ))}
        </ul>
      )}
    </div>
  );
}
