import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { API_BASE } from '@/api/client';
import { attendanceCsvUrl, useAttendanceHolidays, useAdjustAttendance, useAttendanceConfig, useAttendanceDaily, useAttendanceExceptions, useAttendanceRegister, useDecideAttendance, useSaveAttendanceConfig, useSetAttendanceLinkage, type AttendanceConfig, type AttendanceEntry, type AttendancePmoLinkage } from '@/api/attendance';
import { useProjectDirectory } from '@/api/projects';
import { useSiteTasks } from '@/api/sites';
import { AttendanceApprovals } from './AttendanceApprovals';
import { attendanceDistanceCsvUrl, useAttendanceDistanceReport, useAttendanceFieldAskDraft, useAttendanceFieldLinkConfig, useSaveAttendanceFieldLinkConfig, type AttendanceFieldLinkConfig } from '@/api/attendanceFieldLink';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { UnsavedGuard } from '@/lib/unsavedGuard';
import { Select } from '@/components/ui/Select';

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
      <ShiftsCard key={`s${q.data.version}`} c={q.data} />
      <HolidaysCard />
      <AttendanceApprovals />
      <ExceptionsCard />
      <DailyCard />
      <RegisterCard />
      <PayrollCard />
      <FieldLinkCard />
      <DistanceReportCard />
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
          <Select className="input mt-1 block" data-testid="atts-beyond" value={v.beyond} onChange={(e) => setV({ ...v, beyond: e.target.value as AttendanceConfig['beyond_radius'] })}>
            <option value="refuse">{t('atts.refuse')}</option><option value="mark_off_site">{t('atts.mark')}</option>
          </Select>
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
  const { t, i18n } = useTranslation();
  const isAr = i18n.language.startsWith('ar');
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
          <p className="text-sm text-mute" data-testid="atts-day-kind">{q.data.holiday ? t('atts.holiday', { name: (isAr && q.data.holiday_ar) || q.data.holiday }) + (q.data.holiday_kind ? ` (${q.data.holiday_kind})` : '') : q.data.is_workday ? t('atts.workday') : t('atts.weekend')}</p>
          {(q.data.not_punched?.length ?? 0) > 0 && <p className="text-sm" data-testid="atts-not-punched">{t('atts.not_punched', { names: q.data.not_punched!.map((x) => x.display_name).join(', ') })}</p>}
          {q.data.rows.length === 0 ? <p className="text-sm text-mute" data-testid="atts-daily-empty">{t('atts.daily_empty')}</p> : (
            <div className="overflow-x-auto"><table className="w-full text-sm">
  <caption className="sr-only">{t('atts.daily')}</caption><thead><tr><th className="text-start">{t('atts.person')}</th><th>{t('atts.site')}</th><th>{t('atts.in')}</th><th>{t('atts.out')}</th><th>{t('atts.late')}</th><th /></tr></thead>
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

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
interface LinkRow { kind: 'attendance' | 'timesheet'; id: string; personId: string; personName: string; label: string; siteId: string | null; taskId: string | null; projectId: string | null; linkage: AttendancePmoLinkage }

/** PMO register (9490): the one central register, with assign/clear of the all-or-none linkage per row.
 * This screen is admin.settings, the same grant the linkage door requires; the door re-validates every
 * reference (project, plan item of that project, responsible = the person of the row) and audits. */
function RegisterCard() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const [{ from, to }, setRange] = useState(() => ({ to: today(), from: new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10) }));
  const q = useAttendanceRegister('pmo', undefined, from, to);
  const directory = useProjectDirectory();
  const setLink = useSetAttendanceLinkage();
  const [sel, setSel] = useState<LinkRow | null>(null);
  const [form, setForm] = useState({ project: '', plan: '', request: '', due: '' });
  const [confirmClear, setConfirmClear] = useState(false);
  const siteTasks = useSiteTasks(sel?.siteId ?? '', null, !!sel?.siteId);
  const tasks = (siteTasks.data?.stages ?? []).flatMap((st) => st.tasks);
  const projects = (directory.data?.projects ?? []).filter((x) => x.is_active);
  const rows: LinkRow[] = q.data ? [
    ...q.data.items.map((e) => ({ kind: 'attendance' as const, id: e.id, personId: e.user_id, personName: e.display_name ?? '', label: `${e.site_code ?? ''} ${e.local_date}`, siteId: e.site_id, taskId: e.task_id, projectId: e.project_id, linkage: e.linkage })),
    ...q.data.timesheets.items.map((w) => ({ kind: 'timesheet' as const, id: w.id, personId: w.person_id, personName: w.display_name, label: w.week_start, siteId: null, taskId: null, projectId: null, linkage: w.linkage })),
  ] : [];
  const open = (r: LinkRow) => { setSel(r); setConfirmClear(false); setForm({ project: r.linkage.project_ref ?? r.projectId ?? '', plan: r.linkage.plan_item_ref ?? r.taskId ?? '', request: r.linkage.pmo_request_ref ?? '', due: r.linkage.due_date ?? '' }); };
  const dirty = !!sel && (form.project !== (sel.linkage.project_ref ?? sel.projectId ?? '') || form.plan !== (sel.linkage.plan_item_ref ?? sel.taskId ?? '') || form.request !== (sel.linkage.pmo_request_ref ?? '') || form.due !== (sel.linkage.due_date ?? ''));
  const valid = !!sel && UUID.test(form.project) && UUID.test(form.plan) && form.request.trim().length >= 3 && form.request.trim().length <= 200 && /^\d{4}-\d{2}-\d{2}$/.test(form.due);
  const assign = () => { if (!sel || !valid) return; setLink.mutate({ kind: sel.kind, id: sel.id, project_id: form.project, plan_item_id: form.plan, pmo_request_ref: form.request.trim(), responsible_id: sel.personId, due_date: form.due }, { onSuccess: () => { toast(t('att.linkage_saved')); setSel(null); } }); };
  const clear = () => { if (!sel) return; setLink.mutate({ kind: sel.kind, id: sel.id, project_id: null, plan_item_id: null, pmo_request_ref: null, responsible_id: null, due_date: null }, { onSuccess: () => { toast(t('att.linkage_cleared')); setSel(null); } }); };
  return (
    <section className="card space-y-3 p-4" data-testid="atts-register">
      <UnsavedGuard scope="settings" dirty={dirty} label={t('ui.guard_settings')} />
      <div><h2 className="font-bold">{t('att.register_pmo')}</h2><p className="text-sm text-mute">{t('att.linkage_note')}</p></div>
      <div className="flex flex-wrap gap-3">
        <input type="date" className="input" data-testid="atts-register-from" value={from} onChange={(e) => e.target.value && setRange({ from: e.target.value, to })} />
        <input type="date" className="input" data-testid="atts-register-to" value={to} onChange={(e) => e.target.value && setRange({ from, to: e.target.value })} />
      </div>
      {!q.data ? <QueryFallback queries={[q]} testid="atts-register-loading" /> : rows.length === 0 ? <p className="text-sm text-mute" data-testid="atts-register-empty">{t('att.linkage_empty')}</p> : (
        <ul className="divide-y text-sm">{rows.map((r) => (
          <li key={`${r.kind}-${r.id}`} className="flex flex-wrap items-center justify-between gap-2 py-2" data-testid={`atts-register-row-${r.kind}-${r.id}`}>
            <span className="font-medium">{r.personName} <span className="text-mute">{r.label}</span></span>
            <span className="flex items-center gap-2">
              <span className="chip bg-card2">{r.linkage.project_ref ? t('att.linkage_linked') : t('att.linkage_unlinked')}</span>
              <button type="button" className="btn" data-testid={`atts-linkage-open-${r.kind}-${r.id}`} onClick={() => open(r)}>{t('att.linkage_title')}</button>
            </span>
          </li>))}</ul>
      )}
      {sel && (
        <div className="space-y-3 rounded border p-3" data-testid="atts-linkage-form">
          <h3 className="font-bold">{t('att.linkage_title')}: {sel.personName} <span className="text-mute">{sel.label}</span></h3>
          <div className="flex flex-wrap gap-3">
            <label className="text-sm">{t('att.linkage_project')}
              {projects.length > 0 ? (
                <Select className="input mt-1 block" data-testid="atts-linkage-project" value={form.project} onChange={(e) => setForm({ ...form, project: e.target.value, plan: '' })}>
                  <option value="">{t('att.linkage_choose')}</option>
                  {projects.map((x) => <option key={x.id} value={x.id}>{x.code} {(i18n.language.startsWith('ar') && x.name_ar) || x.name_en}</option>)}
                </Select>
              ) : <input className="input mt-1 block w-72" data-testid="atts-linkage-project" value={form.project} onChange={(e) => setForm({ ...form, project: e.target.value, plan: '' })} />}
            </label>
            <label className="text-sm">{t('att.linkage_plan_item')}
              {tasks.length > 0 ? (
                <Select className="input mt-1 block" data-testid="atts-linkage-plan" value={form.plan} onChange={(e) => setForm({ ...form, plan: e.target.value })}>
                  <option value="">{t('att.linkage_choose')}</option>
                  {tasks.map((x) => <option key={x.id} value={x.id}>{x.task_code} {(i18n.language.startsWith('ar') && x.name_ar) || x.name_en}</option>)}
                </Select>
              ) : <input className="input mt-1 block w-72" data-testid="atts-linkage-plan" value={form.plan} onChange={(e) => setForm({ ...form, plan: e.target.value })} />}
            </label>
            <label className="text-sm">{t('att.linkage_request')}<input className="input mt-1 block w-56" data-testid="atts-linkage-request" value={form.request} onChange={(e) => setForm({ ...form, request: e.target.value })} /></label>
            <label className="text-sm">{t('att.linkage_due')}<input type="date" className="input mt-1 block" data-testid="atts-linkage-due" value={form.due} onChange={(e) => setForm({ ...form, due: e.target.value })} /></label>
            <span className="text-sm">{t('att.linkage_responsible')}<span className="mt-1 block font-medium" data-testid="atts-linkage-responsible">{sel.personName}</span></span>
          </div>
          {setLink.isError && <p role="alert" className="text-lateInk">{errText(setLink.error, t)}</p>}
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn btn-accent" data-testid="atts-linkage-assign" disabled={!valid || setLink.isPending} onClick={assign}>{t('att.linkage_assign')}</button>
            {sel.linkage.project_ref && !confirmClear && <button type="button" className="btn" data-testid="atts-linkage-clear" disabled={setLink.isPending} onClick={() => setConfirmClear(true)}>{t('att.linkage_clear')}</button>}
            {sel.linkage.project_ref && confirmClear && <button type="button" className="btn" data-testid="atts-linkage-clear-confirm" disabled={setLink.isPending} onClick={clear}>{t('att.linkage_clear_confirm')}</button>}
            <button type="button" className="btn" data-testid="atts-linkage-cancel" onClick={() => setSel(null)}>{t('common.cancel')}</button>
          </div>
        </div>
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

const SHIFT_CODE = /^[a-z][a-z0-9_]{0,23}$/;
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

/** M8: every shift with its name (EN, AR), who works which shift, and what a punch on a holiday does. Saved with a reason through the same setting. */
function ShiftsCard({ c }: { c: AttendanceConfig }) {
  const { t } = useTranslation();
  const toast = useToast();
  const save = useSaveAttendanceConfig();
  const [shifts, setShifts] = useState(c.shifts.map((x) => ({ ...x, grace_min: x.grace_min ?? 15, name_en: x.name_en ?? '', name_ar: x.name_ar ?? '' })));
  const [assign, setAssign] = useState(Object.entries(c.shift_assign).map(([u, s]) => `${u}=${s}`).join('\n'));
  const [hol, setHol] = useState(c.holiday_clock_in);
  const [open, setOpen] = useState(false);
  const rows = assign.split('\n').map((l) => l.trim()).filter(Boolean).map((l) => l.split('='));
  const codes = shifts.map((x) => x.code);
  const assignOk = rows.every((r) => r.length === 2 && /^[0-9a-f-]{36}$/.test(r[0]!.trim()) && codes.includes(r[1]!.trim()));
  const bad = !assignOk || new Set(codes).size !== codes.length || shifts.some((x) => !SHIFT_CODE.test(x.code) || !HHMM.test(x.start) || !HHMM.test(x.end) || !/^\d{1,3}$/.test(String(x.grace_min)) || Number(x.grace_min) > 120 || x.name_en.length > 60 || x.name_ar.length > 60);
  const set = (i: number, patch: Partial<(typeof shifts)[number]>) => setShifts(shifts.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  const body = {
    shifts: shifts.map((x) => ({ code: x.code, start: x.start, end: x.end, grace_min: Number(x.grace_min), name_en: x.name_en.trim() || null, name_ar: x.name_ar.trim() || null })),
    shift_assign: Object.fromEntries(rows.map((r) => [r[0]!.trim(), r[1]!.trim()])), holiday_clock_in: hol,
  };
  return (
    <section className="card space-y-3 p-4" data-testid="atts-shifts">
      <div><h2 className="font-bold">{t('atts.shifts')}</h2><p className="text-sm text-mute">{t('atts.shifts_note')}</p></div>
      {shifts.map((x, i) => (
        <div key={i} className="flex flex-wrap items-end gap-2" data-testid={`atts-shift-${i}`}>
          <label className="text-sm">{t('atts.shift_code')}<input className="input mt-1 block w-24" data-testid={`atts-shift-code-${i}`} value={x.code} onChange={(e) => set(i, { code: e.target.value })} /></label>
          <label className="text-sm">{t('atts.shift_name_en')}<input className="input mt-1 block w-36" data-testid={`atts-shift-en-${i}`} value={x.name_en} onChange={(e) => set(i, { name_en: e.target.value })} /></label>
          <label className="text-sm">{t('atts.shift_name_ar')}<input className="input mt-1 block w-36" dir="rtl" data-testid={`atts-shift-ar-${i}`} value={x.name_ar} onChange={(e) => set(i, { name_ar: e.target.value })} /></label>
          <label className="text-sm">{t('atts.shift_start')}<input className="input mt-1 block w-20" data-testid={`atts-shift-start-${i}`} value={x.start} onChange={(e) => set(i, { start: e.target.value })} /></label>
          <label className="text-sm">{t('atts.shift_end')}<input className="input mt-1 block w-20" data-testid={`atts-shift-end-${i}`} value={x.end} onChange={(e) => set(i, { end: e.target.value })} /></label>
          <label className="text-sm">{t('atts.shift_grace')}<input inputMode="numeric" className="input mt-1 block w-16" data-testid={`atts-shift-grace-${i}`} value={String(x.grace_min)} onChange={(e) => set(i, { grace_min: e.target.value as unknown as number })} /></label>
          {shifts.length > 1 && <button type="button" className="btn" data-testid={`atts-shift-del-${i}`} onClick={() => setShifts(shifts.filter((_, j) => j !== i))}>{t('common.remove')}</button>}
          {x.end < x.start && <span className="text-xs text-mute">{t('atts.shift_overnight')}</span>}
        </div>
      ))}
      {shifts.length < 6 && <button type="button" className="btn" data-testid="atts-shift-add" onClick={() => setShifts([...shifts, { code: `shift${shifts.length + 1}`, start: '16:00', end: '23:59', grace_min: 15, name_en: '', name_ar: '' }])}>{t('atts.shift_add')}</button>}
      <label className="block text-sm">{t('atts.assign')}
        <textarea className="input mt-1 block w-full" rows={3} data-testid="atts-assign" value={assign} onChange={(e) => setAssign(e.target.value)} />
      </label>
      <label className="block text-sm">{t('atts.holiday_clock_in')}
        <Select className="input mt-1 block" data-testid="atts-holiday-mode" value={hol} onChange={(e) => setHol(e.target.value as AttendanceConfig['holiday_clock_in'])}>
          <option value="allow">{t('atts.holiday_allow')}</option><option value="flag">{t('atts.holiday_flag')}</option>
        </Select>
      </label>
      <button type="button" className="btn btn-accent" data-testid="atts-shifts-save" disabled={bad} onClick={() => setOpen(true)}>{t('common.save')}</button>
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="atts-shifts-dialog" title={t('atts.shifts')} busy={save.isPending} error={save.isError ? errText(save.error, t) : null}
          onSubmit={(reason) => save.mutate({ version: c.version, body: { ...body, reason } }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); } })} />
      )}
    </section>
  );
}

/** M8: the holidays the reports use. They come from Settings > Calendar (the default work calendar); nothing is copied or edited here. */
function HolidaysCard() {
  const { t, i18n } = useTranslation();
  const isAr = i18n.language.startsWith('ar');
  const [year, setYear] = useState(new Date().getFullYear());
  const q = useAttendanceHolidays(year);
  return (
    <section className="card space-y-3 p-4" data-testid="atts-holidays">
      <div><h2 className="font-bold">{t('atts.holidays')}</h2><p className="text-sm text-mute">{t('atts.holidays_note')}</p></div>
      <div className="flex items-center gap-2">
        <button type="button" className="btn" data-testid="atts-year-prev" onClick={() => setYear(year - 1)}>{'‹'}</button>
        <span className="font-mono" data-testid="atts-year">{year}</span>
        <button type="button" className="btn" data-testid="atts-year-next" onClick={() => setYear(year + 1)}>{'›'}</button>
      </div>
      {!q.data ? <QueryFallback queries={[q]} testid="atts-holidays-loading" /> : q.data.items.length === 0 ? <p className="text-sm text-mute" data-testid="atts-holidays-empty">{t('atts.holidays_empty')}</p> : (
        <ul className="space-y-1 text-sm">{q.data.items.map((h) => (
          <li key={`${h.date}${h.name}`} data-testid="atts-holiday-row"><span className="font-mono">{h.date}</span> {(isAr && h.name_ar) || h.name}{h.kind ? ` (${h.kind})` : ''}{h.tentative ? ` ${t('atts.tentative')}` : ''}</li>
        ))}</ul>
      )}
    </section>
  );
}

/** ISDP-07 field link settings (attendance.config.field_link, off by default) and the aggregated
 * distance report. Saved with a reason, If-Match and an audit row, like every attendance setting. */
function FieldLinkCard() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useAttendanceFieldLinkConfig();
  const save = useSaveAttendanceFieldLinkConfig();
  const [open, setOpen] = useState(false);
  const [v, setV] = useState<Record<string, boolean | string> | null>(null);
  if (!q.data) return null;
  const c = q.data.field_link;
  const cur = v ?? { ...c, max_team_count: String(c.max_team_count), link_window_days: String(c.link_window_days) };
  const set = (k: string, val: boolean | string) => setV({ ...cur, [k]: val });
  const boolKeys = ['enabled', 'require_task', 'require_site', 'require_ptw', 'require_ehs_photo',
    'require_contractor_team', 'require_team_count', 'require_ptw_valid_on_punch_date', 'require_team_active',
    'offline_enabled', 'notify_on_link', 'notify_out_of_range', 'auto_flag_out_of_range',
    'distance_report_enabled', 'ai_draft_enabled'] as const;
  const bad = !/^\d{1,3}$/.test(String(cur.max_team_count)) || Number(cur.max_team_count) < 1 || Number(cur.max_team_count) > 500
    || !/^\d{1,2}$/.test(String(cur.link_window_days)) || Number(cur.link_window_days) < 1 || Number(cur.link_window_days) > 31;
  const body: Partial<AttendanceFieldLinkConfig> = { ...Object.fromEntries(boolKeys.map((k) => [k, cur[k] === true])),
    max_team_count: Number(cur.max_team_count), link_window_days: Number(cur.link_window_days) };
  return (
    <section className="card space-y-3 p-4" data-testid="atts-field-link">
      <div><h2 className="font-bold">{t('attfl.settings_title')}</h2><p className="text-sm text-mute">{t('attfl.settings_note')}</p></div>
      <div className="flex flex-wrap gap-x-5 gap-y-2">
        {boolKeys.map((k) => (
          <label key={k} className="flex items-center gap-2 text-sm">
            <input type="checkbox" data-testid={`atts-fl-${k}`} checked={cur[k] === true} onChange={(e) => set(k, e.target.checked)} />
            {t(`attfl.cfg_${k}`)}
          </label>
        ))}
      </div>
      <div className="flex flex-wrap gap-3">
        <label className="text-sm">{t('attfl.cfg_max_team_count')}
          <input inputMode="numeric" className="input mt-1 block w-28" data-testid="atts-fl-max-team" value={String(cur.max_team_count)} onChange={(e) => set('max_team_count', e.target.value)} /></label>
        <label className="text-sm">{t('attfl.cfg_link_window_days')}
          <input inputMode="numeric" className="input mt-1 block w-28" data-testid="atts-fl-window" value={String(cur.link_window_days)} onChange={(e) => set('link_window_days', e.target.value)} /></label>
      </div>
      <button type="button" className="btn btn-accent" data-testid="atts-fl-save" disabled={bad} onClick={() => setOpen(true)}>{t('common.save')}</button>
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="atts-fl-dialog" title={t('attfl.settings_title')} busy={save.isPending} error={save.isError ? errText(save.error, t) : null}
          onSubmit={(reason) => save.mutate({ version: q.data!.version, body: { ...body, reason } }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setV(null); } })} />
      )}
    </section>
  );
}

function DistanceReportCard() {
  const { t } = useTranslation();
  const [{ from, to }, setRange] = useState(() => ({ to: today(), from: new Date(Date.now() - 29 * 86400000).toISOString().slice(0, 10) }));
  const q = useAttendanceDistanceReport(from, to);
  const ask = useAttendanceFieldAskDraft();
  const rep = q.data;
  const groupRows = (title: string, rows: { key: string; label: string; linked: number; out: number; avg: number | null; max: number | null; people: number }[]) => (
    <div>
      <h3 className="font-semibold">{title}</h3>
      <ul className="divide-y text-sm">
        {rows.map((r) => (
          <li key={r.key} className="flex flex-wrap justify-between gap-2 py-1">
            <span>{r.label}</span>
            <span className="text-mute">{t('attfl.report_line', { linked: r.linked, out: r.out, avg: r.avg ?? '—', max: r.max ?? '—', people: r.people })}</span>
          </li>
        ))}
      </ul>
    </div>
  );
  return (
    <section className="card space-y-3 p-4" data-testid="atts-distance-report">
      <div><h2 className="font-bold">{t('attfl.report_title')}</h2><p className="text-sm text-mute">{t('attfl.report_note')}</p></div>
      <div className="flex flex-wrap items-end gap-3">
        <label className="text-sm">{t('attfl.from')}<input type="date" className="input mt-1 block" data-testid="atts-dr-from" value={from} onChange={(e) => setRange({ from: e.target.value, to })} /></label>
        <label className="text-sm">{t('attfl.to')}<input type="date" className="input mt-1 block" data-testid="atts-dr-to" value={to} onChange={(e) => setRange({ from, to: e.target.value })} /></label>
        <a className="btn" data-testid="atts-dr-csv" href={attendanceDistanceCsvUrl(API_BASE, from, to)}>{t('attfl.csv')}</a>
        <button type="button" className="btn" data-testid="atts-dr-ask" disabled={ask.isPending} onClick={() => ask.mutate({ from, to })}>{t('attfl.ask_draft')}</button>
      </div>
      {rep && (
        <div className="space-y-3" data-testid="atts-dr-body">
          <p className="text-sm">{t('attfl.report_totals', {
            punches: rep.totals.punches, linked: rep.totals.linked, unlinked: rep.totals.unlinked,
            out: rep.totals.out_of_range, avg: rep.totals.avg_distance_m ?? '—', max: rep.totals.max_distance_m ?? '—',
            people: rep.totals.team_people, photos: rep.totals.ehs_photos,
            ptw: rep.totals.permits_to_work, teams: rep.totals.contractor_teams, tasks: rep.totals.tasks,
          })}</p>
          {groupRows(t('attfl.by_site'), rep.by_site.map((r) => ({ key: r.site_id ?? 'none', label: r.site_code ?? '—', linked: r.linked, out: r.out_of_range, avg: r.avg_distance_m, max: r.max_distance_m, people: r.team_people })))}
          {groupRows(t('attfl.by_day'), rep.by_day.map((r) => ({ key: r.date, label: r.date, linked: r.linked, out: r.out_of_range, avg: r.avg_distance_m, max: r.max_distance_m, people: r.team_people })))}
          {groupRows(t('attfl.by_task'), rep.by_task.map((r) => ({ key: r.task_id, label: `${r.code ?? ''} ${r.name_en ?? ''}`.trim(), linked: r.linked, out: r.out_of_range, avg: r.avg_distance_m, max: r.max_distance_m, people: r.team_people })))}
          {groupRows(t('attfl.by_ptw'), rep.by_ptw.map((r) => ({ key: r.ptw_entity_id, label: r.ptw_no ?? r.ptw_entity_id, linked: r.linked, out: r.out_of_range, avg: r.avg_distance_m, max: r.max_distance_m, people: r.team_people })))}
          {groupRows(t('attfl.by_team'), rep.by_team.map((r) => ({ key: r.team_entity_id, label: `${r.contractor_name ?? ''} — ${r.team_name ?? ''}`, linked: r.linked, out: r.out_of_range, avg: r.avg_distance_m, max: r.max_distance_m, people: r.team_people })))}
        </div>
      )}
      {ask.data && <pre className="overflow-auto text-xs" data-testid="atts-dr-ask-body">{JSON.stringify(ask.data, null, 2)}</pre>}
      {ask.isError && <p role="alert" className="text-lateInk">{errText(ask.error, t)}</p>}
    </section>
  );
}
