import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useAttendanceSites, useAttendanceToday, useClockIn, useClockOut, type AttendanceEntry, type AttendancePosition } from '@/api/attendance';
import { QueryFallback } from '@/components/States';
import { errText } from '@/components/FormDialog';

/** Reads the position once, on the press. No watch, no background tracking: the reading is used for this punch only. */
export function readPosition(): Promise<Omit<AttendancePosition, 'site_id'>> {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) { reject(new Error('unsupported')); return; }
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ latitude: p.coords.latitude, longitude: p.coords.longitude, accuracy_m: p.coords.accuracy,
        captured_at: new Date(p.timestamp || Date.now()).toISOString(), client_action_id: crypto.randomUUID() }),
      (e) => reject(new Error(e.code === 1 ? 'denied' : 'failed')),
      { enableHighAccuracy: true, timeout: 20000, maximumAge: 0 },
    );
  });
}

const hhmm = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

export function AttendanceRow({ e }: { e: AttendanceEntry }) {
  const { t } = useTranslation();
  return (
    <li className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm" data-testid={`att-row-${e.id}`}>
      <span className="font-medium">{e.site_code ?? t('att.elsewhere')} <span className="text-mute">{e.local_date}</span></span>
      <span>{hhmm(e.in_at)} - {e.out_at ? hhmm(e.out_at) : t('att.open')}</span>
      <span className={e.in_on_site ? 'text-mute' : 'text-lateInk'}>{e.in_on_site ? t('att.on_site') : e.in_distance_m === null ? t('att.elsewhere') : t('att.off_site', { distance: e.in_distance_m })}</span>
      {e.approval !== 'none' && <span data-testid={`att-approval-${e.id}`}>{t(`att.approval_${e.approval}`)}</span>}
      {e.adjusted && <span className="text-mute">{t('att.adjusted')}</span>}
    </li>
  );
}

/**
 * The one Clock in / Clock out card (M4). Used on the Attendance page, the site page and the task page, so every place behaves the same.
 * With `siteId` the card is for that site only: it shows the distance state and one button; without it a site picker lists the sites where the person has an open task.
 * It renders nothing while the module is off.
 */
export function AttendanceClockCard({ siteId, compact }: { siteId?: string; compact?: boolean }) {
  const { t } = useTranslation();
  const today = useAttendanceToday();
  const enabled = today.data?.enabled === true;
  const sites = useAttendanceSites(enabled);
  const inM = useClockIn(), outM = useClockOut();
  const [site, setSite] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  if (!enabled) return null;
  const open = today.data?.open ?? null;
  const all = (sites.data?.items ?? []).filter((s) => !siteId || s.site_id === siteId);
  const list = all.filter((s) => s.can_clock);
  const blocked = all.find((s) => !s.can_clock && !open);
  const elsewhere = !siteId && today.data?.off_site_clock_enabled === true;
  const chosen = siteId ?? (site || list[0]?.site_id || (elsewhere ? 'elsewhere' : ''));
  // On a site or task page the card appears only where the person holds an open task, or is clocked in there.
  if (siteId && !open && all.length === 0) return null;
  if (siteId && open && open.site_id !== siteId) return null;

  const press = async (kind: 'in' | 'out') => {
    setMsg(null); setBusy(true);
    try {
      const pos = await readPosition();
      const extra = reason.trim().length >= 3 ? { reason: reason.trim() } : {};
      if (kind === 'in') await inM.mutateAsync(chosen === 'elsewhere' ? { ...pos, ...extra } : { ...pos, ...extra, site_id: chosen });
      else await outM.mutateAsync({ ...pos, ...extra });
    } catch (e) {
      setMsg(e instanceof Error && ['unsupported', 'denied', 'failed'].includes(e.message) ? t(`att.geo_${e.message}`) : errText(e, t));
    } finally { setBusy(false); }
  };
  const radius = list.find((s) => s.site_id === chosen)?.radius_m;

  return (
    <section className={`card sticky bottom-2 z-10 space-y-3 p-4 text-center shadow-lg md:static md:shadow-none${compact ? ' text-sm' : ''}`} data-testid="att-card">
      {open ? (
        <>
          <p data-testid="att-since">{t('att.since', { time: hhmm(open.in_at), site: open.site_code ?? t('att.elsewhere') })}</p>
          <button type="button" className="btn btn-accent w-full py-5 text-xl" data-testid="att-out" disabled={busy} onClick={() => void press('out')}>{busy ? t('att.locating') : t('att.clock_out')}</button>
        </>
      ) : list.length === 0 && !elsewhere ? (
        <p className="text-mute" data-testid={blocked ? 'att-reason' : 'att-no-sites'}>{blocked ? t(`att.reason_${blocked.reason ?? 'no_plan'}`, { start: blocked.plan_start ?? '', end: blocked.plan_end ?? '' }) : t('att.no_sites')}</p>
      ) : (
        <>
          {!siteId && (
            <label className="block text-start text-sm">{t('att.pick_site')}
              <select className="input mt-1 block w-full" data-testid="att-site" value={chosen} onChange={(e) => setSite(e.target.value)}>
                {list.map((s) => <option key={s.site_id} value={s.site_id}>{s.site_code} ({t('att.radius', { m: s.radius_m })})</option>)}
                {elsewhere && <option value="elsewhere">{t('att.elsewhere')}</option>}
              </select>
            </label>
          )}
          {radius !== undefined && <p className="text-sm text-mute" data-testid="att-range">{t('att.range_note', { m: radius })}</p>}
          <label className="block text-start text-sm">{t('att.off_site_reason')}
            <input className="input mt-1 block w-full" data-testid="att-reason-input" value={reason} onChange={(e) => setReason(e.target.value)} placeholder={t('att.off_site_reason_hint')} />
          </label>
          {chosen === 'elsewhere' && <p className="text-sm text-mute" data-testid="att-elsewhere-note">{t('att.elsewhere_note')}</p>}
          <button type="button" className="btn btn-accent w-full py-5 text-xl" data-testid="att-in" disabled={busy || !chosen || (chosen === 'elsewhere' && reason.trim().length < 3)} onClick={() => void press('in')}>{busy ? t('att.locating') : t('att.clock_in')}</button>
        </>
      )}
      {msg && <p role="alert" className="text-lateInk" data-testid="att-error">{msg}</p>}
      <p className="text-xs text-mute">{t('att.privacy')}</p>
    </section>
  );
}

/** Attendance tab: the card and the person's last 14 punches. The module is off until a System Admin turns it on in Settings > Screens > Attendance. */
export function Attendance() {
  const { t } = useTranslation();
  const today = useAttendanceToday();
  if (!today.data) return <QueryFallback queries={[today]} testid="att-loading" />;
  if (!today.data.enabled) return <p className="card p-4 text-mute" data-testid="att-off">{t('att.off')}</p>;
  return (
    <div className="mx-auto max-w-md space-y-4" data-testid="page-attendance">
      <header><h1 className="text-xl font-bold">{t('att.title')}</h1><p className="text-sm text-mute">{t('att.note')}</p></header>
      <AttendanceClockCard />
      <section className="card p-4">
        <h2 className="font-bold">{t('att.recent')}</h2>
        {today.data.recent.length === 0 ? <p className="text-sm text-mute" data-testid="att-none">{t('att.none')}</p>
          : <ul className="divide-y">{today.data.recent.map((e) => <AttendanceRow key={e.id} e={e} />)}</ul>}
      </section>
    </div>
  );
}
