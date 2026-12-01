import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useSiteRecordLinks } from '@/api/sites';

const DAY = 86_400_000;
const dayOf = (d: string) => Math.floor(Date.parse(`${d}T00:00:00Z`) / DAY);

/**
 * Item 28 (contract 0.15.1528, switch site_gantt.record_lines): the register records of the site that are linked to each other, as an overlay below the Gantt.
 * One row per record, dated by its approval date (else its creation date); a line joins a record to the one it waits for, red when it is dated earlier.
 * Read only: the links change only through the normal record flow.
 */
export function SiteRecordLines({ siteId }: { siteId: string }) {
  const { t } = useTranslation();
  const q = useSiteRecordLinks(siteId, true);
  const m = useMemo(() => {
    const recs = [...(q.data?.records ?? [])].sort((a, b) => a.date.localeCompare(b.date) || a.title.localeCompare(b.title));
    if (!recs.length) return null;
    const days = recs.map((r) => dayOf(r.date));
    const lo = Math.min(...days), hi = Math.max(...days), span = Math.max(1, hi - lo);
    const pos = (d: string) => ((dayOf(d) - lo) / span) * 96 + 2;
    const byId = new Map(recs.map((r) => [r.entity_id, r]));
    const waits = new Map<string, { from: string; conflict: boolean }[]>();
    for (const e of q.data?.edges ?? []) {
      const a = byId.get(e.from), b = byId.get(e.to);
      if (!a || !b) continue;
      waits.set(b.entity_id, [...(waits.get(b.entity_id) ?? []), { from: a.date, conflict: dayOf(b.date) < dayOf(a.date) }]);
    }
    return { recs, pos, waits };
  }, [q.data]);
  if (q.isLoading) return null;
  return (
    <section className="mt-3" data-testid="gantt-records">
      <h3 className="text-sm font-semibold">{t('gantt.recs_title')}</h3>
      {!m ? <p className="text-xs text-mute" data-testid="gantt-records-empty">{t('gantt.recs_empty')}</p> : (
        <>
          <p className="mb-2 mt-1 text-xs text-mute">{t('gantt.recs_legend')}</p>
          <ul className="space-y-1">
            {m.recs.map((r) => (
              <li key={r.entity_id} className="flex items-center gap-2 text-sm" data-testid={`gantt-rec-${r.entity_id}`}>
                <span className="w-40 shrink-0 truncate" title={`${r.register_key} ${r.title}`}>{r.title}</span>
                <span className="relative h-5 flex-1 rounded bg-card2" dir="ltr">
                  {(m.waits.get(r.entity_id) ?? []).map((w, i) => {
                    const a = m.pos(w.from), b = m.pos(r.date);
                    return <span key={i} data-testid={`gantt-rec-dep-${r.entity_id}`} data-conflict={w.conflict ? 'true' : 'false'} title={t(w.conflict ? 'gantt.dep_conflict' : 'gantt.dep_ok')}
                      className={`absolute top-1/2 h-0.5 -translate-y-1/2 ${w.conflict ? 'bg-late' : 'bg-accent/40'}`} style={{ left: `${Math.min(a, b)}%`, width: `${Math.abs(b - a)}%` }} />;
                  })}
                  <span title={r.date} className="absolute top-1/2 z-10 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full bg-accent" style={{ left: `${m.pos(r.date)}%` }} />
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
