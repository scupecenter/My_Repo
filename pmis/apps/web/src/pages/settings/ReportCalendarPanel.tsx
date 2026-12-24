import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  useCalendarSettings, useDeleteDeliverySubscription, useDeliverySubscriptions,
  useExportSchedules, useSaveCalendarSettings, useSaveDeliverySubscription,
  useSaveExportSchedule, useScheduleCalendar,
  type CalendarOccurrence, type CalendarSettings, type DeliverySubscriptionInput,
  type ExportSchedule, type ExportScheduleInput,
} from '@/api/exportSchedules';
import { useToast } from '@/components/Toast';
import { UnsavedGuard } from '@/lib/unsavedGuard';
import { Select } from '@/components/ui/Select';

/**
 * Scheduling calendar and delivery subscriptions (11712, completed 8424):
 * a month/week calendar of the caller's schedules and subscriptions with
 * navigation, weekend/holiday/conflict/missed marks, pause/resume and
 * reschedule (send hour) from each occurrence, a self-service subscription
 * form, and every calendar setting editable by an admin (reason + If-Match).
 */
type SchedExt = ExportSchedule & {
  send_time?: number; kind?: ExportScheduleInput['kind']; recipients?: string[];
  deleted?: boolean; alert?: ExportScheduleInput['alert'];
};
const isoDay = (d: Date) => d.toISOString().slice(0, 10);
const addDays = (day: string, n: number) => isoDay(new Date(Date.parse(`${day}T00:00:00Z`) + n * 86400000));
export function ReportCalendarPanel() {
  const { t } = useTranslation();
  const toast = useToast();
  const [view, setView] = useState<'month' | 'week'>('month');
  const [anchor, setAnchor] = useState(() => isoDay(new Date()));
  const first = view === 'month' ? `${anchor.slice(0, 8)}01` : addDays(anchor, -new Date(`${anchor}T00:00:00Z`).getUTCDay());
  const gridStart = view === 'month' ? addDays(first, -new Date(`${first}T00:00:00Z`).getUTCDay()) : first;
  const gridDays = view === 'month' ? 42 : 7;
  const calendar = useScheduleCalendar(gridStart, addDays(gridStart, gridDays - 1));
  const schedules = useExportSchedules();
  const saveSchedule = useSaveExportSchedule();
  const settings = useCalendarSettings();
  const saveSettings = useSaveCalendarSettings();
  const subs = useDeliverySubscriptions();
  const saveSub = useSaveDeliverySubscription();
  const removeSub = useDeleteDeliverySubscription();
  const [form, setForm] = useState<DeliverySubscriptionInput>({
    target_kind: 'report', target_key: '', name: '', cadence: 'weekly', weekday: 1,
    send_time: 8, format: 'pdf', channel: 'in_app', digest: false,
  });
  const [reason, setReason] = useState('');
  const cfg = settings.data;
  const [draft, setDraft] = useState<Omit<CalendarSettings, 'version' | 'can_edit'> | null>(null);
  // Seed the editable draft once the settings arrive (adjusting state during
  // render, the React-recommended alternative to setState in an effect).
  if (cfg && draft === null) {
    const { version: _v, can_edit: _c, ...rest } = cfg;
    void _v; void _c;
    setDraft(rest);
  }
  const settingsDirty = !!(cfg && draft && JSON.stringify(draft) !== JSON.stringify(Object.fromEntries(Object.entries(cfg).filter(([k]) => k !== 'version' && k !== 'can_edit'))));
  const formDirty = form.name.trim() !== '' || form.target_key.trim() !== '';
  const move = (n: number) => {
    if (view === 'week') { setAnchor(addDays(anchor, n * 7)); return; }
    const d = new Date(`${anchor.slice(0, 8)}01T00:00:00Z`);
    d.setUTCMonth(d.getUTCMonth() + n);
    setAnchor(isoDay(d));
  };
  const scheduleBody = (sc: SchedExt, patch: Partial<ExportScheduleInput>): ExportScheduleInput => ({
    id: sc.id, name: sc.name, cadence: sc.cadence, spec: sc.spec ?? {}, enabled: sc.enabled,
    mail: sc.mail === true, unattended: sc.unattended === true, send_time: sc.send_time ?? 8,
    kind: sc.kind ?? 'report', recipients: sc.recipients ?? [], deleted: sc.deleted ?? false,
    ...(sc.alert ? { alert: sc.alert } : {}),
    ...(sc.cadence === 'weekly' ? { weekday: sc.weekday } : {}),
    ...(sc.cadence === 'monthly' ? { day_of_month: sc.day_of_month } : {}),
    ...patch,
  });
  const occurrenceActions = (o: CalendarOccurrence) => {
    const hour = (
      <Select className="input ms-2" value={o.send_time} aria-label={t('exportSchedules.calendar_reschedule')}
        data-testid={`es-cal-hour-${o.item_id}-${o.date}`}
        onChange={(e) => {
          const send_time = Number(e.target.value);
          if (o.kind.startsWith('subscription:')) {
            const sub = (subs.data ?? []).find((x) => x.id === o.item_id);
            if (sub) saveSub.mutate({ id: sub.id, target_kind: sub.target_kind, target_key: sub.target_key, name: sub.name, cadence: sub.cadence, weekday: sub.weekday ?? undefined, day_of_month: sub.day_of_month ?? undefined, send_time, format: sub.format, channel: sub.channel, digest: sub.digest, paused: sub.paused, definition_version: sub.definition_version ?? undefined, version_mode: sub.version_mode });
          } else {
            const sc = (schedules.data ?? []).find((x) => x.id === o.item_id) as SchedExt | undefined;
            if (sc) saveSchedule.mutate(scheduleBody(sc, { send_time }));
          }
        }}>
        {Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{String(h).padStart(2, '0')}:00</option>)}
      </Select>
    );
    if (o.kind.startsWith('subscription:')) {
      const sub = (subs.data ?? []).find((x) => x.id === o.item_id);
      if (!sub) return null;
      return (<>{hour}<button type="button" className="btn ms-2" data-testid={`es-cal-pause-${sub.id}`}
        onClick={() => saveSub.mutate({ id: sub.id, target_kind: sub.target_kind, target_key: sub.target_key, name: sub.name, cadence: sub.cadence, weekday: sub.weekday ?? undefined, day_of_month: sub.day_of_month ?? undefined, send_time: sub.send_time, format: sub.format, channel: sub.channel, digest: sub.digest, paused: !sub.paused, definition_version: sub.definition_version ?? undefined, version_mode: sub.version_mode })}>
        {sub.paused ? t('exportSchedules.resume') : t('exportSchedules.pause')}</button></>);
    }
    const sc = (schedules.data ?? []).find((x) => x.id === o.item_id) as SchedExt | undefined;
    if (!sc) return null;
    return (<>{hour}<button type="button" className="btn ms-2" data-testid={`es-cal-pause-${sc.id}`}
      onClick={() => saveSchedule.mutate(scheduleBody(sc, { enabled: !sc.enabled }))}>
      {sc.enabled ? t('exportSchedules.pause') : t('exportSchedules.resume')}</button></>);
  };
  return (
    <div className="space-y-4">
      <UnsavedGuard
        scope="settings"
        dirty={settingsDirty || formDirty}
        needsReason={settingsDirty}
        label={t('exportSchedules.calendar_title')}
        onSave={async (guardReason) => {
          try {
            if (settingsDirty && cfg && draft) {
              await saveSettings.mutateAsync({ version: cfg.version, reason: guardReason, settings: draft });
              setReason(''); setDraft(null);
            }
            if (formDirty) {
              if (!cfg?.subscriptions_enabled || !form.name.trim() || !form.target_key.trim()) return false;
              await saveSub.mutateAsync(form);
              setForm({ ...form, name: '', target_key: '' });
            }
            return true;
          } catch { return false; }
        }}
      />
      <section className="rounded border border-line p-3 text-sm" data-testid="es-calendar">
        <h3 className="font-semibold">{t('exportSchedules.calendar_title')}</h3>
        <p className="text-mute">{t('exportSchedules.calendar_hint')}</p>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className="btn" data-testid="es-cal-prev" onClick={() => move(-1)}>{t('exportSchedules.calendar_prev')}</button>
          <button type="button" className="btn" data-testid="es-cal-today" onClick={() => setAnchor(isoDay(new Date()))}>{t('exportSchedules.calendar_today')}</button>
          <button type="button" className="btn" data-testid="es-cal-next" onClick={() => move(1)}>{t('exportSchedules.calendar_next')}</button>
          <button type="button" className="btn" data-testid="es-cal-view-month" aria-pressed={view === 'month'} onClick={() => setView('month')}>{t('exportSchedules.calendar_month')}</button>
          <button type="button" className="btn" data-testid="es-cal-view-week" aria-pressed={view === 'week'} onClick={() => setView('week')}>{t('exportSchedules.calendar_week')}</button>
          <span className="font-semibold" data-testid="es-cal-window">{gridStart} — {addDays(gridStart, gridDays - 1)}</span>
        </div>
        {(calendar.data?.total ?? 0) === 0 ? <p className="text-mute" data-testid="es-calendar-none">{t('exportSchedules.calendar_none')}</p> : null}
        <div className="grid grid-cols-7 gap-1" data-testid="es-cal-grid">
          {[0, 1, 2, 3, 4, 5, 6].map((n) => <div key={n} className="font-semibold text-mute">{t(`exportSchedules.weekday_${n}`)}</div>)}
          {(calendar.data?.days ?? []).map((d) => (
            <div key={d.date} className="rounded border border-line p-1" data-testid={`es-calendar-${d.date}`}>
              <div className="font-semibold">{d.date.slice(8)}
                {d.weekend ? <span className="ms-1 text-warn">({t('exportSchedules.calendar_weekend')})</span> : null}
                {d.holiday ? <span className="ms-1 text-warn">({t('exportSchedules.calendar_holiday')})</span> : null}
              </div>
              {d.load > 0 ? <div className="text-mute">{t('exportSchedules.calendar_load', { count: d.load })}</div> : null}
              <ul className="space-y-1">
                {d.occurrences.map((o, i) => (
                  <li key={`${o.item_id}-${i}`}>
                    {String(o.send_time).padStart(2, '0')}:00 — {o.name}
                    {o.conflict ? <span className="ms-1 text-bad">({t('exportSchedules.calendar_conflict')})</span> : null}
                    {o.holiday ? <span className="ms-1 text-warn">({t('exportSchedules.calendar_holiday')})</span> : null}
                    {o.missed ? <span className="ms-1 text-bad">({t('exportSchedules.calendar_missed')})</span> : null}
                    {o.definition_version ? <span className="ms-1 text-mute">v{o.definition_version} ({o.version_mode})</span> : null}
                    {occurrenceActions(o)}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
        {(calendar.data?.missed ?? []).length > 0 && (
          <p className="text-bad" data-testid="es-calendar-missed">
            {t('exportSchedules.calendar_missed_list', { count: calendar.data!.missed.length, names: calendar.data!.missed.map((m) => m.name).join(', ') })}
          </p>
        )}
        {(calendar.data?.recipient_conflicts ?? []).length > 0 && (
          <p className="text-warn" data-testid="es-calendar-recipient-conflicts">
            {t('exportSchedules.calendar_recipient_conflicts', { count: calendar.data!.recipient_conflicts.length })}
          </p>
        )}
      </section>

      <section className="rounded border border-line p-3 text-sm" data-testid="es-subscriptions">
        <h3 className="font-semibold">{t('exportSchedules.subs_title')}</h3>
        <p className="text-mute">{cfg?.subscriptions_enabled ? t('exportSchedules.subs_hint') : t('exportSchedules.subs_off')}</p>
        {(subs.data ?? []).length === 0 ? <p className="text-mute" data-testid="es-subs-none">{t('exportSchedules.subs_none')}</p> : (
          <ul className="space-y-1">
            {(subs.data ?? []).map((s) => (
              <li key={s.id} className="flex flex-wrap items-center gap-2" data-testid={`es-sub-${s.id}`}>
                <span className="font-semibold">{s.name}</span>
                <span className="text-mute">{s.target_kind}: {s.target_key} · {s.cadence} · {String(s.send_time).padStart(2, '0')}:00 · {s.format} · {s.channel}</span>
                {s.next_due ? <span className="text-mute">{t('exportSchedules.sub_next', { date: s.next_due })}</span> : null}
                <button type="button" className="btn" data-testid={`es-sub-pause-${s.id}`}
                  onClick={() => saveSub.mutate({ id: s.id, target_kind: s.target_kind, target_key: s.target_key, name: s.name, cadence: s.cadence, weekday: s.weekday ?? undefined, day_of_month: s.day_of_month ?? undefined, send_time: s.send_time, format: s.format, channel: s.channel, digest: s.digest, paused: !s.paused })}>
                  {s.paused ? t('exportSchedules.resume') : t('exportSchedules.pause')}
                </button>
                <button type="button" className="btn" data-testid={`es-sub-remove-${s.id}`} onClick={() => removeSub.mutate(s.id)}>{t('common.remove')}</button>
              </li>
            ))}
          </ul>
        )}
        <div className="mt-2 flex flex-wrap items-end gap-2">
          <label>{t('exportSchedules.sub_name')}<input className="input block" value={form.name} data-testid="es-sub-name"
            onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
          <label>{t('exportSchedules.sub_target_kind')}
            <Select className="input block" value={form.target_kind} data-testid="es-sub-kind"
              onChange={(e) => setForm({ ...form, target_kind: e.target.value as DeliverySubscriptionInput['target_kind'] })}>
              <option value="report">{t('exportSchedules.sub_target_report')}</option>
              <option value="design">{t('exportSchedules.sub_target_design')}</option>
              <option value="pack">{t('exportSchedules.sub_target_pack')}</option>
            </Select></label>
          <label>{t('exportSchedules.sub_target_key')}<input className="input block" value={form.target_key} data-testid="es-sub-key"
            onChange={(e) => setForm({ ...form, target_key: e.target.value })} /></label>
          <label>{t('exportSchedules.when')}
            <Select className="input block" value={form.cadence} data-testid="es-sub-cadence"
              onChange={(e) => setForm({ ...form, cadence: e.target.value as DeliverySubscriptionInput['cadence'] })}>
              <option value="daily">{t('exportSchedules.cad_daily')}</option>
              <option value="weekly">{t('exportSchedules.cad_weekly')}</option>
              <option value="monthly">{t('exportSchedules.cad_monthly')}</option>
            </Select></label>
          {form.cadence === 'weekly' && (
            <Select className="input" value={form.weekday} data-testid="es-sub-weekday" aria-label={t('exportSchedules.when')}
              onChange={(e) => setForm({ ...form, weekday: Number(e.target.value) })}>
              {[0, 1, 2, 3, 4, 5, 6].map((n) => <option key={n} value={n}>{t(`exportSchedules.weekday_${n}`)}</option>)}
            </Select>
          )}
          {form.cadence === 'monthly' && (
            <input className="input w-20" type="number" min={1} max={28} value={form.day_of_month ?? 1} data-testid="es-sub-dom"
              aria-label={t('exportSchedules.when')} onChange={(e) => setForm({ ...form, day_of_month: Number(e.target.value) })} />
          )}
          <label>{t('exportSchedules.send_time')}<input className="input block w-20" type="number" min={0} max={23} value={form.send_time} data-testid="es-sub-time"
            onChange={(e) => setForm({ ...form, send_time: Number(e.target.value) })} /></label>
          <label>{t('exportSchedules.sub_format')}
            <Select className="input block" value={form.format} data-testid="es-sub-format"
              onChange={(e) => setForm({ ...form, format: e.target.value as DeliverySubscriptionInput['format'] })}>
              {(cfg?.allowed_formats ?? ['csv', 'pdf', 'xlsx']).map((f) => <option key={f} value={f}>{f.toUpperCase()}</option>)}
            </Select></label>
          <label>{t('exportSchedules.sub_channel')}
            <Select className="input block" value={form.channel} data-testid="es-sub-channel"
              onChange={(e) => setForm({ ...form, channel: e.target.value as DeliverySubscriptionInput['channel'] })}>
              {(cfg?.allowed_channels ?? ['in_app', 'mail', 'both']).map((c) => <option key={c} value={c}>{t(`exportSchedules.channels_${c}`)}</option>)}
            </Select></label>
          <label className="flex items-center gap-1">
            <input type="checkbox" checked={form.digest} disabled={!cfg?.digest_enabled} data-testid="es-sub-digest"
              onChange={(e) => setForm({ ...form, digest: e.target.checked })} />
            {t('exportSchedules.sub_digest')}
          </label>
          <button type="button" className="btn btn-primary" data-testid="es-sub-save"
            disabled={!cfg?.subscriptions_enabled || !form.name.trim() || !form.target_key.trim() || saveSub.isPending}
            onClick={() => saveSub.mutate(form, { onSuccess: () => { toast(t('exportSchedules.sub_saved')); setForm({ ...form, name: '', target_key: '' }); } })}>
            {t('exportSchedules.sub_save')}
          </button>
        </div>
      </section>

      {cfg?.can_edit && draft && (
        <section className="rounded border border-line p-3 text-sm" data-testid="es-calendar-settings">
          <h3 className="font-semibold">{t('exportSchedules.cal_settings_title')}</h3>
          <label>{t('exportSchedules.cal_settings_reason')}<input className="input block" value={reason} data-testid="es-cal-reason"
            onChange={(e) => setReason(e.target.value)} /></label>
          <div className="flex flex-wrap gap-3">
            {([['calendar_enabled', 'cal_setting_calendar'], ['subscriptions_enabled', 'cal_setting_subs'], ['digest_enabled', 'cal_setting_digest']] as const).map(([key, label]) => (
              <label key={key} className="flex items-center gap-1">
                <input type="checkbox" checked={draft[key]} data-testid={`es-cal-setting-${key}`}
                  onChange={(e) => setDraft({ ...draft, [key]: e.target.checked })} />
                {t(`exportSchedules.${label}`)}
              </label>
            ))}
          </div>
          <div className="flex flex-wrap gap-3">
            <label>{t('exportSchedules.cal_setting_conflict')}<input className="input block w-24" type="number" min={2} max={50} value={draft.conflict_threshold} data-testid="es-cal-conflict"
              onChange={(e) => setDraft({ ...draft, conflict_threshold: Number(e.target.value) })} /></label>
            <label>{t('exportSchedules.cal_setting_missed')}<input className="input block w-24" type="number" min={1} max={720} value={draft.missed_alert_hours} data-testid="es-cal-missed-hours"
              onChange={(e) => setDraft({ ...draft, missed_alert_hours: Number(e.target.value) })} /></label>
            <label>{t('exportSchedules.cal_setting_max_subs')}<input className="input block w-24" type="number" min={1} max={200} value={draft.max_subscriptions_per_user} data-testid="es-cal-max-subs"
              onChange={(e) => setDraft({ ...draft, max_subscriptions_per_user: Number(e.target.value) })} /></label>
            <label>{t('exportSchedules.cal_setting_default_time')}<input className="input block w-24" type="number" min={0} max={23} value={draft.default_send_time} data-testid="es-cal-default-time"
              onChange={(e) => setDraft({ ...draft, default_send_time: Number(e.target.value) })} /></label>
            <label>{t('exportSchedules.cal_setting_holiday_policy')}
              <Select className="input block" value={draft.holiday_policy} data-testid="es-cal-holiday-policy"
                onChange={(e) => setDraft({ ...draft, holiday_policy: e.target.value as CalendarSettings['holiday_policy'] })}>
                <option value="flag">{t('exportSchedules.cal_policy_flag')}</option>
                <option value="skip">{t('exportSchedules.cal_policy_skip')}</option>
                <option value="next_working_day">{t('exportSchedules.cal_policy_next')}</option>
              </Select></label>
            <label>{t('exportSchedules.cal_setting_version_mode')}
              <Select className="input block" value={draft.schedule_version_mode} data-testid="es-cal-version-mode"
                onChange={(e) => setDraft({ ...draft, schedule_version_mode: e.target.value as CalendarSettings['schedule_version_mode'] })}>
                <option value="follow">{t('exportSchedules.cal_mode_follow')}</option>
                <option value="pin">{t('exportSchedules.cal_mode_pin')}</option>
              </Select></label>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span>{t('exportSchedules.cal_setting_weekend')}</span>
            {[0, 1, 2, 3, 4, 5, 6].map((n) => (
              <label key={n} className="flex items-center gap-1">
                <input type="checkbox" checked={draft.weekend_days.includes(n)} data-testid={`es-cal-weekend-${n}`}
                  onChange={(e) => setDraft({ ...draft, weekend_days: e.target.checked ? [...draft.weekend_days, n].sort((a, b) => (String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0)) : draft.weekend_days.filter((x) => x !== n) })} />
                {t(`exportSchedules.weekday_${n}`)}
              </label>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span>{t('exportSchedules.cal_setting_formats')}</span>
            {['csv', 'pdf', 'xlsx'].map((f) => (
              <label key={f} className="flex items-center gap-1">
                <input type="checkbox" checked={draft.allowed_formats.includes(f)} data-testid={`es-cal-format-${f}`}
                  onChange={(e) => setDraft({ ...draft, allowed_formats: e.target.checked ? [...draft.allowed_formats, f] : draft.allowed_formats.filter((x) => x !== f) })} />
                {f.toUpperCase()}
              </label>
            ))}
            <span>{t('exportSchedules.cal_setting_channels')}</span>
            {['in_app', 'mail', 'both'].map((c) => (
              <label key={c} className="flex items-center gap-1">
                <input type="checkbox" checked={draft.allowed_channels.includes(c)} data-testid={`es-cal-channel-${c}`}
                  onChange={(e) => setDraft({ ...draft, allowed_channels: e.target.checked ? [...draft.allowed_channels, c] : draft.allowed_channels.filter((x) => x !== c) })} />
                {t(`exportSchedules.channels_${c}`)}
              </label>
            ))}
          </div>
          <label>{t('exportSchedules.cal_setting_holidays')}
            <textarea className="input block" rows={3} value={draft.holidays.join('\n')} data-testid="es-cal-holidays"
              onChange={(e) => setDraft({ ...draft, holidays: e.target.value.split(/\s+/).map((x) => x.trim()).filter(Boolean) })} /></label>
          <button type="button" className="btn btn-primary" data-testid="es-cal-settings-save"
            disabled={reason.trim().length < 3 || saveSettings.isPending || draft.allowed_formats.length === 0 || draft.allowed_channels.length === 0
              || draft.holidays.some((h) => !/^\d{4}-\d{2}-\d{2}$/.test(h))}
            onClick={() => saveSettings.mutate({ version: cfg.version, reason: reason.trim(), settings: draft },
              { onSuccess: () => { toast(t('exportSchedules.cal_settings_saved')); setReason(''); setDraft(null); } })}>
            {t('exportSchedules.cal_settings_save')}
          </button>
        </section>
      )}
    </div>
  );
}
