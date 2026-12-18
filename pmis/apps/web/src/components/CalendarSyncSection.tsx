import { CalendarSync } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useConnectCalendarSync, useDisconnectCalendarSync, useMyCalendarSync, useSyncMyCalendarNow, useTestMyCalendarSync, type CalProvider } from '@/api/calendarSync';

/**
 * Profile > Sync my calendar (N-087, contract 0.15.1620). Connect my own Google or Outlook calendar: my dated tasks are copied to a calendar the app makes ("My Work"), and my own
 * events show read only in My Work calendar. Hidden until an admin turns the sync on. I can disconnect at any time.
 */
export function CalendarSyncSection() {
  const { t } = useTranslation();
  const q = useMyCalendarSync();
  const connect = useConnectCalendarSync();
  const disconnect = useDisconnectCalendarSync();
  const testMine = useTestMyCalendarSync();
  const syncNow = useSyncMyCalendarNow();
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  if (!q.data?.enabled) return null;
  const go = async (p: CalProvider) => {
    setErr(null);
    try { const r = await connect.mutateAsync(p); window.location.assign(r.url); } catch { setErr(t('calSync.failed')); }
  };
  const off = async (p: CalProvider) => { setErr(null); try { await disconnect.mutateAsync(p); } catch { setErr(t('calSync.failed')); } };
  return (
    <section className="card space-y-2 p-4" id="calendar-sync" data-testid="profile-calsync">
      <h2 className="flex items-center gap-2 font-bold"><CalendarSync size={18} aria-hidden />{t('calSync.me_title')}</h2>
      <p className="text-sm text-mute">{t('calSync.me_note')}</p>
      <ul className="space-y-2">
        {q.data.providers.map((p) => {
          const a = q.data.accounts.find((x) => x.provider === p.provider);
          return (
            <li key={p.provider} className="flex flex-wrap items-center gap-3 text-sm" data-testid={`calsync-me-${p.provider}`}>
              <span className="font-semibold">{t(`calSync.p_${p.provider}`)}</span>
              {a
                ? <>
                  <span data-testid={`calsync-me-status-${p.provider}`}>{a.status === 'active' ? t('calSync.connected') : t('calSync.needs_reconnect')}</span>
                  {a.last_sync_at && <span className="text-xs text-mute">{t('calSync.last_sync')} <bdi>{new Date(a.last_sync_at).toLocaleString()}</bdi></span>}
                  {a.status !== 'active' && <button type="button" className="btn" data-testid={`calsync-me-reconnect-${p.provider}`} onClick={() => void go(p.provider)}>{t('calSync.reconnect')}</button>}
                  <button type="button" className="btn" data-testid={`calsync-me-test-${p.provider}`} disabled={testMine.isPending}
                    onClick={() => testMine.mutate(p.provider, { onSuccess: (r) => setMsg(r.ok ? t('calSync.test_ok') : t('calSync.test_failed', { code: r.code ?? '' })), onError: () => setMsg(t('calSync.failed')) })}>{t('calSync.test')}</button>
                  <button type="button" className="btn" data-testid={`calsync-me-sync-${p.provider}`} disabled={syncNow.isPending}
                    onClick={() => syncNow.mutate(p.provider, { onSuccess: (r) => setMsg(r.ok ? t('calSync.synced') : t('calSync.test_failed', { code: r.code ?? '' })), onError: () => setMsg(t('calSync.failed')) })}>{t('calSync.sync_now')}</button>
                  <button type="button" className="btn" data-testid={`calsync-me-disconnect-${p.provider}`} onClick={() => void off(p.provider)}>{t('calSync.disconnect')}</button>
                </>
                : p.configured
                  ? <button type="button" className="btn btn-accent" data-testid={`calsync-me-connect-${p.provider}`} onClick={() => void go(p.provider)}>{t('calSync.connect')}</button>
                  : <span className="text-xs text-mute">{t('calSync.not_ready')}</span>}
            </li>
          );
        })}
      </ul>
      {msg && <p className="text-sm" data-testid="calsync-me-msg">{msg}</p>}
      {err && <p role="alert" className="text-sm text-danger" data-testid="calsync-me-error">{err}</p>}
    </section>
  );
}
