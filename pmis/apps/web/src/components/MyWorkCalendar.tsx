import { useTranslation } from 'react-i18next';
import { useMyCalendarSync, useMyCalendarSyncEvents, type ExternalEvent } from '@/api/calendarSync';
import type { TaskSummary } from '@/api/types';
import { CalendarGrid } from './CalendarGrid';

const dayAfter = (d: string): string => { const x = new Date(`${d}T00:00:00Z`); x.setUTCDate(x.getUTCDate() + 1); return x.toISOString().slice(0, 10); };
/** One chip per day for a provider event (at most 14 days of a long one). */
const extItems = (e: ExternalEvent) => {
  const out: { id: string; label: string; date: string; late: boolean }[] = [];
  const time = e.starts_at ? ` ${e.starts_at.slice(11, 16)}` : '';
  for (let d = e.starts_on, n = 0; d <= e.ends_on && n < 14; d = dayAfter(d), n++) out.push({ id: `ext:${e.provider}:${e.id}:${d}`, label: `${e.title}${d === e.starts_on ? time : ''}`, date: d, late: false });
  return out;
};

/** Month view of my open tasks on their SLA due date (or planned date). Read only: it shows what My Work already returned for this person. */
export function MyWorkCalendar({ late, doNow, onOpen }: { late: TaskSummary[]; doNow: TaskSummary[]; onOpen: (id: string) => void }) {
  const { t } = useTranslation();
  const sync = useMyCalendarSync();
  const ext = useMyCalendarSyncEvents(sync.data?.enabled === true && sync.data.accounts.some((a) => a.status === 'active'));
  const items = [
    ...late.map((x) => ({ x, late: true })),
    ...doNow.map((x) => ({ x, late: false })),
  ].map(({ x, late: l }) => ({ id: x.id, label: `${x.site_code} ${x.name_en}`, date: x.sla?.due_date ?? x.planned_date ?? '', late: l }));
  // N-087: my own Google or Outlook events, read only (shown for me alone; clicking one opens nothing)
  const outside = (ext.data?.items ?? []).flatMap(extItems);
  return (
    <details className="card p-3" data-testid="my-work-calendar">
      <summary className="cursor-pointer text-sm font-semibold">{t('myWorkCal.title')}</summary>
      <div className="mt-2">
        <CalendarGrid testid="cal" items={[...items, ...outside]} onOpen={(id) => { if (!id.startsWith('ext:')) onOpen(id); }} />
      </div>
    </details>
  );
}
