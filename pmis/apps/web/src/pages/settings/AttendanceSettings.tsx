import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { API_BASE } from '@/api/client';
import { attendanceCsvUrl, useAdjustAttendance, useAttendanceConfig, useAttendanceDaily, useAttendanceExceptions, useDecideAttendance, useSaveAttendanceConfig, type AttendanceConfig, type AttendanceEntry } from '@/api/attendance';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';

const today = () => new Date().toISOString().slice(0, 10);

/**
 * Administration > Settings > Screens > Attendance (M4, setting attendance.config, contract 0.15.9416): the switch (off by default), the radius (default 50 m, per-site
 * override), what happens beyond it, the accuracy floor and the shifts. Saved with a reason and an audit row. Below: the daily report, off-site decisions and the payroll file.
 */
export function AttendanceSettings() {
  const q = useAttendanceConfig();
  if (!q.data) return <QueryFallback queries={[q]} testid="atts-loading" />;
  return (
    <div className="space-y-4" data-testid="page-atts">
      <ConfigCard key={q.data.version} c={q.data} />
      <ExceptionsCard />
      <DailyCard />
      <PayrollCard />
    </div>
  );
}

function ConfigCard({ c }: { c: AttendanceConfig }) {
  const { t } = useTranslation();
  const toast = useToast();
  const save = useSaveAttendanceConfig();
  const [v, setV] = useState({ enabled: c.enabled, clockIn: c.clock_in_enabled, clockOut: c.clock_out_enabled, radius: String(c.radius_m), beyond: c.beyond_radius, approval: c.off_site_approval,
    reasonRequired: c.off_site_reason_required, offSiteClock: c.off_site_clock_enabled ?? false, floor: String(c.accuracy_floor_m), offline: c.offline_queue_enabled, offlineAge: String(c.offline_max_age_hours),
    futureTol: String(c.captured_at_future_tolerance_min), notify: c.notifications_enabled, notifyApprover: c.notify_approver_on_off_site, notifyEmployee: c.notify_employee_on_decision,
    shift: c.shifts[0] ?? { code: 'day', start: '08:00', end: '16:00', grace_min: 15 }, overrides: Object.entries(c.site_radius).map(([id, m]) => `${id}=${m}`).join('\n') });
  const [open, setOpen] = useState(false);
  const num = (s: string, a: number, b: number) => /^\d{1,4}$/.test(s) && Number(s) >= a && Number(s) <= b;
  const parsed = v.overrides.split('\n').map((l) => l.trim()).filter(Boolean).map((l) => l.split('='));
  const ovOk = parsed.every((p) => p.length === 2 && /^[0-9a-f-]{36}$/.test(p[0]!.trim()) && num(p[1]!.trim(), 5, 5000));
  const timeOk = (s: string) => /^([01]\d|2[0-3]):[0-5]\d$/.test(s);
  const bad = !num(v.radius, 5, 5000) || !num(v.floor, 5, 1000) || !num(v.offlineAge, 1, 168) || !/^\d{1,2}$/.test(v.futureTol) || Number(v.futureTol) > 60 || !ovOk || !timeOk(v.shift.start) || !timeOk(v.shift.end);
  const body = { enabled: v.enabled, clock_in_enabled: v.clockIn, clock_out_enabled: v.clockOut, radius_m: Number(v.radius), beyond_radius: v.beyond, off_site_approval: v.approval,
    off_site_clock_enabled: v.offSiteClock, off_site_reason_required: v.reasonRequired, accuracy_floor_m: Number(v.floor), offline_queue_enabled: v.offline, offline_max_age_hours: Number(v.offlineAge),
    captured_at_future_tolerance_min: Number(v.futureTol), notifications_enabled: v.notify, notify_approver_on_off_site: v.notifyApprover,
    notify_employee_on_decision: v.notifyEmployee, audit_enabled: true as const,
    site_radius: Object.fromEntries(parsed.map((p) => [p[0]!.trim(), Number(p[1]!.trim())])), shifts: [{ ...v.shift, grace_min: v.shift.grace_min ?? 15 }, ...c.shifts.slice(1)] };
  return (
    <section className="card space-y-3 p-4">
      <div><h2 className="font-bold">{t('atts.title')}</h2><p className="text-sm text-mute">{t('atts.note')}</p></div>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" data-testid="atts-enabled" checked={v.enabled} onChange={(e) => setV({ ...v, enabled: e.target.checked })} />{t('atts.enabled')}</label>
      <div className="flex flex-wrap gap-3">
        <label className="text-sm">{t('atts.radius')}<input inputMode="numeric" className="input mt-1 block w-28" data-testid="atts-radius" value={v.radius} onChange={(e) => setV({ ...v, radius: e.target.value })} /></label>
        <label className="text-sm">{t('atts.floor')}<input inputMode="numeric" className="input mt-1 block w-28" data-testid="atts-floor" value={v.floor} onChange={(e) => setV({ ...v, floor: e.target.value })} /></label>
        <label className="text-sm">{t('atts.beyond')}
          <select className="input mt-1 block" data-testid="atts-beyond" value={v.beyond} onChange={(e) => setV({ ...v, beyond: e.target.value as AttendanceConfig['beyond_radius'] })}>
            <option value="refuse">{t('atts.refuse')}</option><option value="mark_off_site">{t('atts.mark')}</option>
          </select>
        </label>
      </div>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" data-testid="atts-approval" checked={v.approval} onChange={(e) => setV({ ...v, approval: e.target.checked })} />{t('atts.approval')}</label>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" data-testid="atts-off-site-clock" checked={v.offSiteClock} onChange={(e) => setV({ ...v, offSiteClock: e.target.checked })} />{t('atts.off_site_clock')}</label>
      <p className="text-xs text-mute">{t('atts.off_site_clock_note')}</p>
      <div className="flex flex-wrap gap-x-5 gap-y-2">
        {([['clockIn', 'atts-clock-in', 'atts.clock_in_enabled'], ['clockOut', 'atts-clock-out', 'atts.clock_out_enabled'], ['reasonRequired', 'atts-reason-required', 'atts.reason_required'],
           ['offline', 'atts-offline', 'atts.offline_queue'], ['notify', 'atts-notify', 'atts.notifications'], ['notifyApprover', 'atts-notify-approver', 'atts.notify_approver'],
           ['notifyEmployee', 'atts-notify-employee', 'atts.notify_employee']] as const).map(([key, testid, label]) => (
          <label key={key} className="flex items-center gap-2 text-sm"><input type="checkbox" data-testid={testid} checked={v[key]} onChange={(e) => setV({ ...v, [key]: e.target.checked })} />{t(label)}</label>
        ))}
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" data-testid="atts-audit" checked disabled />{t('atts.audit')}</label>
      </div>
      <div className="flex flex-wrap gap-3">
        <label className="text-sm">{t('atts.offline_age')}<input inputMode="numeric" className="input mt-1 block w-28" data-testid="atts-offline-age" value={v.offlineAge} onChange={(e) => setV({ ...v, offlineAge: e.target.value })} /></label>
        <label className="text-sm">{t('atts.future_tol')}<input inputMode="numeric" className="input mt-1 block w-28" data-testid="atts-future-tol" value={v.futureTol} onChange={(e) => setV({ ...v, futureTol: e.target.value })} /></label>
      </div>
      <p className="text-xs text-mute">{t('atts.notifications_note')}</p>
      <div className="flex flex-wrap gap-3">
        <label className="text-sm">{t('atts.shift_start')}<input className="input mt-1 block w-24" data-testid="atts-start" value={v.shift.start} onChange={(e) => setV({ ...v, shift: { ...v.shift, start: e.target.value } })} /></label>
        <label className="text-sm">{t('atts.shift_end')}<input className="input mt-1 block w-24" data-testid="atts-end" value={v.shift.end} onChange={(e) => setV({ ...v, shift: { ...v.shift, end: e.target.value } })} /></label>
      </div>
      <label className="block text-sm">{t('atts.overrides')}
        <textarea className="input mt-1 block w-full" rows={3} data-testid="atts-overrides" value={v.overrides} onChange={(e) => setV({ ...v, overrides: e.target.value })} />
      </label>
      <button type="button" className="btn btn-accent" data-testid="atts-save" disabled={bad} onClick={() => setOpen(true)}>{t('common.save')}</button>
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="atts-dialog" title={t('atts.title')} busy={save.isPending} error={save.isError ? errText(save.error, t) : null}
          onSubmit={(reason) => save.mutate({ version: c.version, body: { ...body, reason } }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); } })} />
      )}
    </section>
  );
}

function DailyCard() {
  const { t } = useTranslation();
  const [date, setDate] = useState(today());
  const q = useAttendanceDaily(date);
  const decide = useDecideAttendance();
  const [pick, setPick] = useState<{ id: string; approve: boolean } | null>(null);
  const adjust = useAdjustAttendance();
  const [adj, setAdj] = useState<{ e: AttendanceEntry; inAt: string; outAt: string } | null>(null);
  const local = (iso: string | null) => (iso ? new Date(new Date(iso).getTime() - new Date(iso).getTimezoneOffset() * 60000).toISOString().slice(0, 16) : '');
  return (
    <section className="card space-y-3 p-4" data-testid="atts-daily">
      <h2 className="font-bold">{t('atts.daily')}</h2>
      <input type="date" className="input" data-testid="atts-date" value={date} onChange={(e) => e.target.value && setDate(e.target.value)} />
      {!q.data ? <QueryFallback queries={[q]} testid="atts-daily-loading" /> : (
        <>
          <p className="text-sm text-mute" data-testid="atts-day-kind">{q.data.holiday ? t('atts.holiday', { name: q.data.holiday }) : q.data.is_workday ? t('atts.workday') : t('atts.weekend')}</p>
          {q.data.rows.length === 0 ? <p className="text-sm text-mute" data-testid="atts-daily-empty">{t('atts.daily_empty')}</p> : (
            <div className="overflow-x-auto"><table className="w-full text-sm"><thead><tr><th className="text-start">{t('atts.person')}</th><th>{t('atts.site')}</th><th>{t('atts.in')}</th><th>{t('atts.out')}</th><th>{t('atts.late')}</th><th /></tr></thead>
              <tbody>{q.data.rows.map((r) => (
                <tr key={r.id} data-testid={`atts-row-${r.id}`}>
                  <td>{r.display_name}</td><td>{r.site_code}</td><td>{new Date(r.in_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</td>
                  <td>{r.out_at ? new Date(r.out_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '-'}</td><td>{r.late_min ?? 0}</td>
                  <td>{r.approval === 'pending' ? (<>
                    <button type="button" className="btn" data-testid={`atts-approve-${r.id}`} onClick={() => setPick({ id: r.id, approve: true })}>{t('atts.approve')}</button>
                    <button type="button" className="btn" data-testid={`atts-reject-${r.id}`} onClick={() => setPick({ id: r.id, approve: false })}>{t('atts.reject')}</button></>) : !r.in_on_site ? t(`att.approval_${r.approval}`) : ''}
                    {r.out_at && <button type="button" className="btn" data-testid={`atts-adjust-${r.id}`} onClick={() => setAdj({ e: r, inAt: local(r.in_at), outAt: local(r.out_at) })}>{t('atts.adjust')}</button>}</td>
                </tr>))}</tbody></table></div>
          )}
        </>
      )}
      {adj && (
        <FormDialog open onClose={() => setAdj(null)} testid="atts-adjust" title={t('atts.adjust')} busy={adjust.isPending} error={adjust.isError ? errText(adjust.error, t) : null}
          onSubmit={(reason) => adjust.mutate({ id: adj.e.id, in_at: new Date(adj.inAt).toISOString(), out_at: new Date(adj.outAt).toISOString(), reason }, { onSuccess: () => setAdj(null) })}>
          <label className="block text-sm">{t('atts.in')}<input type="datetime-local" className="input mt-1 block" data-testid="atts-adjust-in" value={adj.inAt} onChange={(e) => setAdj({ ...adj, inAt: e.target.value })} /></label>
          <label className="block text-sm">{t('atts.out')}<input type="datetime-local" className="input mt-1 block" data-testid="atts-adjust-out" value={adj.outAt} onChange={(e) => setAdj({ ...adj, outAt: e.target.value })} /></label>
          <p className="text-xs text-mute">{t('atts.adjust_note')}</p>
        </FormDialog>
      )}
      {pick && (
        <FormDialog open onClose={() => setPick(null)} testid="atts-decide" title={t(pick.approve ? 'atts.approve' : 'atts.reject')} busy={decide.isPending} error={decide.isError ? errText(decide.error, t) : null}
          onSubmit={(note) => decide.mutate({ ...pick, note }, { onSuccess: () => setPick(null) })} />
      )}
    </section>
  );
}

function ExceptionsCard() {
  const { t } = useTranslation();
  const [{ from, to }] = useState(() => ({ to: today(), from: new Date(Date.now() - 6 * 86400000).toISOString().slice(0, 10) }));
  const q = useAttendanceExceptions(from, to);
  return (
    <section className="card space-y-3 p-4" data-testid="atts-exceptions">
      <div><h2 className="font-bold">{t('atts.exceptions')}</h2><p className="text-sm text-mute">{t('atts.exceptions_note')}</p></div>
      {!q.data ? <QueryFallback queries={[q]} testid="atts-exc-loading" /> : q.data.items.length === 0 ? <p className="text-sm text-mute" data-testid="atts-exc-empty">{t('atts.exceptions_empty')}</p> : (
        <ul className="divide-y text-sm">{q.data.items.map((e) => (
          <li key={e.id} className="flex flex-wrap items-center justify-between gap-2 py-2" data-testid={`atts-exc-${e.id}`}>
            <span className="font-medium">{e.display_name} <span className="text-mute">{e.site_code} {e.local_date}</span></span>
            <span className="flex flex-wrap gap-1">{e.reasons.map((r) => <span key={r} className="chip bg-card2">{t(`atts.reason_${r}`)}</span>)}</span>
          </li>))}</ul>
      )}
    </section>
  );
}

function PayrollCard() {
  const { t } = useTranslation();
  const [month, setMonth] = useState(today().slice(0, 7));
  return (
    <section className="card space-y-3 p-4" data-testid="atts-payroll">
      <h2 className="font-bold">{t('atts.payroll')}</h2>
      <p className="text-sm text-mute">{t('atts.payroll_note')}</p>
      <input type="month" className="input" data-testid="atts-month" value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} />
      <a className="btn" data-testid="atts-csv" href={attendanceCsvUrl(API_BASE, month)} download>{t('atts.download')}</a>
    </section>
  );
}
