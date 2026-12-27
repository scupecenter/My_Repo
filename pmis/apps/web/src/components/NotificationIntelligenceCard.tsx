import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNotificationIntelligence, useSetNotificationIntelligence, type NotificationIntelligenceState } from '@/api/settings';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';

/** Settings > Notifications: priority score, collapse, fatigue cap and explain-why (contract 0.15.11730).
 *  Off by default; it never sends or suppresses a notification. Urgent kinds always bypass. Audited, reason required. */
export function NotificationIntelligenceCard() {
  const q = useNotificationIntelligence();
  if (!q.data) return <QueryFallback queries={[q]} testid="ni-loading" />;
  return <Card key={q.data.version} s={q.data} />;
}

function Card({ s }: { s: NotificationIntelligenceState }) {
  const { t } = useTranslation();
  const toast = useToast();
  const save = useSetNotificationIntelligence();
  const initial = {
    enabled: s.enabled, fatigue_cap_per_day: s.fatigue_cap_per_day,
    collapse_window_minutes: s.collapse_window_minutes, urgent_score_floor: s.urgent_score_floor,
    kind_weights: s.kind_weights, role_weights: s.role_weights,
    deadline_window_hours: s.deadline_window_hours, deadline_boost: s.deadline_boost,
    fatigue_cap_by_role: s.fatigue_cap_by_role,
    smart_send_time_enabled: s.smart_send_time_enabled,
    quiet_start_hour: s.quiet_start_hour, quiet_end_hour: s.quiet_end_hour,
    send_step_minutes: s.send_step_minutes, max_defer_hours: s.max_defer_hours,
    conflict_notify_owner: s.conflict_notify_owner,
    conflict_dedupe_window_hours: s.conflict_dedupe_window_hours,
  };
  const [d, setD] = useState(initial);
  const [open, setOpen] = useState(false);
  const dirty = JSON.stringify(d) !== JSON.stringify(initial);
  return (
    <section className="card space-y-3 p-4" data-testid="np-intelligence">
      <h2 className="font-bold">{t('npp.ni_title')}</h2>
      <p className="text-sm text-mute">{t('npp.ni_note')}</p>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" data-testid="ni-enabled" disabled={!s.can_edit} checked={d.enabled} onChange={(e) => setD({ ...d, enabled: e.target.checked })} />{t('npp.ni_enabled')}</label>
      <label className="block text-sm">{t('npp.ni_fatigue_cap')}
        <input type="number" className="input mt-1 block" data-testid="ni-fatigue" min={1} max={10000} disabled={!s.can_edit} value={d.fatigue_cap_per_day}
          onChange={(e) => setD({ ...d, fatigue_cap_per_day: Number(e.target.value) })} />
      </label>
      <label className="block text-sm">{t('npp.ni_collapse_window')}
        <input type="number" className="input mt-1 block" data-testid="ni-collapse" min={1} max={10080} disabled={!s.can_edit} value={d.collapse_window_minutes}
          onChange={(e) => setD({ ...d, collapse_window_minutes: Number(e.target.value) })} />
      </label>
      <label className="block text-sm">{t('npp.ni_urgent_floor')}
        <input type="number" className="input mt-1 block" data-testid="ni-urgent" min={0} max={100} disabled={!s.can_edit} value={d.urgent_score_floor}
          onChange={(e) => setD({ ...d, urgent_score_floor: Number(e.target.value) })} />
      </label>
      <label className="block text-sm">{t('npp.ni_deadline_window')}
        <input type="number" className="input mt-1 block" data-testid="ni-deadline-window" min={1} max={8760} disabled={!s.can_edit} value={d.deadline_window_hours}
          onChange={(e) => setD({ ...d, deadline_window_hours: Number(e.target.value) })} />
      </label>
      <label className="block text-sm">{t('npp.ni_deadline_boost')}
        <input type="number" className="input mt-1 block" data-testid="ni-deadline-boost" min={0} max={100} disabled={!s.can_edit} value={d.deadline_boost}
          onChange={(e) => setD({ ...d, deadline_boost: Number(e.target.value) })} />
      </label>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" data-testid="ni-smart-send" disabled={!s.can_edit} checked={d.smart_send_time_enabled} onChange={(e) => setD({ ...d, smart_send_time_enabled: e.target.checked })} />{t('npp.ni_smart_send')}</label>
      <label className="block text-sm">{t('npp.ni_quiet_start')}
        <input type="number" className="input mt-1 block" data-testid="ni-quiet-start" min={0} max={23} disabled={!s.can_edit} value={d.quiet_start_hour}
          onChange={(e) => setD({ ...d, quiet_start_hour: Number(e.target.value) })} />
      </label>
      <label className="block text-sm">{t('npp.ni_quiet_end')}
        <input type="number" className="input mt-1 block" data-testid="ni-quiet-end" min={0} max={23} disabled={!s.can_edit} value={d.quiet_end_hour}
          onChange={(e) => setD({ ...d, quiet_end_hour: Number(e.target.value) })} />
      </label>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" data-testid="ni-conflict-notify" disabled={!s.can_edit} checked={d.conflict_notify_owner} onChange={(e) => setD({ ...d, conflict_notify_owner: e.target.checked })} />{t('npp.ni_conflict_notify')}</label>
      {s.fatigue && <p className="text-sm text-mute" data-testid="ni-fatigue-state">{t('npp.ni_fatigue_state', { unread: s.fatigue.unread_today, cap: s.fatigue.cap })}{s.fatigue.over_cap ? ` · ${t('npp.ni_over_cap')}` : ''}</p>}
      {s.enabled && s.items.length > 0 && (
        <ul className="space-y-1 text-sm" data-testid="ni-items">
          {s.items.slice(0, 10).map((i) => (
            <li key={i.id} data-testid={`ni-item-${i.id}`}>
              <span className="chip bg-card2 text-mute">{i.priority_score}</span> {i.title}
              {i.collapsed_count > 0 && <span className="text-mute"> (+{i.collapsed_count})</span>}
              <span className="block text-xs text-mute">{i.explain.join(' · ')}</span>
              {i.suggested_send_at && <span className="block text-xs text-mute" data-testid={`ni-send-${i.id}`}>{t('npp.ni_suggested_send', { at: i.suggested_send_at })} · {(i.send_explain ?? []).join(' · ')}</span>}
            </li>
          ))}
        </ul>
      )}
      <button type="button" className="btn btn-accent" data-testid="ni-save" disabled={!dirty || !s.can_edit} onClick={() => setOpen(true)}>{t('common.save')}</button>
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="ni-dialog" title={t('npp.ni_title')} busy={save.isPending} error={save.isError ? errText(save.error, t) : null}
          onSubmit={(reason) => save.mutate({ version: s.version, ...d, reason }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); } })} />
      )}
    </section>
  );
}
