import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { buildTimeline, posPct } from '@/lib/timeline';
import { fmtDate } from '@/lib/time';
import { CalendarGrid } from './CalendarGrid';
import { EmptyState } from './States';

export type DatedItem = { id: string; label: string; date: string; late?: boolean };

/** Item 7: the calendar view of any list that has one date per row (read only: the same rows the table shows, the date is never edited here). */
export function DatedCalendar({ testid, items, onOpen }: { testid: string; items: DatedItem[]; onOpen: (id: string) => void }) {
  return <div className="card p-3" data-testid={`${testid}-calendar-wrap`}><CalendarGrid testid={`${testid}-calendar`} items={items} onOpen={onOpen} /></div>;
}

/** Item 7: the timeline view of any list that has one date per row: one line per row with a marker on its date and a line for today (read only). */
export function DatedTimeline({ testid, items, onOpen }: { testid: string; items: DatedItem[]; onOpen: (id: string) => void }) {
  const { t, i18n } = useTranslation();
  const today = new Date().toISOString().slice(0, 10);
  const model = useMemo(() => buildTimeline(items.map((i) => ({ id: i.id, code: i.label, values: { d: i.date } })), ['d'], today), [items, today]);
  const late = useMemo(() => new Set(items.filter((i) => i.late).map((i) => i.id)), [items]);
  if (!model) return <EmptyState testid={`${testid}-timeline-empty`} title={t('timeline.empty')} hint={t('timeline.empty_hint')} />;
  return (
    <div className="card p-3" data-testid={`${testid}-timeline`}>
      <div dir="ltr" className="overflow-x-auto">
        <div className="min-w-[640px]">
          <div className="relative ms-[12.5rem] me-2 h-6 border-b border-line text-[11px] text-mute" aria-hidden>
            {model.months.map((m) => <span key={m.day} className="absolute -translate-x-1/2" style={{ left: `${posPct(model, m.day)}%` }}>{m.label}</span>)}
          </div>
          <ul data-testid={`${testid}-timeline-rows`}>
            {model.rows.map((r) => (
              <li key={r.id} className="flex items-center border-b border-line/60 py-1">
                <button type="button" className="w-48 shrink-0 truncate pe-2 text-start text-sm hover:underline" onClick={() => onOpen(r.id)}><b className="mono">{r.code}</b></button>
                <div className="relative mx-2 h-5 flex-1">
                  {r.points.map((p) => (
                    <span key={p.key} role="img" aria-label={`${r.code}: ${fmtDate(p.iso, i18n.language)}`} title={fmtDate(p.iso, i18n.language)}
                      className="absolute top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-card" style={{ left: `${posPct(model, p.day)}%`, background: late.has(r.id) ? '#be123c' : '#0f766e' }} />
                  ))}
                </div>
              </li>
            ))}
          </ul>
        </div>
      </div>
      <p className="mt-2 text-xs text-mute">{t('timeline.today')}: {today}</p>
    </div>
  );
}
