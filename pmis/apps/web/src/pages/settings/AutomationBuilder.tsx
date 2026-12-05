import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { getAutomationLog, getAutomationPreview, useAutomations, useCreateAutomation, useUpdateAutomation } from '@/api/settings';
import type { AutomationFire, AutomationPreview, AutomationRule, AutomationRuleInput } from '@/api/settings';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { fmtDateTime } from '@/lib/time';

const TRIGGERS = ['state_reached', 'version_created', 'date_reached', 'record_idle', 'weekly_status_missing'] as const;
const AUDIENCES = ['system_admin', 'module', 'entry_holders', 'ball_holder', 'group'] as const;

const toInput = (r: AutomationRule, enabled: boolean): AutomationRuleInput => ({
  action_kind: r.action_kind, action_params: r.action_params ?? {},
  code: r.code, label_en: r.label_en, label_ar: r.label_ar, trigger_kind: r.trigger_kind, trigger_params: r.trigger_params, conditions: r.conditions, audience: r.audience,
  title_en: r.title_en, title_ar: r.title_ar, body_en: r.body_en, body_ar: r.body_ar, link: r.link ?? null, enabled, reason: '',
});

/** Preview (dry run, writes nothing) and log of one rule. */
function Probe({ rule }: { rule: AutomationRule }) {
  const { t, i18n } = useTranslation();
  const [pre, setPre] = useState<AutomationPreview | null>(null);
  const [log, setLog] = useState<AutomationFire[] | null>(null);
  const [err, setErr] = useState(false);
  const go = async (what: 'pre' | 'log') => {
    setErr(false);
    try { if (what === 'pre') setPre(await getAutomationPreview(rule.id)); else setLog((await getAutomationLog(rule.id)).fires); } catch { setErr(true); }
  };
  return (
    <div className="mt-2 space-y-1">
      <div className="flex gap-2">
        <button className="btn" data-testid={`ab-pre-${rule.code}`} onClick={() => void go('pre')}>{t('automations.preview')}</button>
        <button className="btn" data-testid={`ab-log-${rule.code}`} onClick={() => void go('log')}>{t('automations.log')}</button>
      </div>
      {err && <p className="text-xs text-danger" role="alert">{t('automations.probe_failed')}</p>}
      {pre && <p className="text-xs" data-testid={`ab-pre-out-${rule.code}`}>{t('automations.preview_result', { count: pre.would_fire })}</p>}
      {log && (log.length === 0 ? <p className="text-xs text-mute" data-testid={`ab-log-out-${rule.code}`}>{t('automations.log_empty')}</p> : (
        <ul className="list-disc ps-4 text-xs" data-testid={`ab-log-out-${rule.code}`}>{log.slice(0, 8).map((f) => <li key={`${f.period_key}-${f.target}`}>{fmtDateTime(f.fired_at, i18n.language)} · {f.target}</li>)}</ul>
      ))}
    </div>
  );
}

const blank = () => ({ code: '', label_en: '', label_ar: '', trigger: 'state_reached', state: 'in_approval', days: '3', register: '', action: 'notify', schedule: '', create_as: '', audience: 'system_admin', module: '', group: '', title_en: '', title_ar: '', body_en: '', body_ar: '' });

/**
 * Settings, Alerts, Automation builder (admin only; contract 0.15.8024, migration 8024, spec I-1): trigger + conditions + a notify action. Starter rules
 * are seeded OFF. The alert rules and link triggers are listed read through and edited on their own screens. The database validates every rule.
 */
export function AutomationBuilder() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const q = useAutomations();
  const create = useCreateAutomation();
  const update = useUpdateAutomation();
  const [form, setForm] = useState<ReturnType<typeof blank> | null>(null);
  if (!q.data) return <section className="card p-4" data-testid="page-automations"><QueryFallback queries={[q]} testid="ab-loading" /></section>;
  const { rules, alert_rules, link_triggers, catalogue } = q.data;
  const ar = i18n.language === 'ar';
  const cat = catalogue as { pm_schedules?: { id: string; name_en: string; name_ar: string | null; register_key: string }[]; people?: { id: string; display_name: string }[]; states: string[]; registers: { register_key: string; name_en: string; name_ar: string | null }[]; groups: { id: string; name: string }[]; modules: { key: string; name_en: string }[] };
  const set = (k: keyof ReturnType<typeof blank>, v: string) => setForm((f) => (f ? { ...f, [k]: v } : f));
  const flip = (r: AutomationRule) => update.mutate({ id: r.id, version: r.version, body: { ...toInput(r, !r.enabled), reason: r.enabled ? 'switch off' : 'switch on' } }, { onSuccess: () => toast(t('automations.saved')) });
  const submit = (reason: string) => {
    if (!form) return;
    const trigger_params: Record<string, unknown> = {};
    if (form.trigger === 'state_reached') trigger_params.state = form.state;
    if (form.trigger === 'record_idle') { trigger_params.state = form.state; trigger_params.days = Number(form.days); }
    if (form.trigger === 'date_reached') trigger_params.days = Number(form.days);
    const audience: Record<string, unknown> = { type: form.audience };
    if (form.audience === 'module') audience.module = form.module;
    if (form.audience === 'group') audience.group_id = form.group;
    const draft = form.action === 'pm_draft';
    create.mutate({
      code: form.code, label_en: form.label_en, label_ar: form.label_ar, trigger_kind: form.trigger, trigger_params,
      conditions: form.register ? { register_key: form.register } : {},
      ...(draft
        ? { action_kind: 'pm_draft' as const, action_params: { schedule_id: form.schedule, create_as: form.create_as } }
        : { audience, title_en: form.title_en, title_ar: form.title_ar, body_en: form.body_en, body_ar: form.body_ar }),
      reason,
    }, { onSuccess: () => { toast(t('automations.saved')); setForm(null); } });
  };
  return (
    <section className="space-y-4" data-testid="page-automations">
      <header className="card space-y-1 p-4">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-lg font-bold">{t('automations.title')}</h2>
          <button className="btn btn-accent" data-testid="ab-new" onClick={() => setForm(blank())}>{t('automations.new')}</button>
        </div>
        <p className="text-sm text-mute">{t('automations.note')}</p>
      </header>
      <div className="card space-y-3 p-4">
        {rules.length === 0 && <p className="text-sm text-mute" data-testid="ab-empty">{t('automations.empty')}</p>}
        <ul className="grid gap-3 md:grid-cols-2">
          {rules.map((r) => (
            <li key={r.id} className="rounded-lg border border-line p-3" data-testid={`ab-rule-${r.code}`}>
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-xs text-mute">{r.code}{r.is_starter ? ` · ${t('automations.starter')}` : ''}</span>
                <span className={`rounded px-1.5 py-0.5 text-xs ${r.enabled ? 'bg-accent/10 text-accent' : 'bg-card2 text-mute'}`} data-testid={`ab-state-${r.code}`}>{r.enabled ? t('automations.on') : t('automations.off')}</span>
              </div>
              <p className="mt-2 text-sm font-semibold">{ar ? r.label_ar : r.label_en}</p>
              <p className="text-sm">{t(`automations.t_${r.trigger_kind}`)} · {r.action_kind === 'pm_draft' ? t('automations.act_pm_draft') : t(`automations.a_${String((r.audience as { type?: string }).type ?? 'system_admin')}`)}</p>
              <div className="mt-2 flex flex-wrap gap-2">
                <button className="btn" disabled={update.isPending} data-testid={`ab-flip-${r.code}`} onClick={() => flip(r)}>{r.enabled ? t('automations.switch_off') : t('automations.switch')}</button>
              </div>
              <Probe rule={r} />
            </li>
          ))}
        </ul>
        {update.isError && <p className="text-xs text-danger" role="alert">{errText(update.error, t)}</p>}
      </div>
      <div className="card space-y-2 p-4" data-testid="ab-readthrough">
        <h3 className="font-semibold">{t('automations.readthrough')}</h3>
        <p className="text-sm">{t('automations.alert_rules')}: {alert_rules.length} · {t('automations.link_triggers')}: {link_triggers.length}</p>
        <ul className="list-disc ps-4 text-xs text-mute">{alert_rules.map((a) => <li key={a.code}>{ar ? a.title_ar : a.title_en} · {a.enabled ? t('automations.on') : t('automations.off')}</li>)}</ul>
      </div>
      {form && (
        <FormDialog open onClose={() => setForm(null)} testid="ab-dialog" title={t('automations.new_title')} busy={create.isPending} error={create.isError ? errText(create.error, t) : null} onSubmit={submit} disabled={!form.code || (form.action === 'pm_draft' && (!form.schedule || !form.create_as || !form.register))}>
          <p className="text-xs text-mute">{t('automations.edit_note')}</p>
          <div className="grid gap-2">
            <label className="text-sm">{t('automations.code')}<input className="input w-full" data-testid="ab-code" value={form.code} onChange={(e) => set('code', e.target.value)} /></label>
            <label className="text-sm">{t('automations.label_en')}<input className="input w-full" value={form.label_en} onChange={(e) => set('label_en', e.target.value)} /></label>
            <label className="text-sm">{t('automations.label_ar')}<input className="input w-full" dir="rtl" value={form.label_ar} onChange={(e) => set('label_ar', e.target.value)} /></label>
            <label className="text-sm">{t('automations.action')}
              <select className="input w-full" data-testid="ab-action" value={form.action} onChange={(e) => set('action', e.target.value)}>
                <option value="notify">{t('automations.act_notify')}</option><option value="pm_draft">{t('automations.act_pm_draft')}</option></select></label>
            <label className="text-sm">{t('automations.trigger')}
              <select className="input w-full" data-testid="ab-trigger" value={form.trigger} onChange={(e) => set('trigger', e.target.value)}>{TRIGGERS.filter((k) => form.action !== 'pm_draft' || k !== 'weekly_status_missing').map((k) => <option key={k} value={k}>{t(`automations.t_${k}`)}</option>)}</select></label>
            {(form.trigger === 'state_reached' || form.trigger === 'record_idle') && (
              <label className="text-sm">{t('automations.state')}
                <select className="input w-full" value={form.state} onChange={(e) => set('state', e.target.value)}>{cat.states.map((s) => <option key={s} value={s}>{s}</option>)}</select></label>
            )}
            {(form.trigger === 'record_idle' || form.trigger === 'date_reached') && (
              <label className="text-sm">{t('automations.days')}<input className="input w-full" inputMode="numeric" value={form.days} onChange={(e) => set('days', e.target.value)} /></label>
            )}
            <label className="text-sm">{t('automations.register')}
              <select className="input w-full" value={form.register} onChange={(e) => set('register', e.target.value)}>
                <option value="">{t('automations.any_register')}</option>{cat.registers.map((r) => <option key={r.register_key} value={r.register_key}>{ar && r.name_ar ? r.name_ar : r.name_en}</option>)}</select></label>
            {form.action === 'pm_draft' && (
              <>
                <p className="text-xs text-mute">{t('automations.pm_note')}</p>
                <label className="text-sm">{t('automations.pm_schedule')}
                  <select className="input w-full" data-testid="ab-schedule" value={form.schedule} onChange={(e) => set('schedule', e.target.value)}><option value="" />{(cat.pm_schedules ?? []).map((s) => <option key={s.id} value={s.id}>{ar && s.name_ar ? s.name_ar : s.name_en}</option>)}</select></label>
                <label className="text-sm">{t('automations.pm_create_as')}
                  <select className="input w-full" data-testid="ab-create-as" value={form.create_as} onChange={(e) => set('create_as', e.target.value)}><option value="" />{(cat.people ?? []).map((u) => <option key={u.id} value={u.id}>{u.display_name}</option>)}</select></label>
              </>
            )}
            {form.action === 'notify' && (<>
            <label className="text-sm">{t('automations.audience')}
              <select className="input w-full" data-testid="ab-audience" value={form.audience} onChange={(e) => set('audience', e.target.value)}>{AUDIENCES.map((k) => <option key={k} value={k}>{t(`automations.a_${k}`)}</option>)}</select></label>
            {form.audience === 'module' && <label className="text-sm">{t('automations.module')}
              <select className="input w-full" value={form.module} onChange={(e) => set('module', e.target.value)}><option value="" />{cat.modules.map((m) => <option key={m.key} value={m.key}>{m.name_en}</option>)}</select></label>}
            {form.audience === 'group' && <label className="text-sm">{t('automations.group')}
              <select className="input w-full" value={form.group} onChange={(e) => set('group', e.target.value)}><option value="" />{cat.groups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}</select></label>}
            <label className="text-sm">{t('automations.title_en')}<input className="input w-full" value={form.title_en} onChange={(e) => set('title_en', e.target.value)} /></label>
            <label className="text-sm">{t('automations.title_ar')}<input className="input w-full" dir="rtl" value={form.title_ar} onChange={(e) => set('title_ar', e.target.value)} /></label>
            <label className="text-sm">{t('automations.body_en')}<textarea className="input w-full" value={form.body_en} onChange={(e) => set('body_en', e.target.value)} /></label>
            <label className="text-sm">{t('automations.body_ar')}<textarea className="input w-full" dir="rtl" value={form.body_ar} onChange={(e) => set('body_ar', e.target.value)} /></label>
            <p className="text-xs text-mute">{t('automations.placeholders')}: {'{{record}} {{state}} {{days}} {{register}} {{region}} {{date}} {{week}}'}</p>
            </>)}
          </div>
        </FormDialog>
      )}
    </section>
  );
}
