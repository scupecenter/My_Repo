import { CalendarDays, ChevronRight, FileText } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { useMeetings } from '@/api/mt';
import { QueryFallback } from '@/components/States';
import { fmtDateTime } from '@/lib/time';

/**
 * M11 of the 2026-12-02 communication program (folded into M3, migration 2120): the meetings linked to this site, upcoming and
 * past, each deep-linking to its detail in Connect > Meetings where the minutes live. The read stays caller-scoped (the same RLS
 * as every meetings read): a visitor sees their own meetings of the site, not everyone else's.
 */
export function SiteMeetings({ siteId }: { siteId: string }) {
  const { t, i18n } = useTranslation();
  const up = useMeetings(false, true, siteId);
  const pa = useMeetings(true, true, siteId);
  if (!up.data || !pa.data) return <QueryFallback queries={[up, pa]} testid="site-meetings-loading" />;
  const items = [...up.data.items, ...pa.data.items].sort((a, b) => (a.starts_at < b.starts_at ? 1 : -1));
  if (items.length === 0) return <p className="text-sm text-mute" data-testid="site-meetings-empty">{t('meet.site_empty')}</p>;
  return (
    <div className="space-y-2" data-testid="site-meetings">
      {items.map((m) => (
        <Link key={m.id} to={`/connect/meetings/${m.id}`} data-testid={`site-meeting-${m.id}`}
          className="card flex items-center gap-3 p-3 hover:border-accent">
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
          <ChevronRight size={14} className="shrink-0 text-mute rtl:rotate-180" aria-hidden />
        </Link>
      ))}
    </div>
  );
}
