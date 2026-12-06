import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { usePreviewTaskTriggerRule, useSaveTaskTriggerRule, useTaskTriggerRules, type TaskTriggerRulePreview } from '@/api/settings';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { errText } from '@/components/FormDialog';

/**
 * Settings, Alerts, Task triggers (admin only; contract 0.15.4088, migration 4088). When a task is completed or becomes overdue, a rule opens work: an in-app
 * notice (the ball-in-court holder or the System Admins) or a draft in a register with the task's fields copied in. A draft is never submitted or approved by
 * the system. One fire per rule and task ever, a daily cap per rule, every rule starts off; a dry run writes nothing.
 */
const FROM_FIELDS = ['task_def_title', 'due_date', 'actual_date'] as const;

export function TaskTriggerRules() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useTaskTriggerRules();
  const save = useSaveTaskTriggerRule();
  const preview = usePreviewTaskTriggerRule();
  const [eventKind, setEventKind] = useState<'task_completed' | 'task_overdue'>('task_completed');
  const [actionKind, setActionKind] = useState<'notify' | 'open_draft'>('notify');
  const [taskDef, setTaskDef] = useState('');
  const [target, setTarget] = useState('');
  const [mapRows, setMapRows] = useState<{ from: string; to: string }[]>([]);
  const [audience, setAudience] = useState<'ball_in_court' | 'system_admin'>('ball_in_court');
  const [message, setMessage] = useState('');
  const [reason, setReason] = useState('');
  const [shown, setShown] = useState<{ id: string; data: TaskTriggerRulePreview } | null>(null);
  if (!q.data) return <QueryFallback queries={[q]} testid="ttr-loading" />;
  const reg = q.data.registers.find((r) => r.register_key === target);
  const mapOk = actionKind === 'notify' || (target !== '' && mapRows.every((m) => m.from !== '' && m.to !== ''));
  const canAdd = reason.trim().length >= 3 && mapOk && !save.isPending;
  const fail = (e: unknown) => toast(errText(e, t), 'err');
  const body = {
    event_kind: eventKind, action_kind: actionKind, task_def_id: taskDef || null,
    target_register: actionKind === 'open_draft' ? target : null, map: actionKind === 'open_draft' ? mapRows : [],
    audience, message: message.trim(), reason: reason.trim(),
  };
  return (
    <section className="space-y-4" data-testid="task-trigger-rules">
      <header>
        <h2 className="text-lg font-semibold">{t('taskTriggers.title')}</h2>
        <p className="text-sm text-mute">{t('taskTriggers.intro')}</p>
      </header>
      {q.data.rules.length === 0 ? <p className="text-sm text-mute" data-testid="ttr-empty">{t('taskTriggers.empty')}</p> : (
        <ul className="space-y-2" data-testid="ttr-list">
          {q.data.rules.map((x) => (
            <li key={x.id} className="rounded border border-line p-3 text-sm" data-testid={`ttr-row-${x.id}`}>
              <div className="flex flex-wrap items-center gap-3">
                <span className="font-semibold">{t(`taskTriggers.event_${x.event_kind}`)} → {t(`taskTriggers.action_${x.action_kind}`)}</span>
                <span className="text-mute" dir="ltr">{x.task_def ?? t('taskTriggers.any_task')}{x.target_register ? ` → ${x.target_register}` : ''}</span>
                <span className="text-mute">{t('taskTriggers.fired', { n: x.fired })}</span>
                <label className="ms-auto flex items-center gap-2">
                  <input type="checkbox" checked={x.enabled} disabled={save.isPending} data-testid={`ttr-enabled-${x.id}`} title={t('taskTriggers.enabled_help')}
                    onChange={(e) => {
                      const r = window.prompt(t('taskTriggers.reason'));
                      if (r && r.trim().length >= 3) save.mutate({ id: x.id, body: { event_kind: x.event_kind, action_kind: x.action_kind, task_def_id: x.task_def_id, target_register: x.target_register, map: x.map, audience: x.audience as 'ball_in_court' | 'system_admin', message: x.message, enabled: e.target.checked, reason: r.trim() } }, { onError: fail });
                    }} />
                  {t('taskTriggers.enabled')}
                </label>
                <button type="button" className="btn px-2 py-1 text-xs" data-testid={`ttr-preview-${x.id}`} disabled={preview.isPending}
                  onClick={() => preview.mutate(x.id, { onSuccess: (data) => setShown({ id: x.id, data }), onError: fail })}>{t('taskTriggers.dry_run')}</button>
              </div>
              {shown?.id === x.id && (
                <div className="mt-2 rounded bg-hover p-2" data-testid={`ttr-preview-result-${x.id}`}>
                  <p className="font-semibold">{t('taskTriggers.dry_total', { n: shown.data.total })}</p>
                  <ul className="mt-1 space-y-0.5 text-xs">
                    {shown.data.items.map((it, i) => <li key={i} dir="ltr">{it.task_def ?? '-'} · {it.due_date ?? it.approved_date ?? '-'}{it.already_fired ? ` (${t('taskTriggers.already_fired')})` : ''}</li>)}
                  </ul>
                  <p className="mt-1 text-xs text-mute">{t('taskTriggers.dry_note')}</p>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      <form className="flex flex-wrap items-end gap-3 rounded border border-line p-3 text-sm" data-testid="ttr-form"
        onSubmit={(e) => { e.preventDefault(); if (canAdd) save.mutate({ id: null, body }, { onSuccess: () => { setMapRows([]); setMessage(''); setReason(''); }, onError: fail }); }}>
        <label className="flex flex-col gap-0.5"><span className="text-xs text-mute">{t('taskTriggers.event')}</span>
          <select className="input" data-testid="ttr-event" value={eventKind} onChange={(e) => setEventKind(e.target.value as typeof eventKind)}>
            <option value="task_completed">{t('taskTriggers.event_task_completed')}</option>
            <option value="task_overdue">{t('taskTriggers.event_task_overdue')}</option>
          </select></label>
        <label className="flex flex-col gap-0.5"><span className="text-xs text-mute">{t('taskTriggers.action')}</span>
          <select className="input" data-testid="ttr-action" value={actionKind} onChange={(e) => setActionKind(e.target.value as typeof actionKind)}>
            <option value="notify">{t('taskTriggers.action_notify')}</option>
            <option value="open_draft">{t('taskTriggers.action_open_draft')}</option>
          </select></label>
        <label className="flex flex-col gap-0.5"><span className="text-xs text-mute">{t('taskTriggers.task_def')}</span>
          <select className="input" data-testid="ttr-task-def" value={taskDef} onChange={(e) => setTaskDef(e.target.value)}>
            <option value="">{t('taskTriggers.any_task')}</option>
            {q.data.task_defs.map((d) => <option key={d.id} value={d.id}>{d.code} · {d.name_en}</option>)}
          </select></label>
        {actionKind === 'open_draft' && (
          <label className="flex flex-col gap-0.5"><span className="text-xs text-mute">{t('taskTriggers.target_register')}</span>
            <select className="input" data-testid="ttr-target" value={target} onChange={(e) => { setTarget(e.target.value); setMapRows([]); }}>
              <option value="">{t('registers.choose')}</option>
              {q.data.registers.map((r) => <option key={r.register_key} value={r.register_key}>{r.register_key}</option>)}
            </select></label>
        )}
        {actionKind === 'open_draft' && reg && (
          <div className="w-full space-y-1" data-testid="ttr-map">
            <span className="text-xs text-mute">{t('taskTriggers.map_help')}</span>
            {mapRows.map((m, i) => (
              <div key={i} className="flex items-center gap-2" data-testid={`ttr-map-row-${i}`}>
                <select className="input" data-testid={`ttr-map-from-${i}`} value={m.from} onChange={(e) => setMapRows(mapRows.map((x, j) => (j === i ? { ...x, from: e.target.value } : x)))}>
                  <option value="">{t('registers.choose')}</option>
                  {FROM_FIELDS.map((f) => <option key={f} value={f}>{t(`taskTriggers.from_${f}`)}</option>)}
                </select>
                <span>→</span>
                <select className="input" data-testid={`ttr-map-to-${i}`} value={m.to} onChange={(e) => setMapRows(mapRows.map((x, j) => (j === i ? { ...x, to: e.target.value } : x)))}>
                  <option value="">{t('registers.choose')}</option>
                  {reg.fields.map((f) => <option key={f.code} value={f.code}>{f.code} ({f.field_type})</option>)}
                </select>
                <button type="button" className="btn px-2 py-1 text-xs" data-testid={`ttr-map-del-${i}`} onClick={() => setMapRows(mapRows.filter((_, j) => j !== i))}>×</button>
              </div>
            ))}
            <button type="button" className="btn px-2 py-1 text-xs" data-testid="ttr-map-add" onClick={() => setMapRows([...mapRows, { from: '', to: '' }])}>{t('taskTriggers.map_add')}</button>
          </div>
        )}
        {actionKind === 'notify' && (
          <label className="flex flex-col gap-0.5"><span className="text-xs text-mute">{t('taskTriggers.audience')}</span>
            <select className="input" data-testid="ttr-audience" value={audience} onChange={(e) => setAudience(e.target.value as typeof audience)}>
              <option value="ball_in_court">{t('taskTriggers.audience_ball_in_court')}</option>
              <option value="system_admin">{t('taskTriggers.audience_system_admin')}</option>
            </select></label>
        )}
        <label className="flex flex-col gap-0.5"><span className="text-xs text-mute">{t('taskTriggers.message')}</span>
          <input className="input w-64" data-testid="ttr-message" value={message} onChange={(e) => setMessage(e.target.value)} /></label>
        <label className="flex flex-col gap-0.5"><span className="text-xs text-mute">{t('taskTriggers.reason')}</span>
          <input className="input w-64" data-testid="ttr-reason" value={reason} onChange={(e) => setReason(e.target.value)} /></label>
        <button type="submit" className="btn btn-accent" disabled={!canAdd} data-testid="ttr-add">{t('taskTriggers.add')}</button>
        <p className="w-full text-xs text-mute">{t('taskTriggers.add_help')}</p>
      </form>
    </section>
  );
}
