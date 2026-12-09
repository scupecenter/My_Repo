import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useAutomationRecipes, usePreviewAutomationRecipe, useSaveAutomationRecipe, type AutomationRecipeAction, type AutomationRecipePreview } from '@/api/settings';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { errText } from '@/components/FormDialog';

const EVENTS = ['record_created', 'record_updated', 'field_changed', 'status_entered', 'scheduled'] as const;
const EXECUTED = ['assign', 'set_field', 'notify'] as const;
const PHASE2 = ['set_status', 'comment', 'create_task', 'create_record', 'webhook'] as const;

/**
 * Settings, Alerts, Recipes (admin only; contract 0.15.4240, migration 4240; I-1). The no-code automation builder: when a record of a
 * register is created or updated, a field changes, a state is entered, or a schedule falls due, run the actions. assign, set_field and
 * notify execute on the save (mutations only while the record is in entry/in_review — an approved record is never rewritten in place);
 * set_status, comment, create_task, create_record and webhook are validated and stored, and execute in phase 2 (the plan doc). A dry run
 * shows what a recipe would fire on and writes nothing; every firing is written to the run journal.
 */
export function AutomationRecipes() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useAutomationRecipes();
  const save = useSaveAutomationRecipe();
  const preview = usePreviewAutomationRecipe();
  const [name, setName] = useState('');
  const [registerKey, setRegisterKey] = useState('');
  const [trigger, setTrigger] = useState<(typeof EVENTS)[number]>('record_created');
  const [triggerField, setTriggerField] = useState('');
  const [triggerValue, setTriggerValue] = useState('');
  const [hours, setHours] = useState('24');
  const [actions, setActions] = useState<AutomationRecipeAction[]>([]);
  const [actionKind, setActionKind] = useState<string>('assign');
  const [assignUser, setAssignUser] = useState('');
  const [setField, setSetField] = useState('');
  const [setValue, setSetValue] = useState('');
  const [notifyTarget, setNotifyTarget] = useState('entry_holders');
  const [notifyUser, setNotifyUser] = useState('');
  const [notifyTitle, setNotifyTitle] = useState('');
  const [reason, setReason] = useState('');
  const [shown, setShown] = useState<{ id: string; data: AutomationRecipePreview } | null>(null);
  if (!q.data) return <QueryFallback queries={[q]} testid="ar-loading" />;
  const reg = q.data.registers.find((r) => r.register_key === registerKey);
  const fields = reg?.fields ?? [];
  const triggerOk = trigger !== 'field_changed' || triggerField !== '' ? trigger !== 'status_entered' || triggerValue !== '' : false;
  const hoursOk = trigger !== 'scheduled' || (/^[0-9]+$/.test(hours) && Number(hours) >= 1 && Number(hours) <= 720);
  const canAddAction = actionKind === 'assign' ? assignUser.trim() !== '' : actionKind === 'set_field' ? setField !== '' && setValue !== '' : actionKind === 'notify' ? notifyTitle.trim() !== '' && (notifyTarget !== 'user' || notifyUser.trim() !== '') : false;
  const canAdd = name.trim() !== '' && registerKey !== '' && triggerOk && hoursOk && actions.length >= 1 && reason.trim().length >= 3 && !save.isPending;
  const fail = (e: unknown) => toast(errText(e, t), 'err');
  const addAction = () => {
    if (!canAddAction) return;
    const a: AutomationRecipeAction = actionKind === 'assign' ? { kind: 'assign', user_id: assignUser.trim() }
      : actionKind === 'set_field' ? { kind: 'set_field', field: setField, value: setValue }
      : { kind: 'notify', target: notifyTarget === 'user' ? { user_id: notifyUser.trim() } : notifyTarget, title: notifyTitle.trim() };
    setActions([...actions, a]);
    setAssignUser(''); setSetField(''); setSetValue(''); setNotifyTitle(''); setNotifyUser('');
  };
  const describe = (a: AutomationRecipeAction) => a.kind === 'assign' ? `${a.kind} → ${a.user_id}` : a.kind === 'set_field' ? `${a.kind} ${a.field} = ${a.value}` : a.kind === 'notify' ? `${a.kind} ${typeof a.target === 'string' ? a.target : a.target?.user_id}: ${a.title}` : a.kind;
  return (
    <section className="space-y-4" data-testid="automation-recipes">
      <header>
        <h2 className="text-lg font-semibold">{t('automationRecipes.title')}</h2>
        <p className="text-sm text-mute">{t('automationRecipes.intro')}</p>
        <p className="text-sm text-mute">{t('automationRecipes.phase2_note')}</p>
      </header>
      {q.data.recipes.length === 0 ? <p className="text-sm text-mute" data-testid="ar-empty">{t('automationRecipes.empty')}</p> : (
        <ul className="space-y-2" data-testid="ar-list">
          {q.data.recipes.map((x) => (
            <li key={x.id} className="rounded border border-line p-3 text-sm" data-testid={`ar-row-${x.id}`}>
              <div className="flex flex-wrap items-center gap-3">
                <span className="font-semibold">{x.name}</span>
                <span className="text-mute" dir="ltr">{x.register_key} · {x.trigger_event}{x.trigger_field ? ` · ${x.trigger_field}` : ''}{x.trigger_value ? ` · ${x.trigger_value}` : ''}</span>
                <span className="text-mute">{t('automationRecipes.runs', { n: x.runs })}</span>
                <span className="text-mute" dir="ltr">{x.actions.map(describe).join(' · ')}</span>
                <label className="ms-auto flex items-center gap-2">
                  <input type="checkbox" checked={x.enabled} disabled={save.isPending} data-testid={`ar-enabled-${x.id}`} title={t('automationRecipes.enabled_help')}
                    onChange={(e) => {
                      const r = window.prompt(t('automationRecipes.reason'));
                      if (r && r.trim().length >= 3) save.mutate({ id: x.id, body: { name: x.name, register_key: x.register_key, trigger_event: x.trigger_event, trigger_field: x.trigger_field, trigger_value: x.trigger_value, schedule_every_hours: x.schedule_every_hours, trigger_filter: x.trigger_filter, actions: x.actions, enabled: e.target.checked, reason: r.trim() } }, { onError: fail });
                    }} />
                  {t('automationRecipes.enabled')}
                </label>
                <button type="button" className="btn px-2 py-1 text-xs" data-testid={`ar-preview-${x.id}`} disabled={preview.isPending}
                  onClick={() => preview.mutate(x.id, { onSuccess: (data) => setShown({ id: x.id, data }), onError: fail })}>{t('automationRecipes.dry_run')}</button>
              </div>
              {shown?.id === x.id && (
                <div className="mt-2 rounded bg-hover p-2" data-testid={`ar-preview-result-${x.id}`}>
                  <p className="font-semibold">{t('automationRecipes.dry_total', { n: shown.data.current_records })}</p>
                  <p className="mt-1 text-xs text-mute" dir="ltr">{shown.data.sample.map((s) => s.code).join(', ') || '-'}</p>
                  {shown.data.phase_2.length > 0 && <p className="mt-1 text-xs text-mute">{t('automationRecipes.phase2_note')}</p>}
                  <p className="mt-1 text-xs text-mute">{t('automationRecipes.dry_note')}</p>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      <form className="space-y-3 rounded border border-line p-3 text-sm" data-testid="ar-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (!canAdd) return;
          save.mutate({ id: null, body: { name: name.trim(), register_key: registerKey, trigger_event: trigger, trigger_field: trigger === 'field_changed' ? triggerField : null, trigger_value: trigger === 'status_entered' ? triggerValue : null, schedule_every_hours: trigger === 'scheduled' ? Number(hours) : null, actions, enabled: false, reason: reason.trim() } }, { onSuccess: () => { setName(''); setRegisterKey(''); setTrigger('record_created'); setTriggerField(''); setTriggerValue(''); setActions([]); setReason(''); }, onError: fail });
        }}>
        <div className="flex flex-wrap items-end gap-3">
          <label className="flex flex-col gap-0.5"><span className="text-xs text-mute">{t('automationRecipes.name')}</span>
            <input className="input" data-testid="ar-name" value={name} onChange={(e) => setName(e.target.value)} /></label>
          <label className="flex flex-col gap-0.5"><span className="text-xs text-mute">{t('automationRecipes.register')}</span>
            <select className="input" data-testid="ar-register" value={registerKey} onChange={(e) => { setRegisterKey(e.target.value); setTriggerField(''); }}>
              <option value="">{t('registers.choose')}</option>
              {q.data.registers.map((r) => <option key={r.register_key} value={r.register_key}>{r.register_key}</option>)}
            </select></label>
          <label className="flex flex-col gap-0.5"><span className="text-xs text-mute">{t('automationRecipes.trigger')}</span>
            <select className="input" data-testid="ar-trigger" value={trigger} onChange={(e) => setTrigger(e.target.value as (typeof EVENTS)[number])}>
              {EVENTS.map((v) => <option key={v} value={v}>{v}</option>)}
            </select></label>
          {trigger === 'field_changed' && (
            <label className="flex flex-col gap-0.5"><span className="text-xs text-mute">{t('automationRecipes.trigger_field')}</span>
              <select className="input" data-testid="ar-trigger-field" value={triggerField} onChange={(e) => setTriggerField(e.target.value)}>
                <option value="">{t('registers.choose')}</option>
                {fields.map((f) => <option key={f.code} value={f.code}>{f.code} ({f.field_type})</option>)}
              </select></label>
          )}
          {trigger === 'status_entered' && (
            <label className="flex flex-col gap-0.5"><span className="text-xs text-mute">{t('automationRecipes.trigger_value')}</span>
              <select className="input" data-testid="ar-trigger-value" value={triggerValue} onChange={(e) => setTriggerValue(e.target.value)}>
                <option value="">{t('registers.choose')}</option>
                {q.data.states.map((s) => <option key={s} value={s}>{s}</option>)}
              </select></label>
          )}
          {trigger === 'scheduled' && (
            <label className="flex flex-col gap-0.5"><span className="text-xs text-mute">{t('automationRecipes.schedule_hours')}</span>
              <input className="input" data-testid="ar-hours" value={hours} inputMode="numeric" onChange={(e) => setHours(e.target.value)} /></label>
          )}
        </div>
        <div className="flex flex-wrap items-end gap-3 rounded bg-hover p-2" data-testid="ar-action-builder">
          <label className="flex flex-col gap-0.5"><span className="text-xs text-mute">{t('automationRecipes.action_kind')}</span>
            <select className="input" data-testid="ar-action-kind" value={actionKind} onChange={(e) => setActionKind(e.target.value)}>
              {EXECUTED.map((v) => <option key={v} value={v}>{v}</option>)}
              {PHASE2.map((v) => <option key={v} value={v} disabled>{v} ({t('automationRecipes.phase2')})</option>)}
            </select></label>
          {actionKind === 'assign' && (
            <label className="flex flex-col gap-0.5"><span className="text-xs text-mute">{t('automationRecipes.assign_user')}</span>
              <input className="input" data-testid="ar-assign-user" value={assignUser} onChange={(e) => setAssignUser(e.target.value)} placeholder="00000000-0000-4000-8000-000000000000" /></label>
          )}
          {actionKind === 'set_field' && (
            <>
              <label className="flex flex-col gap-0.5"><span className="text-xs text-mute">{t('automationRecipes.set_field')}</span>
                <select className="input" data-testid="ar-set-field" value={setField} onChange={(e) => setSetField(e.target.value)}>
                  <option value="">{t('registers.choose')}</option>
                  {fields.map((f) => <option key={f.code} value={f.code}>{f.code} ({f.field_type})</option>)}
                </select></label>
              <label className="flex flex-col gap-0.5"><span className="text-xs text-mute">{t('automationRecipes.set_value')}</span>
                <input className="input" data-testid="ar-set-value" value={setValue} onChange={(e) => setSetValue(e.target.value)} /></label>
            </>
          )}
          {actionKind === 'notify' && (
            <>
              <label className="flex flex-col gap-0.5"><span className="text-xs text-mute">{t('automationRecipes.notify_target')}</span>
                <select className="input" data-testid="ar-notify-target" value={notifyTarget} onChange={(e) => setNotifyTarget(e.target.value)}>
                  <option value="entry_holders">entry_holders</option>
                  <option value="ball_in_court">ball_in_court</option>
                  <option value="user">user</option>
                </select></label>
              {notifyTarget === 'user' && (
                <label className="flex flex-col gap-0.5"><span className="text-xs text-mute">{t('automationRecipes.assign_user')}</span>
                  <input className="input" data-testid="ar-notify-user" value={notifyUser} onChange={(e) => setNotifyUser(e.target.value)} /></label>
              )}
              <label className="flex flex-col gap-0.5"><span className="text-xs text-mute">{t('automationRecipes.notify_title')}</span>
                <input className="input" data-testid="ar-notify-title" value={notifyTitle} onChange={(e) => setNotifyTitle(e.target.value)} /></label>
            </>
          )}
          <button type="button" className="btn px-2 py-1 text-xs" data-testid="ar-add-action" disabled={!canAddAction} onClick={addAction}>{t('automationRecipes.add_action')}</button>
        </div>
        {actions.length > 0 && (
          <ul className="space-y-1" data-testid="ar-actions">
            {actions.map((a, i) => (
              <li key={i} className="flex items-center gap-2 text-xs" data-testid={`ar-action-${i}`}>
                <span dir="ltr">{describe(a)}</span>
                <button type="button" className="btn px-2 py-0.5 text-xs" data-testid={`ar-remove-action-${i}`} onClick={() => setActions(actions.filter((_, j) => j !== i))}>{t('automationRecipes.remove')}</button>
              </li>
            ))}
          </ul>
        )}
        <div className="flex flex-wrap items-end gap-3">
          <label className="flex flex-col gap-0.5"><span className="text-xs text-mute">{t('automationRecipes.reason')}</span>
            <input className="input" data-testid="ar-reason" value={reason} onChange={(e) => setReason(e.target.value)} /></label>
          <button type="submit" className="btn" data-testid="ar-add" disabled={!canAdd}>{t('automationRecipes.add')}</button>
        </div>
        <p className="text-xs text-mute">{t('automationRecipes.add_help')}</p>
      </form>
    </section>
  );
}
