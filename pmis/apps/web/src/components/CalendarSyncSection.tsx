import { CalendarSync } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError } from '@/api/client';
import { useDisconnectCalendarSync, useMyCalendarSync, useStartCalendarSync, useSyncCalendarNow, type CalProvider } from '@/api/calendarSync';

const PROVIDERS: CalProvider[] = ['google', 'outlook'];

/**
 * Profile > Sync my calendar (FT-17, contract 0.15.4252). Connect my own Google or Outlook calendar: my open tasks with a planned date are copied to it and a change made there
 * to a copy of an unchanged task is read back by the hourly run. A provider the server has no client for answers "not set up" and shows that. I can sync now or disconnect at any time.
 */
export function CalendarSyncSection() {
  const { t } = useTranslation();
  const q = useMyCalendarSync();
  const start = useStartCalendarSync();
  const sync = useSyncCalendarNow();
  const off = useDisconnectCalendarSync();
  const [err, setErr] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [unready, setUnready] = useState<CalProvider[]>([]);
  const notSet = (p: CalProvider) => unready.includes(p) || q.data?.providers.find((x) => x.provider === p)?.configured === false;
  const fail = (e: unknown) => setErr(e instanceof ApiError && e.code === 'calendar_not_configured' ? t('calSync.not_ready') : t('calSync.failed'));
  const go = async (p: CalProvider) => {
    setErr(null); setNote(null);
    try { const r = await start.mutateAsync(p); window.location.assign(r.url); } catch (e) {
      if (e instanceof ApiError && e.code === 'calendar_not_configured') setUnready((u) => (u.includes(p) ? u : [...u, p]));
      else fail(e);
    }
  };
  const now = async (id: string) => {
    setErr(null); setNote(null);
    try { const r = await sync.mutateAsync(id); setNote(r.error ? t('calSync.sync_error') : t('calSync.synced', { pushed: r.pushed, pulled: r.pulled })); } catch (e) { fail(e); }
  };
  const drop = async (id: string) => { setErr(null); setNote(null); try { await off.mutateAsync(id); } catch (e) { fail(e); } };
  if (!q.data) return null;
  const items = q.data.items;
  return (
    <section className="card space-y-2 p-4" id="calendar-sync" data-testid="profile-calsync">
      <h2 className="flex items-center gap-2 font-bold"><CalendarSync size={18} aria-hidden />{t('calSync.me_title')}</h2>
      <p className="text-sm text-mute">{t('calSync.me_note')}</p>
      <ul className="space-y-2">
        {PROVIDERS.map((p) => {
          const mine = items.filter((c) => c.provider === p);
          return (
            <li key={p} className="space-y-1 text-sm" data-testid={`calsync-me-${p}`}>
              <div className="flex flex-wrap items-center gap-3">
                <span className="font-semibold">{t(`calSync.p_${p}`)}</span>
                {mine.length === 0 && (!q.data.enabled || notSet(p)
                  ? <span className="text-xs text-mute" data-testid={`calsync-me-unready-${p}`}>{t('calSync.not_ready')}</span>
                  : <button type="button" className="btn btn-accent" data-testid={`calsync-me-connect-${p}`} onClick={() => void go(p)}>{t('calSync.connect')}</button>)}
              </div>
              {mine.map((c) => (
                <div key={c.id} className="flex flex-wrap items-center gap-3 ps-4" data-testid={`calsync-me-conn-${c.id}`}>
                  <span data-testid={`calsync-me-status-${p}`}>{c.enabled ? t('calSync.connected') : t('calSync.paused')}</span>
                  {c.last_sync_at && <span className="text-xs text-mute">{t('calSync.last_sync')} <bdi>{new Date(c.last_sync_at).toLocaleString()}</bdi></span>}
                  {c.last_error && <span className="text-xs text-danger" data-testid={`calsync-me-lasterror-${p}`}>{t('calSync.last_error')}</span>}
                  <button type="button" className="btn" disabled={!c.enabled || sync.isPending} data-testid={`calsync-me-sync-${p}`} onClick={() => void now(c.id)}>{t('calSync.sync_now')}</button>
                  <button type="button" className="btn" disabled={off.isPending} data-testid={`calsync-me-disconnect-${p}`} onClick={() => void drop(c.id)}>{t('calSync.disconnect')}</button>
                </div>
              ))}
            </li>
          );
        })}
      </ul>
      {note && <p role="status" className="text-sm text-mute" data-testid="calsync-me-note">{note}</p>}
      {err && <p role="alert" className="text-sm text-danger" data-testid="calsync-me-error">{err}</p>}
    </section>
  );
}
