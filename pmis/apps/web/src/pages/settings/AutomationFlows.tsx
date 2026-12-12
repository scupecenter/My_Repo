import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { getAutomationFlowLog, getAutomationFlowPreview, useAutomationFlows, useCreateAutomationFlow, useUpdateAutomationFlow } from '@/api/settings';
import type { AutomationFlowLog, AutomationFlowPreview } from '@/api/settings';
import type { AutomationFlow, AutomationFlowInput } from '@/api/types';
import { errText, FormDialog } from '@/components/FormDialog';
import { useToast } from '@/components/Toast';
import { fieldErrors } from '@/lib/fields';
import { fmtDateTime } from '@/lib/time';
import { QueryFallback } from '@/components/States';

/**
 * Settings, Alerts, Automations (admin only): the I-1 automation rules (contract 0.15.4297, migration 4297, spec I-1 #3070). One rule = trigger +
 * conditions + actions. A rule never writes an approved record in place: its strongest action is a proposal or an entry draft a person confirms.
 * The alert rules of the two reused kinds and the link triggers are read through here (they live on their own screens). The database owns the
 * closed triggers and actions; this screen only shapes the form and shows the field errors the database answers.
 */
interface Form {
  id: string | null;
  version: number;
  code: string;
  name_en: string;
  name_ar: string;
  kind: string;
  register_key: string;
  to: string[];
  date_field: string;
  days_before: string;
  days_after: string;
  state: string;
  event: string;
  days: string;
  conditions: string;
  notify: boolean;
  audience: string;
  module: string;
  group_id: string;
  role: string;
  n_title_en: string;
  n_title_ar: string;
  n_body_en: string;
  n_body_ar: string;
  n_link: string;
  linkProposal: boolean;
  link_trigger_id: string;
  pmDraft: boolean;
  schedule_id: string;
  enabled: boolean;
}

const EMPTY: Form = {
  id: null, version: 0, code: '', name_en: '', name_ar: '', kind: 'state_changed', register_key: '', to: ['approved'], date_field: '', days_before: '7', days_after: '', state: 'entry', days: '7', event: 'gate_decided', conditions: '',
  notify: true, audience: 'system_admin', module: '', group_id: '', role: '', n_title_en: '', n_title_ar: '', n_body_en: '', n_body_ar: '', n_link: '',
  linkProposal: false, link_trigger_id: '', pmDraft: false, schedule_id: '', enabled: false,
};

const firstNotify = (r: AutomationFlow) => (r.actions as Record<string, unknown>[]).find((a) => a.type === 'notify') as Record<string, unknown> | undefined;
const firstOf = (r: AutomationFlow, type: string) => (r.actions as Record<string, unknown>[]).find((a) => a.type === type) as Record<string, unknown> | undefined;

const toForm = (r: AutomationFlow): Form => {
  const t = r.trigger as Record<string, unknown>;
  const n = firstNotify(r);
  const au = (n?.audience ?? {}) as Record<string, unknown>;
  const lp = firstOf(r, 'link_proposal');
  const pm = firstOf(r, 'pm_draft');
  return {
    id: r.id, version: r.version, code: r.code, name_en: r.name_en, name_ar: r.name_ar,
    kind: String(t.kind ?? 'state_changed'), register_key: String(t.register_key ?? ''),
    to: Array.isArray(t.to) ? (t.to as unknown[]).map(String) : [],
    date_field: String(t.date_field ?? ''), days_before: t.days_before === undefined ? '' : String(t.days_before), days_after: t.days_after === undefined ? '' : String(t.days_after),
    state: String(t.state ?? 'entry'), days: String(t.days ?? '7'), event: String(t.event ?? 'gate_decided'),
    conditions: r.conditions ? JSON.stringify(r.conditions, null, 2) : '',
    notify: n !== undefined, audience: String(au.type ?? 'system_admin'), module: String(au.module ?? ''), group_id: String(au.group_id ?? ''), role: String(au.role ?? ''),
    n_title_en: String(n?.title_en ?? ''), n_title_ar: String(n?.title_ar ?? ''), n_body_en: String(n?.body_en ?? ''), n_body_ar: String(n?.body_ar ?? ''), n_link: String(n?.link ?? ''),
    linkProposal: lp !== undefined, link_trigger_id: String(lp?.link_trigger_id ?? ''),
    pmDraft: pm !== undefined, schedule_id: String(pm?.schedule_id ?? ''),
    enabled: r.enabled,
  };
};

const parseConditions = (s: string): Record<string, unknown> | null | undefined => {
  if (s.trim() === '') return null;
  try { const v: unknown = JSON.parse(s); return typeof v === 'object' && v !== null ? (v as Record<string, unknown>) : undefined; } catch { return undefined; }
};

const toBody = (f: Form): AutomationFlowInput | null => {
  const conditions = parseConditions(f.conditions);
  if (conditions === undefined) return null;
  const trigger: Record<string, unknown> = f.kind === 'state_changed' ? { kind: f.kind, register_key: f.register_key, to: f.to }
    : f.kind === 'date_reached' ? { kind: f.kind, register_key: f.register_key, date_field: f.date_field, ...(f.days_before.trim() !== '' ? { days_before: Number(f.days_before) } : {}), ...(f.days_after.trim() !== '' ? { days_after: Number(f.days_after) } : {}) }
    : f.kind === 'record_idle' ? { kind: f.kind, register_key: f.register_key, state: f.state, days: Number(f.days) }
    : f.kind === 'pmo_event' ? { kind: f.kind, event: f.event }
    : { kind: f.kind };
  const actions: Record<string, unknown>[] = [];
  if (f.notify) {
    const audience: Record<string, unknown> = f.audience === 'module' ? { type: 'module', module: f.module }
      : f.audience === 'group' ? { type: 'group', group_id: f.group_id }
      : f.audience === 'role' ? { type: 'role', role: f.role }
      : { type: f.audience };
    actions.push({ type: 'notify', audience, title_en: f.n_title_en.trim(), title_ar: f.n_title_ar.trim(), body_en: f.n_body_en.trim(), body_ar: f.n_body_ar.trim(), ...(f.n_link.trim() !== '' ? { link: f.n_link.trim() } : {}) });
  }
  if (f.linkProposal) actions.push({ type: 'link_proposal', link_trigger_id: f.link_trigger_id });
  if (f.pmDraft) actions.push({ type: 'pm_draft', schedule_id: f.schedule_id });
  return {
    code: f.code.trim(), name_en: f.name_en.trim(), name_ar: f.name_ar.trim(),
    trigger, conditions, actions, enabled: f.enabled,
  };
};

/** Preview (dry run) and log of one rule: read only, nothing is done. */
function RuleProbe({ rule }: { rule: AutomationFlow }) {
  const { t, i18n } = useTranslation();
  const [preview, setPreview] = useState<AutomationFlowPreview | null>(null);
  const [log, setLog] = useState<AutomationFlowLog | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(false);
  const go = async (what: 'preview' | 'log') => {
    setBusy(true); setErr(false);
    try { if (what === 'preview') setPreview(await getAutomationFlowPreview(rule.id)); else setLog(await getAutomationFlowLog(rule.id)); } catch { setErr(true); } finally { setBusy(false); }
  };
  return (
    <div className="mt-2 space-y-1">
      <div className="flex flex-wrap gap-2">
        <button className="btn" disabled={busy} title={t('automationFlows.preview_tip')} data-testid={`am-preview-${rule.code}`} onClick={() => void go('preview')}>{t('automationFlows.preview')}</button>
        <button className="btn" disabled={busy} title={t('automationFlows.log_tip')} data-testid={`am-log-${rule.code}`} onClick={() => void go('log')}>{t('automationFlows.log')}</button>
      </div>
      {err && <p className="text-xs text-danger" role="alert">{t('automationFlows.probe_failed')}</p>}
      {preview && <p className="text-xs" data-testid={`am-preview-out-${rule.code}`}>{t('automationFlows.preview_result', { count: preview.total })}{preview.targets.length > 0 ? ` ${preview.targets.map((x) => x.label ?? x.target).join(', ')}` : ''}</p>}
      {log && (
        <div className="text-xs" data-testid={`am-log-out-${rule.code}`}>
          {log.fires.length === 0 ? <p className="text-mute">{t('automationFlows.log_empty')}</p> : (
            <ul className="list-disc ps-4">{log.fires.slice(0, 8).map((f) => (
              <li key={`${f.period_key}-${f.target}`}>{fmtDateTime(f.fired_at, i18n.language)} · {f.period_key} · {f.target}</li>
            ))}</ul>
          )}
        </div>
      )}
    </div>
  );
}

export function AutomationFlows() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const q = useAutomationFlows();
  const create = useCreateAutomationFlow();
  const update = useUpdateAutomationFlow();
  const [f, setF] = useState<Form | null>(null);
  const [askReason, setAskReason] = useState(false);
  if (!q.data) return <section className="card p-4" data-testid="page-automation-flows"><QueryFallback queries={[q]} testid="am-loading" /></section>;

  const { rules, alert_rules, link_triggers, catalogue } = q.data;
  const errs = fieldErrors(create.error ?? update.error);
  const busy = create.isPending || update.isPending;
  const v = f;
  const ar = i18n.language === 'ar';
  const regName = (key: string) => { const r = catalogue.registers.find((x) => x.register_key === key); return r ? (ar && r.name_ar ? r.name_ar : r.name_en) : key; };
  const when = (r: AutomationFlow) => {
    const p = r.trigger as Record<string, unknown>;
    const kind = String(p.kind ?? '');
    if (kind === 'state_changed') return t('automationFlows.when_state', { register: regName(String(p.register_key ?? '')), to: Array.isArray(p.to) ? (p.to as unknown[]).map((x) => t(`automationFlows.state_${String(x)}`)).join(', ') : '' });
    if (kind === 'date_reached') return t('automationFlows.when_date', { register: regName(String(p.register_key ?? '')), field: String(p.date_field ?? ''), before: String(p.days_before ?? ''), after: String(p.days_after ?? '') });
    if (kind === 'record_idle') return t('automationFlows.when_idle', { register: regName(String(p.register_key ?? '')), state: String(p.state ?? ''), days: String(p.days ?? '') });
    if (kind === 'pmo_event') return t('automationFlows.when_pmo', { event: t(`automationFlows.event_${String(p.event ?? 'gate_decided')}`) });
    return t('automationFlows.when_weekly');
  };
  const then = (r: AutomationFlow) => (r.actions as Record<string, unknown>[]).map((a) => {
    if (a.type === 'notify') return t('automationFlows.then_notify', { audience: t(`automationFlows.aud_${String((a.audience as Record<string, unknown> | undefined)?.type ?? 'system_admin')}`) });
    if (a.type === 'link_proposal') return t('automationFlows.then_propose');
    return t('automationFlows.then_draft');
  }).join(' · ');
  const condBad = v !== null && parseConditions(v.conditions) === undefined;
  const bad = !v || v.code.trim().length < 2 || v.name_en.trim() === '' || v.name_ar.trim() === '' || condBad
    || (v.kind !== 'weekly_status_missing' && v.kind !== 'pmo_event' && v.register_key === '')
    || (v.kind === 'state_changed' && v.to.length === 0)
    || (v.kind === 'date_reached' && (v.date_field === '' || (v.days_before.trim() === '' && v.days_after.trim() === '') || (v.days_before.trim() !== '' && (!/^[0-9]+$/.test(v.days_before) || Number(v.days_before) > 365)) || (v.days_after.trim() !== '' && (!/^[0-9]+$/.test(v.days_after) || Number(v.days_after) > 365))))
    || (v.kind === 'record_idle' && (!/^[0-9]+$/.test(v.days) || Number(v.days) < 1 || Number(v.days) > 3650))
    || (!v.notify && !v.linkProposal && !v.pmDraft)
    || (v.notify && (v.n_title_en.trim() === '' || v.n_title_ar.trim() === '' || v.n_body_en.trim() === '' || v.n_body_ar.trim() === '' || (v.audience === 'module' && v.module === '') || (v.audience === 'group' && v.group_id === '') || (v.audience === 'role' && v.role === '')))
    || (v.linkProposal && v.link_trigger_id === '')
    || (v.pmDraft && v.schedule_id === '')
    || ((v.kind === 'weekly_status_missing' || v.kind === 'pmo_event') && (v.linkProposal || v.pmDraft || (v.notify && v.audience === 'ball_holder')))
    || (v.kind !== 'pmo_event' && v.notify && v.audience === 'explicit');
  const fe = (p: string) => errs[p] ? <p role="alert" className="text-xs text-lateInk">{t(`fieldError.${errs[p]}`, { defaultValue: errs[p] })}</p> : null;
  const save = (reason: string) => {
    if (!v) return;
    const body = toBody(v);
    if (!body) return;
    if (v.id) update.mutate({ id: v.id, version: v.version, body: { ...body, reason } }, { onSuccess: () => { toast(t('settings.audited')); setAskReason(false); setF(null); }, onError: () => setAskReason(false) });
    else create.mutate({ ...body, reason }, { onSuccess: () => { toast(t('settings.audited')); setAskReason(false); setF(null); }, onError: () => setAskReason(false) });
  };
  return (
    <section className="space-y-4" data-testid="page-automation-flows">
      <header className="card space-y-1 p-4">
        <h2 className="text-lg font-bold">{t('automationFlows.title')}</h2>
        <p className="text-sm text-mute">{t('automationFlows.note')}</p>
      </header>

      <div className="card space-y-3 p-4">
        <div className="flex items-center justify-between gap-2">
          <h3 className="font-semibold">{t('automationFlows.rules')}</h3>
          {!v && <button className="btn btn-accent" data-testid="am-new" onClick={() => setF(EMPTY)}>{t('automationFlows.new')}</button>}
        </div>
        {rules.length === 0 && <p className="text-sm text-mute" data-testid="am-empty">{t('automationFlows.empty')}</p>}
        <ul className="grid gap-3 md:grid-cols-2">
          {rules.map((r) => (
            <li key={r.id} className="rounded-lg border border-line p-3" data-testid={`am-rule-${r.code}`}>
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-xs text-mute">{r.code}</span>
                <span className={`rounded px-1.5 py-0.5 text-xs ${r.enabled ? 'bg-accent/10 text-accent' : 'bg-card2 text-mute'}`}>{r.enabled ? t('automationFlows.on') : t('automationFlows.off')}</span>
              </div>
              <p className="mt-1 text-sm font-semibold">{ar ? r.name_ar : r.name_en}</p>
              <p className="mt-1 text-sm"><span className="font-semibold">{t('automationFlows.when')}</span> {when(r)}</p>
              <p className="text-sm"><span className="font-semibold">{t('automationFlows.then')}</span> {then(r)}</p>
              {r.conditions && <p className="mt-1 text-xs text-mute">{t('automationFlows.has_conditions')}</p>}
              <div className="mt-2 flex gap-2">
                <button className="btn" data-testid={`am-edit-${r.code}`} onClick={() => setF(toForm(r))}>{t('common.edit')}</button>
              </div>
              <RuleProbe rule={r} />
            </li>
          ))}
        </ul>
      </div>

      <div className="card space-y-3 p-4">
        <h3 className="font-semibold">{t('automationFlows.reused')}</h3>
        <p className="text-xs text-mute">{t('automationFlows.reused_note')}</p>
        <h4 className="text-sm font-semibold">{t('automationFlows.alert_rules')}</h4>
        {alert_rules.length === 0 && <p className="text-sm text-mute">{t('automationFlows.alert_rules_empty')}</p>}
        <ul className="space-y-1 text-sm">
          {alert_rules.map((r) => (
            <li key={r.id} data-testid={`am-alert-${r.code}`}><span className="font-mono text-xs text-mute">{r.code}</span> · {t(`alertRules.kind_${r.kind}`)} · {r.enabled ? t('automationFlows.on') : t('automationFlows.off')}</li>
          ))}
        </ul>
        <h4 className="text-sm font-semibold">{t('automationFlows.link_triggers')}</h4>
        {(link_triggers.triggers as { id: string; register_key: string; field_code: string; target_field: string; enabled: boolean; open_proposals: number }[]).length === 0 && <p className="text-sm text-mute">{t('automationFlows.triggers_empty')}</p>}
        <ul className="space-y-1 text-sm">
          {(link_triggers.triggers as { id: string; register_key: string; field_code: string; target_field: string; enabled: boolean; open_proposals: number }[]).map((x) => (
            <li key={x.id} data-testid={`am-trigger-${x.register_key}-${x.field_code}`}><span className="font-mono text-xs text-mute">{x.register_key}.{x.field_code} → {x.target_field}</span> · {x.enabled ? t('automationFlows.on') : t('automationFlows.off')} · {t('automationFlows.open_proposals', { count: x.open_proposals })}</li>
          ))}
        </ul>
        <p><Link className="text-xs underline" to="/admin/settings/alerts/rules">{t('automationFlows.manage_rules')}</Link>{' · '}<Link className="text-xs underline" to="/admin/settings/alerts/triggers">{t('automationFlows.manage_triggers')}</Link></p>
      </div>

      {v && (
        <fieldset className="card space-y-3 p-4" data-testid="am-form">
          <legend className="text-sm font-semibold">{v.id ? t('automationFlows.edit') : t('automationFlows.new')}</legend>
          <div className="flex flex-wrap gap-3">
            <label className="text-sm font-semibold">{t('automationFlows.code')}
              <input className="input mt-1 font-normal" data-testid="am-code" value={v.code} disabled={v.id !== null} onChange={(e) => setF({ ...v, code: e.target.value })} /></label>
            <label className="text-sm font-semibold">{t('automationFlows.name_en')}
              <input className="input mt-1 font-normal" data-testid="am-name_en" dir="ltr" value={v.name_en} onChange={(e) => setF({ ...v, name_en: e.target.value })} /></label>
            <label className="text-sm font-semibold">{t('automationFlows.name_ar')}
              <input className="input mt-1 font-normal" data-testid="am-name_ar" dir="rtl" value={v.name_ar} onChange={(e) => setF({ ...v, name_ar: e.target.value })} /></label>
            <label className="text-sm font-semibold">{t('automationFlows.kind')}
              <select className="input mt-1 font-normal" data-testid="am-kind" value={v.kind} disabled={v.id !== null} onChange={(e) => setF({ ...v, kind: e.target.value, to: e.target.value === 'state_changed' ? ['approved'] : v.to })}>
                {catalogue.triggers.map((k) => <option key={k.kind} value={k.kind}>{t(`automationFlows.kind_${k.kind}`)}</option>)}
              </select></label>
          </div>
          {v.kind !== 'weekly_status_missing' && v.kind !== 'pmo_event' && (
            <label className="block text-sm font-semibold">{t('automationFlows.register')}
              <select className="input mt-1 font-normal" data-testid="am-register" value={v.register_key} onChange={(e) => setF({ ...v, register_key: e.target.value, date_field: '' })}>
                <option value="">{t('registers.choose')}</option>
                {catalogue.registers.map((r) => <option key={r.register_key} value={r.register_key}>{ar && r.name_ar ? r.name_ar : r.name_en}</option>)}
              </select></label>
          )}
          {v.kind === 'state_changed' && (
            <fieldset className="space-y-1">
              <legend className="text-sm font-semibold">{t('automationFlows.to')}</legend>
              {catalogue.states.map((s) => (
                <label key={s} className="me-4 inline-flex items-center gap-1 text-sm">
                  <input type="checkbox" data-testid={`am-to-${s}`} checked={v.to.includes(s)} onChange={(e) => setF({ ...v, to: e.target.checked ? [...v.to, s] : v.to.filter((x) => x !== s) })} />
                  {t(`automationFlows.state_${s}`)}
                </label>
              ))}
            </fieldset>
          )}
          {v.kind === 'date_reached' && (
            <div className="flex flex-wrap gap-3">
              <label className="text-sm font-semibold">{t('automationFlows.date_field')}
                <select className="input mt-1 font-normal" data-testid="am-date-field" value={v.date_field} onChange={(e) => setF({ ...v, date_field: e.target.value })}>
                  <option value="">{t('registers.choose')}</option>
                  {catalogue.date_fields.filter((d) => d.register_key === v.register_key).map((d) => <option key={d.code} value={d.code}>{ar && d.label_ar ? d.label_ar : d.label_en}</option>)}
                </select></label>
              <label className="text-sm font-semibold">{t('automationFlows.days_before')}
                <input type="number" min={0} max={365} className="input mt-1 w-28 font-normal" data-testid="am-days-before" value={v.days_before} onChange={(e) => setF({ ...v, days_before: e.target.value })} /></label>
              <label className="text-sm font-semibold">{t('automationFlows.days_after')}
                <input type="number" min={0} max={365} className="input mt-1 w-28 font-normal" data-testid="am-days-after" value={v.days_after} onChange={(e) => setF({ ...v, days_after: e.target.value })} /></label>
            </div>
          )}
          {v.kind === 'record_idle' && (
            <div className="flex flex-wrap gap-3">
              <label className="text-sm font-semibold">{t('automationFlows.state')}
                <select className="input mt-1 font-normal" data-testid="am-state" value={v.state} onChange={(e) => setF({ ...v, state: e.target.value })}>
                  {catalogue.record_states.map((s) => <option key={s} value={s}>{s}</option>)}
                </select></label>
              <label className="text-sm font-semibold">{t('automationFlows.days')}
                <input type="number" min={1} max={3650} className="input mt-1 w-28 font-normal" data-testid="am-days" value={v.days} onChange={(e) => setF({ ...v, days: e.target.value })} /></label>
            </div>
          )}
          {v.kind === 'pmo_event' && (
            <label className="block text-sm font-semibold">{t('automationFlows.event')}
              <select className="input mt-1 font-normal" data-testid="am-event" value={v.event} onChange={(e) => setF({ ...v, event: e.target.value })}>
                {(catalogue.pmo_events ?? ['gate_decided', 'demand_accepted']).map((e) => <option key={e} value={e}>{t(`automationFlows.event_${e}`)}</option>)}
              </select></label>
          )}
          {v.kind !== 'weekly_status_missing' && v.kind !== 'pmo_event' && (
            <label className="block text-sm font-semibold">{t('automationFlows.conditions')}
              <textarea className="input mt-1 font-mono text-xs font-normal" rows={3} data-testid="am-conditions" dir="ltr" placeholder='{"op":"and","items":[{"field":"state","op":"eq","value":"entry"}]}' value={v.conditions} onChange={(e) => setF({ ...v, conditions: e.target.value })} />
              <span className="block text-xs font-normal text-mute">{t('automationFlows.conditions_hint')}</span></label>
          )}
          <fieldset className="space-y-3 rounded border border-line p-3">
            <legend className="text-sm font-semibold">{t('automationFlows.actions')}</legend>
            <label className="flex items-center gap-2 text-sm font-semibold">
              <input type="checkbox" data-testid="am-act-notify" checked={v.notify} onChange={(e) => setF({ ...v, notify: e.target.checked })} />{t('automationFlows.act_notify')}</label>
            {v.notify && (
              <div className="space-y-3 ps-6">
                <div className="flex flex-wrap gap-3">
                  <label className="text-sm font-semibold">{t('automationFlows.audience')}
                    <select className="input mt-1 font-normal" data-testid="am-audience" value={v.audience} onChange={(e) => setF({ ...v, audience: e.target.value })}>
                      {catalogue.audiences.map((a) => <option key={a} value={a}>{t(`automationFlows.aud_${a}`)}</option>)}
                    </select></label>
                  {v.audience === 'module' && (
                    <label className="text-sm font-semibold">{t('automationFlows.module')}
                      <select className="input mt-1 font-normal" data-testid="am-module" value={v.module} onChange={(e) => setF({ ...v, module: e.target.value })}>
                        <option value="">{t('registers.choose')}</option>
                        {catalogue.modules.map((m) => <option key={m.key} value={m.key}>{m.name_en}</option>)}
                      </select></label>
                  )}
                  {v.audience === 'group' && (
                    <label className="text-sm font-semibold">{t('automationFlows.group')}
                      <select className="input mt-1 font-normal" data-testid="am-group" value={v.group_id} onChange={(e) => setF({ ...v, group_id: e.target.value })}>
                        <option value="">{t('registers.choose')}</option>
                        {catalogue.groups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
                      </select></label>
                  )}
                  {v.audience === 'role' && (
                    <label className="text-sm font-semibold">{t('automationFlows.role')}
                      <select className="input mt-1 font-normal" data-testid="am-role" value={v.role} onChange={(e) => setF({ ...v, role: e.target.value })}>
                        <option value="">{t('registers.choose')}</option>
                        {catalogue.roles.map((r) => <option key={r.code} value={r.code}>{r.name_en}</option>)}
                      </select></label>
                  )}
                </div>
                <div className="grid gap-3 md:grid-cols-2">
                  <label className="text-sm font-semibold">{t('alertRules.title_en')}
                    <input className="input mt-1 font-normal" data-testid="am-n-title_en" dir="ltr" value={v.n_title_en} onChange={(e) => setF({ ...v, n_title_en: e.target.value })} /></label>
                  <label className="text-sm font-semibold">{t('alertRules.title_ar')}
                    <input className="input mt-1 font-normal" data-testid="am-n-title_ar" dir="rtl" value={v.n_title_ar} onChange={(e) => setF({ ...v, n_title_ar: e.target.value })} /></label>
                  <label className="text-sm font-semibold">{t('alertRules.body_en')}
                    <textarea className="input mt-1 font-normal" rows={2} data-testid="am-n-body_en" dir="ltr" value={v.n_body_en} onChange={(e) => setF({ ...v, n_body_en: e.target.value })} /></label>
                  <label className="text-sm font-semibold">{t('alertRules.body_ar')}
                    <textarea className="input mt-1 font-normal" rows={2} data-testid="am-n-body_ar" dir="rtl" value={v.n_body_ar} onChange={(e) => setF({ ...v, n_body_ar: e.target.value })} /></label>
                </div>
                <label className="block text-sm font-semibold">{t('alertRules.link')}
                  <input className="input mt-1 w-64 font-normal" data-testid="am-n-link" dir="ltr" placeholder="/registers/issues" value={v.n_link} onChange={(e) => setF({ ...v, n_link: e.target.value })} /></label>
              </div>
            )}
            <label className="flex items-center gap-2 text-sm font-semibold">
              <input type="checkbox" data-testid="am-act-propose" checked={v.linkProposal} disabled={v.kind === 'weekly_status_missing'} onChange={(e) => setF({ ...v, linkProposal: e.target.checked })} />{t('automationFlows.act_propose')}</label>
            {v.linkProposal && (
              <label className="block ps-6 text-sm font-semibold">{t('automationFlows.link_trigger')}
                <select className="input mt-1 font-normal" data-testid="am-link-trigger" value={v.link_trigger_id} onChange={(e) => setF({ ...v, link_trigger_id: e.target.value })}>
                  <option value="">{t('registers.choose')}</option>
                  {(link_triggers.triggers as { id: string; register_key: string; field_code: string; target_field: string; enabled: boolean }[]).map((x) => <option key={x.id} value={x.id}>{x.register_key}.{x.field_code} → {x.target_field}</option>)}
                </select></label>
            )}
            <label className="flex items-center gap-2 text-sm font-semibold">
              <input type="checkbox" data-testid="am-act-draft" checked={v.pmDraft} onChange={(e) => setF({ ...v, pmDraft: e.target.checked })} />{t('automationFlows.act_draft')}</label>
            {v.pmDraft && (
              <label className="block ps-6 text-sm font-semibold">{t('automationFlows.schedule')}
                <select className="input mt-1 font-normal" data-testid="am-schedule" value={v.schedule_id} onChange={(e) => setF({ ...v, schedule_id: e.target.value })}>
                  <option value="">{t('registers.choose')}</option>
                  {(catalogue.schedules as { id: string; name_en: string; name_ar?: string | null; register_key: string; active?: boolean }[]).map((s) => <option key={s.id} value={s.id}>{ar && s.name_ar ? s.name_ar : s.name_en} ({s.register_key})</option>)}
                </select></label>
            )}
          </fieldset>
          <label className="flex items-center gap-2 text-sm font-semibold">
            <input type="checkbox" data-testid="am-enabled" checked={v.enabled} onChange={(e) => setF({ ...v, enabled: e.target.checked })} />{t('automationFlows.enabled')}</label>
          {condBad && <p role="alert" className="text-xs text-danger">{t('automationFlows.conditions_bad')}</p>}
          {['/code', '/name_en', '/name_ar', '/trigger', '/trigger/register_key', '/trigger/to', '/trigger/date_field', '/trigger/days_before', '/trigger/days_after', '/trigger/state', '/trigger/days', '/conditions', '/actions'].map((p) => <span key={p}>{fe(p)}</span>)}
          <div className="flex gap-2">
            <button className="btn btn-accent" data-testid="am-save" disabled={bad || busy} onClick={() => setAskReason(true)}>{t('common.save')}</button>
            <button className="btn" data-testid="am-cancel" onClick={() => setF(null)}>{t('common.cancel')}</button>
          </div>
        </fieldset>
      )}
      {askReason && (
        <FormDialog open onClose={() => setAskReason(false)} testid="am-dialog" title={t('automationFlows.title')} busy={busy}
          error={(create.isError || update.isError) && !Object.keys(errs).length ? errText((create.error ?? update.error)!, t) : null}
          onSubmit={save} />
      )}
    </section>
  );
}
