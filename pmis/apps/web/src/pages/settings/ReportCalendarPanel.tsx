import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  useCalendarSettings, useDeleteDeliverySubscription, useDeliverySubscriptions,
  useSaveCalendarSettings, useSaveDeliverySubscription, useScheduleCalendar,
  type DeliverySubscriptionInput,
} from '@/api/exportSchedules';
import { useToast } from '@/components/Toast';

/**
 * Scheduling calendar and delivery subscriptions (11712): the caller's
 * schedules and subscriptions by day with weekend and conflict marks, a
 * self-service subscription form (report, saved design or pack; own cadence,
 * format, channel and digest), and the full calendar settings for an admin.
 */
export function ReportCalendarPanel() {
  const { t } = useTranslation();
  const toast = useToast();
  const calendar = useScheduleCalendar();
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
  const busyDays = (calendar.data?.days ?? []).filter((d) => d.load > 0);
  const toggle = (key: 'calendar_enabled' | 'subscriptions_enabled' | 'digest_enabled') => {
    if (!cfg || reason.trim().length < 3) return;
    const { version, can_edit: _can, ...rest } = cfg;
    void _can;
    saveSettings.mutate({ version, reason: reason.trim(), settings: { ...rest, [key]: !cfg[key] } });
  };
  return (
    <div className="space-y-4">
      <section className="rounded border border-line p-3 text-sm" data-testid="es-calendar">
        <h3 className="font-semibold">{t('exportSchedules.calendar_title')}</h3>
        <p className="text-mute">{t('exportSchedules.calendar_hint')}</p>
        {busyDays.length === 0 ? <p className="text-mute" data-testid="es-calendar-none">{t('exportSchedules.calendar_none')}</p> : (
          <ul className="space-y-1">
            {busyDays.map((d) => (
              <li key={d.date} data-testid={`es-calendar-${d.date}`}>
                <span className="font-semibold">{d.date}</span>
                {d.weekend ? <span className="ms-1 text-warn">({t('exportSchedules.calendar_weekend')})</span> : null}
                {d.holiday ? <span className="ms-1 text-warn">({t('exportSchedules.calendar_holiday')})</span> : null}
                <span className="ms-1 text-mute">{t('exportSchedules.calendar_load', { count: d.load })}</span>
                <ul className="ms-4">
                  {d.occurrences.map((o, i) => (
                    <li key={`${o.item_id}-${i}`}>
                      {String(o.send_time).padStart(2, '0')}:00 — {o.name}
                      {o.conflict ? <span className="ms-1 text-bad">({t('exportSchedules.calendar_conflict')})</span> : null}
                      {o.holiday ? <span className="ms-1 text-warn">({t('exportSchedules.calendar_holiday')})</span> : null}
                      {o.missed ? <span className="ms-1 text-bad">({t('exportSchedules.calendar_missed')})</span> : null}
                      {o.definition_version ? <span className="ms-1 text-mute">v{o.definition_version} ({o.version_mode})</span> : null}
                      {o.kind.startsWith('subscription:') && (() => {
                        const sub = (subs.data ?? []).find((s) => s.id === o.item_id);
                        return sub ? (
                          <button type="button" className="btn ms-2" data-testid={`es-cal-pause-${sub.id}`}
                            onClick={() => saveSub.mutate({ id: sub.id, target_kind: sub.target_kind, target_key: sub.target_key, name: sub.name, cadence: sub.cadence, weekday: sub.weekday ?? undefined, day_of_month: sub.day_of_month ?? undefined, send_time: sub.send_time, format: sub.format, channel: sub.channel, digest: sub.digest, paused: !sub.paused, definition_version: sub.definition_version ?? undefined, version_mode: sub.version_mode })}>
                            {sub.paused ? t('exportSchedules.resume') : t('exportSchedules.pause')}
                          </button>
                        ) : null;
                      })()}
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
        )}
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
            <select className="input block" value={form.target_kind} data-testid="es-sub-kind"
              onChange={(e) => setForm({ ...form, target_kind: e.target.value as DeliverySubscriptionInput['target_kind'] })}>
              <option value="report">{t('exportSchedules.sub_target_report')}</option>
              <option value="design">{t('exportSchedules.sub_target_design')}</option>
              <option value="pack">{t('exportSchedules.sub_target_pack')}</option>
            </select></label>
          <label>{t('exportSchedules.sub_target_key')}<input className="input block" value={form.target_key} data-testid="es-sub-key"
            onChange={(e) => setForm({ ...form, target_key: e.target.value })} /></label>
          <label>{t('exportSchedules.when')}
            <select className="input block" value={form.cadence} data-testid="es-sub-cadence"
              onChange={(e) => setForm({ ...form, cadence: e.target.value as DeliverySubscriptionInput['cadence'] })}>
              <option value="daily">{t('exportSchedules.cad_daily')}</option>
              <option value="weekly">{t('exportSchedules.cad_weekly')}</option>
              <option value="monthly">{t('exportSchedules.cad_monthly')}</option>
            </select></label>
          {form.cadence === 'weekly' && (
            <select className="input" value={form.weekday} data-testid="es-sub-weekday" aria-label={t('exportSchedules.when')}
              onChange={(e) => setForm({ ...form, weekday: Number(e.target.value) })}>
              {[0, 1, 2, 3, 4, 5, 6].map((n) => <option key={n} value={n}>{t(`exportSchedules.weekday_${n}`)}</option>)}
            </select>
          )}
          {form.cadence === 'monthly' && (
            <input className="input w-20" type="number" min={1} max={28} value={form.day_of_month ?? 1} data-testid="es-sub-dom"
              aria-label={t('exportSchedules.when')} onChange={(e) => setForm({ ...form, day_of_month: Number(e.target.value) })} />
          )}
          <label>{t('exportSchedules.send_time')}<input className="input block w-20" type="number" min={0} max={23} value={form.send_time} data-testid="es-sub-time"
            onChange={(e) => setForm({ ...form, send_time: Number(e.target.value) })} /></label>
          <label>{t('exportSchedules.sub_format')}
            <select className="input block" value={form.format} data-testid="es-sub-format"
              onChange={(e) => setForm({ ...form, format: e.target.value as DeliverySubscriptionInput['format'] })}>
              {(cfg?.allowed_formats ?? ['csv', 'pdf', 'xlsx']).map((f) => <option key={f} value={f}>{f.toUpperCase()}</option>)}
            </select></label>
          <label>{t('exportSchedules.sub_channel')}
            <select className="input block" value={form.channel} data-testid="es-sub-channel"
              onChange={(e) => setForm({ ...form, channel: e.target.value as DeliverySubscriptionInput['channel'] })}>
              {(cfg?.allowed_channels ?? ['in_app', 'mail', 'both']).map((c) => <option key={c} value={c}>{t(`exportSchedules.channels_${c}`)}</option>)}
            </select></label>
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

      {cfg?.can_edit && (
        <section className="rounded border border-line p-3 text-sm" data-testid="es-calendar-settings">
          <h3 className="font-semibold">{t('exportSchedules.cal_settings_title')}</h3>
          <label>{t('exportSchedules.cal_settings_reason')}<input className="input block" value={reason} data-testid="es-cal-reason"
            onChange={(e) => setReason(e.target.value)} /></label>
          <div className="flex flex-wrap gap-2">
            {([['calendar_enabled', 'cal_setting_calendar'], ['subscriptions_enabled', 'cal_setting_subs'], ['digest_enabled', 'cal_setting_digest']] as const).map(([key, label]) => (
              <label key={key} className="flex items-center gap-1">
                <input type="checkbox" checked={cfg[key]} disabled={reason.trim().length < 3 || saveSettings.isPending}
                  data-testid={`es-cal-setting-${key}`} onChange={() => toggle(key)} />
                {t(`exportSchedules.${label}`)}
              </label>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
