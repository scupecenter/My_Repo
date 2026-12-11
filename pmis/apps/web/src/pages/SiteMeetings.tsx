import { CalendarDays, ChevronDown, ChevronRight, FileText } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { useSiteMeetingView, useSiteMinutes } from '@/api/mt';
import { QueryFallback } from '@/components/States';
import { fmtDateTime } from '@/lib/time';

/**
 * M11 of the 2026-12-02 communication program (folded into M3, migration 2120) widened by 2121 (owner decision 2026-12-03):
 * the meetings linked to this site for ANY site viewer, not only the caller's own. A meeting the caller organizes or attends
 * deep-links to its detail in Connect > Meetings as before; any other meeting of the site opens its minutes inline through
 * the site-level read, which writes one audit row per read.
 */
export function SiteMeetings({ siteId }: { siteId: string }) {
  const { t, i18n } = useTranslation();
  const q = useSiteMinutes(siteId);
  const [openId, setOpenId] = useState<string | null>(null);
  if (!q.data) return <QueryFallback queries={[q]} testid="site-meetings-loading" />;
  const items = q.data.items;
  if (items.length === 0) return <p className="text-sm text-mute" data-testid="site-meetings-empty">{t('meet.site_empty')}</p>;
  const row = (m: (typeof items)[number]) => (
    <>
      <CalendarDays size={16} className="shrink-0 text-mute" aria-hidden />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-semibold">{m.title}{m.status === 'cancelled' && <span className="ms-2 text-xs font-normal text-lateInk">{t('meet.cancelled')}</span>}</span>
        <span className="block text-xs text-mute">{fmtDateTime(m.starts_at, i18n.language)}</span>
      </span>
      {m.has_minutes && (
        <span className="chip bg-accentSoft text-accentText inline-flex items-center gap-1" data-testid={`site-meeting-minutes-${m.id}`}>
          <FileText size={12} aria-hidden />{t('meet.minutes')}
        </span>
      )}
    </>
  );
  return (
    <div className="space-y-2" data-testid="site-meetings">
      {items.map((m) =>
        m.mine ? (
          <Link key={m.id} to={`/connect/meetings/${m.id}`} data-testid={`site-meeting-${m.id}`}
            className="card flex items-center gap-3 p-3 hover:border-accent">
            {row(m)}
            <ChevronRight size={14} className="shrink-0 text-mute rtl:rotate-180" aria-hidden />
          </Link>
        ) : (
          <div key={m.id} className="card p-3" data-testid={`site-meeting-${m.id}`}>
            <button type="button" className="flex w-full items-center gap-3 text-start" data-testid={`site-meeting-open-${m.id}`}
              aria-expanded={openId === m.id} onClick={() => setOpenId(openId === m.id ? null : m.id)}>
              {row(m)}
              <ChevronDown size={14} className={`shrink-0 text-mute transition-transform ${openId === m.id ? 'rotate-180' : ''}`} aria-hidden />
            </button>
            {openId === m.id && <SiteMeetingMinutes id={m.id} />}
          </div>
        ),
      )}
    </div>
  );
}

/** 2121: the inline minutes of a meeting the caller does not attend, through the audited site-level read. */
function SiteMeetingMinutes({ id }: { id: string }) {
  const { t, i18n } = useTranslation();
  const q = useSiteMeetingView(id);
  if (!q.data) return <QueryFallback queries={[q]} testid={`site-meeting-view-loading-${id}`} />;
  const v = q.data;
  return (
    <div className="mt-2 border-t border-edge pt-2" data-testid={`site-meeting-view-${id}`}>
      {v.minutes ? <p className="whitespace-pre-wrap text-sm">{v.minutes}</p> : <p className="text-sm text-mute">{t('meet.no_minutes')}</p>}
      {v.minutes_by && v.minutes_at && <p className="mt-1 text-xs text-mute">{t('meet.minutes_by', { name: v.minutes_by.name, at: fmtDateTime(v.minutes_at, i18n.language) })}</p>}
      <p className="mt-1 text-xs text-mute">{t('meet.site_view_note')}</p>
    </div>
  );
}
