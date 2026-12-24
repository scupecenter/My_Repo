import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useAttendanceSites, useAttendanceToday, useClockIn, useClockOut, type AttendancePosition } from '@/api/attendance';
import { useAttendanceFieldOptions, useClockInField } from '@/api/attendanceFieldLink';
import { errText } from './FormDialog';
import { Select } from '@/components/ui/Select';

const hhmm = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

/** Reads the position once, on the press. No watch, no background tracking: the reading is used for this punch only. */
function readPosition(): Promise<Omit<AttendancePosition, 'site_id'>> {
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
  const inM = useClockIn(), outM = useClockOut(), inFieldM = useClockInField();
  const [site, setSite] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [taskId, setTaskId] = useState('');
  const [ptwId, setPtwId] = useState('');
  const [teamId, setTeamId] = useState('');
  const [teamCount, setTeamCount] = useState('');
  const [ehsId, setEhsId] = useState('');
  const open = today.data?.open ?? null;
  const all = (sites.data?.items ?? []).filter((s) => !siteId || s.site_id === siteId);
  const list = all.filter((s) => s.can_clock);
  const blocked = all.find((s) => !s.can_clock && !open);
  const elsewhere = !siteId && today.data?.off_site_clock_enabled === true;
  const chosen = siteId ?? (site || list[0]?.site_id || (elsewhere ? 'elsewhere' : ''));
  const fieldOpts = useAttendanceFieldOptions(chosen, enabled && !open);
  if (!enabled) return null;
  // On a site or task page the card appears only where the person holds an open task, or is clocked in there.
  if (siteId && !open && all.length === 0) return null;
  if (siteId && open && open.site_id !== siteId) return null;
  const fieldCfg = fieldOpts.data?.enabled ? fieldOpts.data.field_link : null;
  const fieldMissing = fieldCfg !== null && chosen !== 'elsewhere' && (
    (fieldCfg.require_task && !taskId) || (fieldCfg.require_ptw && !ptwId) ||
    (fieldCfg.require_contractor_team && !teamId) ||
    (fieldCfg.require_team_count && !(Number(teamCount) >= 1)) ||
    (fieldCfg.require_ehs_photo && !ehsId.trim()));
  const press = async (kind: 'in' | 'out') => {
    setMsg(null); setBusy(true);
    try {
      const pos = await readPosition();
      const extra = reason.trim().length >= 3 ? { reason: reason.trim() } : {};
      if (kind === 'in' && fieldCfg && chosen !== 'elsewhere') {
        await inFieldM.mutateAsync({ ...pos, ...extra, site_id: chosen,
          task_id: taskId || undefined, ptw_record_id: ptwId || undefined,
          team_record_id: teamId || undefined,
          team_count: teamCount ? Number(teamCount) : undefined,
          ehs_attachment_id: ehsId.trim() || undefined,
          link_client_action_id: crypto.randomUUID(), source: 'online' });
      } else if (kind === 'in') await inM.mutateAsync(chosen === 'elsewhere' ? { ...pos, ...extra } : { ...pos, ...extra, site_id: chosen });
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
              <Select className="input mt-1 block w-full" data-testid="att-site" value={chosen} onChange={(e) => setSite(e.target.value)}>
                {list.map((s) => <option key={s.site_id} value={s.site_id}>{s.site_code} ({t('att.radius', { m: s.radius_m })})</option>)}
                {elsewhere && <option value="elsewhere">{t('att.elsewhere')}</option>}
              </Select>
            </label>
          )}
          {radius !== undefined && <p className="text-sm text-mute" data-testid="att-range">{t('att.range_note', { m: radius })}</p>}
          {fieldCfg && chosen !== 'elsewhere' && (
            <div className="space-y-2 text-start" data-testid="att-field-link">
              <label className="block text-sm">{t('attfl.pick_task')}
                <Select className="input mt-1 block w-full" data-testid="att-task" value={taskId} onChange={(e) => setTaskId(e.target.value)}>
                  <option value="">{t('attfl.choose')}</option>
                  {(fieldOpts.data?.tasks ?? []).map((x) => <option key={x.task_id} value={x.task_id}>{x.code} — {x.name_en}</option>)}
                </Select>
              </label>
              <label className="block text-sm">{t('attfl.pick_ptw')}
                <Select className="input mt-1 block w-full" data-testid="att-ptw" value={ptwId} onChange={(e) => setPtwId(e.target.value)}>
                  <option value="">{t('attfl.choose')}</option>
                  {(fieldOpts.data?.permits_to_work ?? []).map((x) => <option key={x.record_id} value={x.record_id}>{x.ptw_no ?? x.record_id} — {x.work_type ?? ''} ({x.status ?? ''})</option>)}
                </Select>
              </label>
              <label className="block text-sm">{t('attfl.pick_team')}
                <Select className="input mt-1 block w-full" data-testid="att-team" value={teamId} onChange={(e) => setTeamId(e.target.value)}>
                  <option value="">{t('attfl.choose')}</option>
                  {(fieldOpts.data?.contractor_teams ?? []).map((x) => <option key={x.record_id} value={x.record_id}>{x.contractor_name ?? ''} — {x.team_name ?? ''}</option>)}
                </Select>
              </label>
              <label className="block text-sm">{t('attfl.team_count')}
                <input className="input mt-1 block w-full" data-testid="att-team-count" type="number" min={1} max={fieldCfg.max_team_count} value={teamCount} onChange={(e) => setTeamCount(e.target.value)} />
              </label>
              <label className="block text-sm">{t('attfl.ehs_photo')}
                <input className="input mt-1 block w-full" data-testid="att-ehs-id" value={ehsId} onChange={(e) => setEhsId(e.target.value)} placeholder={t('attfl.ehs_photo_hint')} />
              </label>
            </div>
          )}
          <label className="block text-start text-sm">{t('att.off_site_reason')}
            <input className="input mt-1 block w-full" data-testid="att-reason-input" value={reason} onChange={(e) => setReason(e.target.value)} placeholder={t('att.off_site_reason_hint')} />
          </label>
          {chosen === 'elsewhere' && <p className="text-sm text-mute" data-testid="att-elsewhere-note">{t('att.elsewhere_note')}</p>}
          <button type="button" className="btn btn-accent w-full py-5 text-xl" data-testid="att-in" disabled={busy || !chosen || fieldMissing || (chosen === 'elsewhere' && reason.trim().length < 3)} onClick={() => void press('in')}>{busy ? t('att.locating') : t('att.clock_in')}</button>
        </>
      )}
      {msg && <p role="alert" className="text-lateInk" data-testid="att-error">{msg}</p>}
      <p className="text-xs text-mute">{t('att.privacy')}</p>
    </section>
  );
}

