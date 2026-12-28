import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { getAutomationFlowLog, getAutomationFlowPreview, getGovernancePreview, useAutomationFlows, useCreateAutomationFlow, useReplayAutomationEvent, useSetGovernanceSettings, useSetOrchestrationSettings, useUpdateAutomationFlow } from '@/api/settings';
import type { AutomationFlowLog, AutomationFlowPreview, GovernancePreview, GovernanceSettings } from '@/api/settings';
import type { AutomationFlow, AutomationFlowInput } from '@/api/types';
import { errText, FormDialog } from '@/components/FormDialog';
import { useToast } from '@/components/Toast';
import { fieldErrors, fieldErrorId } from '@/lib/fields';
import { fmtDateTime } from '@/lib/time';
import { QueryFallback } from '@/components/States';
import { Select } from '@/components/ui/Select';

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
  taskCreate: boolean;
  task_def_code: string;
  task_due_days: string;
  taskComplete: boolean;
  task_complete_code: string;
  enabled: boolean;
  event: string;
  source: string;
  every_hours: string;
  field: string;
  setting_key: string;
  key_prefix: string;
  escalate: boolean;
  email: boolean;
  webhook: boolean;
  assign: boolean;
  assign_user_id: string;
  transition: boolean;
  to_state: string;
  create: boolean;
  create_register_key: string;
  fill: boolean;
  fill_field: string;
  fill_value: string;
  comment: boolean;
  comment_text: string;
}

const EMPTY: Form = {
  id: null, version: 0, code: '', name_en: '', name_ar: '', kind: 'state_changed', register_key: '', to: ['approved'], date_field: '', days_before: '7', days_after: '', state: 'entry', days: '7', conditions: '',
  notify: true, audience: 'system_admin', module: '', group_id: '', role: '', n_title_en: '', n_title_ar: '', n_body_en: '', n_body_ar: '', n_link: '',
  linkProposal: false, link_trigger_id: '', pmDraft: false, schedule_id: '', enabled: false,
  taskCreate: false, task_def_code: '', task_due_days: '7', taskComplete: false, task_complete_code: '',
  event: 'gate_decided', source: 'pmo', every_hours: '24', field: '', setting_key: '', key_prefix: '',
  escalate: false, email: false, webhook: false, assign: false, assign_user_id: '',
  transition: false, to_state: 'review', create: false, create_register_key: '',
  fill: false, fill_field: '', fill_value: '', comment: false, comment_text: '',
};

const firstNotify = (r: AutomationFlow) => (r.actions as Record<string, unknown>[]).find((a) => a.type === 'notify') as Record<string, unknown> | undefined;
const firstOf = (r: AutomationFlow, type: string) => (r.actions as Record<string, unknown>[]).find((a) => a.type === type) as Record<string, unknown> | undefined;

const toForm = (r: AutomationFlow): Form => {
  const t = r.trigger as Record<string, unknown>;
  const n = firstNotify(r);
  const au = (n?.audience ?? {}) as Record<string, unknown>;
  const lp = firstOf(r, 'link_proposal');
  const pm = firstOf(r, 'pm_draft');
  const esc = firstOf(r, 'escalate');
  const em = firstOf(r, 'email');
  const asg = firstOf(r, 'assign');
  const trn = firstOf(r, 'transition');
  const crt = firstOf(r, 'create');
  const fil = firstOf(r, 'fill');
  const cmt = firstOf(r, 'comment');
  const tcr = firstOf(r, 'task_create');
  const tco = firstOf(r, 'task_complete');
  const msg = n ?? esc ?? em;
  const mau = (msg?.audience ?? {}) as Record<string, unknown>;
  return {
    id: r.id, version: r.version, code: r.code, name_en: r.name_en, name_ar: r.name_ar,
    kind: String(t.kind ?? 'state_changed'), register_key: String(t.register_key ?? ''),
    to: Array.isArray(t.to) ? (t.to as unknown[]).map(String) : [],
    date_field: String(t.date_field ?? ''), days_before: t.days_before === undefined ? '' : String(t.days_before), days_after: t.days_after === undefined ? '' : String(t.days_after),
    state: String(t.state ?? 'entry'), days: String(t.days ?? '7'),
    conditions: r.conditions ? JSON.stringify(r.conditions, null, 2) : '',
    notify: n !== undefined, audience: String(mau.type ?? au.type ?? 'system_admin'), module: String(mau.module ?? ''), group_id: String(mau.group_id ?? ''), role: String(mau.role ?? ''),
    n_title_en: String(msg?.title_en ?? ''), n_title_ar: String(msg?.title_ar ?? ''), n_body_en: String(msg?.body_en ?? ''), n_body_ar: String(msg?.body_ar ?? ''), n_link: String(msg?.link ?? ''),
    linkProposal: lp !== undefined, link_trigger_id: String(lp?.link_trigger_id ?? ''),
    pmDraft: pm !== undefined, schedule_id: String(pm?.schedule_id ?? ''),
    enabled: r.enabled,
    event: String(t.event ?? 'gate_decided'), source: String(t.source ?? 'pmo'),
    every_hours: String(t.every_hours ?? '24'), field: String(t.field ?? ''),
    setting_key: String(t.setting_key ?? ''), key_prefix: String(t.key_prefix ?? ''),
    escalate: esc !== undefined, email: em !== undefined, webhook: firstOf(r, 'webhook') !== undefined,
    assign: asg !== undefined, assign_user_id: String(asg?.user_id ?? ''),
    transition: trn !== undefined, to_state: String(trn?.to_state ?? 'review'),
    create: crt !== undefined, create_register_key: String(crt?.register_key ?? ''),
    fill: fil !== undefined, fill_field: String(fil?.field ?? ''), fill_value: fil?.value === undefined ? '' : String(fil.value),
    comment: cmt !== undefined, comment_text: String(cmt?.text ?? ''),
    taskCreate: tcr !== undefined, task_def_code: String(tcr?.task_def_code ?? ''),
    task_due_days: tcr?.due_days === undefined ? '7' : String(tcr.due_days),
    taskComplete: tco !== undefined, task_complete_code: String(tco?.task_def_code ?? ''),
  };
};

const parseConditions = (s: string): Record<string, unknown> | null | undefined => {
  if (s.trim() === '') return null;
  try { const v: unknown = JSON.parse(s); return typeof v === 'object' && v !== null ? (v as Record<string, unknown>) : undefined; } catch { return undefined; }
};

const toBody = (f: Form): AutomationFlowInput | null => {
  const conditions = parseConditions(f.conditions);
  if (conditions === undefined) return null;
  const reg = f.register_key !== '' ? { register_key: f.register_key } : {};
  const trigger: Record<string, unknown> = f.kind === 'state_changed' ? { kind: f.kind, ...reg, to: f.to }
    : f.kind === 'date_reached' ? { kind: f.kind, register_key: f.register_key, date_field: f.date_field, ...(f.days_before.trim() !== '' ? { days_before: Number(f.days_before) } : {}), ...(f.days_after.trim() !== '' ? { days_after: Number(f.days_after) } : {}) }
    : f.kind === 'record_idle' ? { kind: f.kind, ...reg, state: f.state, days: Number(f.days) }
    : f.kind === 'version_created' ? { kind: f.kind, ...reg }
    : f.kind === 'pmo_event' ? { kind: f.kind, event: f.event }
    : f.kind === 'engine_event' ? { kind: f.kind, source: f.source, event: f.event }
    : f.kind === 'record_event' ? { kind: f.kind, ...reg, event: f.event, ...(f.event === 'field_changed' ? { field: f.field } : {}) }
    : f.kind === 'scheduled' ? { kind: f.kind, every_hours: Number(f.every_hours) }
    : f.kind === 'settings_changed' ? { kind: f.kind, ...(f.setting_key.trim() !== '' ? { setting_key: f.setting_key.trim() } : {}), ...(f.key_prefix.trim() !== '' ? { key_prefix: f.key_prefix.trim() } : {}) }
    : { kind: f.kind };
  const actions: Record<string, unknown>[] = [];
  const audience: Record<string, unknown> = f.audience === 'module' ? { type: 'module', module: f.module }
    : f.audience === 'group' ? { type: 'group', group_id: f.group_id }
    : f.audience === 'role' ? { type: 'role', role: f.role }
    : { type: f.audience };
  const message = { audience, title_en: f.n_title_en.trim(), title_ar: f.n_title_ar.trim(), body_en: f.n_body_en.trim(), body_ar: f.n_body_ar.trim(), ...(f.n_link.trim() !== '' ? { link: f.n_link.trim() } : {}) };
  if (f.notify) actions.push({ type: 'notify', ...message });
  if (f.escalate) actions.push({ type: 'escalate', ...message });
  if (f.email) actions.push({ type: 'email', ...message });
  if (f.webhook) actions.push({ type: 'webhook' });
  if (f.assign) actions.push({ type: 'assign', user_id: f.assign_user_id });
  if (f.transition) actions.push({ type: 'transition', to_state: f.to_state });
  if (f.create) actions.push({ type: 'create', register_key: f.create_register_key });
  if (f.fill) actions.push({ type: 'fill', field: f.fill_field, value: f.fill_value });
  if (f.comment) actions.push({ type: 'comment', text: f.comment_text.trim() });
  if (f.linkProposal) actions.push({ type: 'link_proposal', link_trigger_id: f.link_trigger_id });
  if (f.pmDraft) actions.push({ type: 'pm_draft', schedule_id: f.schedule_id });
  if (f.taskCreate) actions.push({ type: 'task_create', task_def_code: f.task_def_code.trim(), due_days: Number(f.task_due_days) });
  if (f.taskComplete) actions.push({ type: 'task_complete', ...(f.task_complete_code.trim() !== '' ? { task_def_code: f.task_complete_code.trim() } : {}) });
  return {
    code: f.code.trim(), name_en: f.name_en.trim(), name_ar: f.name_ar.trim(),
    trigger, conditions: f.register_key === '' ? null : conditions, actions, enabled: f.enabled,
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

type Gov = Omit<GovernanceSettings, 'version' | 'recent_runs' | 'doors'>;
const GOV_KINDS = ['approval', 'duplicate', 'data_quality', 'quarantine', 'permission'] as const;

/** Five governance automations: complete settings, all OFF by default; admin chooses/activates/adds data only. */
function Governance({ value }: { value: GovernanceSettings }) {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const saveGov = useSetGovernanceSettings();
  const [gov, setGov] = useState<Gov | null>(null);
  const [ask, setAsk] = useState(false);
  const [preview, setPreview] = useState<GovernancePreview | null>(null);
  const cur: Gov = gov ?? {
    enabled: value.enabled, notify_admins: value.notify_admins, max_actions_per_run: value.max_actions_per_run,
    approval: value.approval, duplicate: value.duplicate, data_quality: value.data_quality,
    quarantine: value.quarantine, permission: value.permission,
  };
  const setTop = (k: 'enabled' | 'notify_admins', v: boolean) => setGov({ ...cur, [k]: v });
  const setNum = (path: string, v: string) => {
    const next = structuredClone(cur) as unknown as Record<string, unknown>;
    const parts = path.split('.');
    let o: Record<string, unknown> = next;
    for (const part of parts.slice(0, -1)) o = o[part] as Record<string, unknown>;
    o[parts[parts.length - 1]!] = v === '' ? 0 : Number(v);
    setGov(next as unknown as Gov);
  };
  const setBool = (path: string, v: boolean) => {
    const next = structuredClone(cur) as unknown as Record<string, unknown>;
    const parts = path.split('.');
    let o: Record<string, unknown> = next;
    for (const part of parts.slice(0, -1)) o = o[part] as Record<string, unknown>;
    o[parts[parts.length - 1]!] = v;
    setGov(next as unknown as Gov);
  };
  const setList = (path: string, v: string) => {
    const next = structuredClone(cur) as unknown as Record<string, unknown>;
    const parts = path.split('.');
    let o: Record<string, unknown> = next;
    for (const part of parts.slice(0, -1)) o = o[part] as Record<string, unknown>;
    o[parts[parts.length - 1]!] = v.split(',').map((x) => x.trim()).filter(Boolean);
    setGov(next as unknown as Gov);
  };
  const num = (path: string, val: number, min = 0, max = 1000) => (
    <label className="text-sm font-semibold">{t(`automationFlows.gov_${path.replaceAll('.', '_')}`)}
      <input type="number" min={min} max={max} className="input mt-1 w-28 font-normal" data-testid={`gov-${path}`}
        value={val} onChange={(e) => setNum(path, e.target.value)} /></label>
  );
  const bool = (path: string, val: boolean) => (
    <label className="inline-flex items-center gap-1 text-sm">
      <input type="checkbox" data-testid={`gov-${path}`} checked={val} onChange={(e) => setBool(path, e.target.checked)} />
      {t(`automationFlows.gov_${path.replaceAll('.', '_')}`)}</label>
  );
  const list = (path: string, val: string[]) => (
    <label className="text-sm font-semibold">{t(`automationFlows.gov_${path.replaceAll('.', '_')}`)}
      <input className="input mt-1 font-normal" data-testid={`gov-${path}`} dir="ltr" value={val.join(',')}
        onChange={(e) => setList(path, e.target.value)} /></label>
  );
  return (
    <div className="card space-y-4 p-4" data-testid="am-governance">
      <h3 className="font-semibold">{t('automationFlows.gov_title')}</h3>
      <p className="text-xs text-mute">{t('automationFlows.gov_note')}</p>
      <div className="flex flex-wrap gap-4">
        <label className="inline-flex items-center gap-1 text-sm font-semibold">
          <input type="checkbox" data-testid="gov-enabled" checked={cur.enabled} onChange={(e) => setTop('enabled', e.target.checked)} />
          {t('automationFlows.gov_enabled')}</label>
        <label className="inline-flex items-center gap-1 text-sm">
          <input type="checkbox" data-testid="gov-notify_admins" checked={cur.notify_admins} onChange={(e) => setTop('notify_admins', e.target.checked)} />
          {t('automationFlows.gov_notify_admins')}</label>
        {num('max_actions_per_run', cur.max_actions_per_run, 1)}
      </div>
      {GOV_KINDS.map((kind) => (
        <fieldset key={kind} className="space-y-3 rounded border border-line p-3" data-testid={`gov-kind-${kind}`}>
          <legend className="text-sm font-semibold">{t(`automationFlows.gov_${kind}`)}</legend>
          <div className="flex flex-wrap gap-4">
            {bool(`${kind}.enabled`, cur[kind].enabled)}
            {num(`${kind}.max_per_run`, cur[kind].max_per_run, 1)}
            {kind === 'approval' && <>
              {num('approval.escalate_after_days', cur.approval.escalate_after_days, 0, 365)}
              {num('approval.auto_approve_after_days', cur.approval.auto_approve_after_days, 0, 365)}
              {num('approval.max_level', cur.approval.max_level, 1, 9)}
              {bool('approval.allow_final', cur.approval.allow_final)}
              {bool('approval.exclude_returned', cur.approval.exclude_returned)}
              {bool('approval.notify_ball_holder', cur.approval.notify_ball_holder)}
              {list('approval.registers', cur.approval.registers)}
            </>}
            {kind === 'duplicate' && <>
              {num('duplicate.min_confidence', cur.duplicate.min_confidence, 50, 100)}
              {list('duplicate.party_types', cur.duplicate.party_types)}
            </>}
            {kind === 'data_quality' && <>
              {bool('data_quality.trim', cur.data_quality.trim)}
              {bool('data_quality.collapse_spaces', cur.data_quality.collapse_spaces)}
              {bool('data_quality.empty_to_null', cur.data_quality.empty_to_null)}
              {bool('data_quality.lower_email', cur.data_quality.lower_email)}
              {list('data_quality.registers', cur.data_quality.registers)}
              {list('data_quality.states', cur.data_quality.states)}
            </>}
            {kind === 'quarantine' && <>
              {num('quarantine.min_age_hours', cur.quarantine.min_age_hours, 0, 8760)}
              {bool('quarantine.allow_skipped', cur.quarantine.allow_skipped)}
              {list('quarantine.profiles', cur.quarantine.profiles)}
            </>}
            {kind === 'permission' && <>
              {num('permission.renew_within_days', cur.permission.renew_within_days, 0, 365)}
              {num('permission.extend_days', cur.permission.extend_days, 1, 365)}
              {num('permission.max_renewals', cur.permission.max_renewals, 0, 99)}
              {bool('permission.include_assignments', cur.permission.include_assignments)}
              {bool('permission.include_delegations', cur.permission.include_delegations)}
              {bool('permission.exclude_system_admins', cur.permission.exclude_system_admins)}
            </>}
          </div>
        </fieldset>
      ))}
      <p className="text-xs text-mute">{t('automationFlows.gov_doors', {
        merge: value.doors?.contractor_merge ? t('automationFlows.on') : t('automationFlows.off'),
        attachment: value.doors?.attachment_status ? t('automationFlows.on') : t('automationFlows.off'),
      })}</p>
      {preview && <p className="text-sm" data-testid="gov-preview-out">{t('automationFlows.gov_preview_result', {
        approval: preview.approval, duplicate: preview.duplicate, data_quality: preview.data_quality,
        quarantine: preview.quarantine, permission: preview.permission })}</p>}
      {(value.recent_runs?.length ?? 0) > 0 && (
        <ul className="space-y-1 text-xs text-mute">
          {(value.recent_runs ?? []).slice(0, 10).map((r, i) => <li key={i}>{r.kind} · {r.status} · {fmtDateTime(r.created_at, i18n.language)}</li>)}
        </ul>
      )}
      <div className="flex gap-2">
        <button className="btn" data-testid="gov-preview" onClick={() => void getGovernancePreview().then(setPreview)}>{t('automationFlows.preview')}</button>
        <button className="btn btn-accent" data-testid="gov-save" disabled={saveGov.isPending} onClick={() => setAsk(true)}>{t('common.save')}</button>
      </div>
      {ask && (
        <FormDialog open onClose={() => setAsk(false)} testid="gov-dialog" title={t('automationFlows.gov_title')} busy={saveGov.isPending}
          error={saveGov.isError ? errText(saveGov.error!, t) : null}
          onSubmit={(reason) => saveGov.mutate({ ...cur, reason },
            { onSuccess: () => { toast(t('settings.audited')); setAsk(false); setGov(null); }, onError: () => setAsk(false) })} />
      )}
    </div>
  );
}


export function AutomationFlows() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const q = useAutomationFlows();
  const create = useCreateAutomationFlow();
  const setOrch = useSetOrchestrationSettings();
  const [orch, setOrchState] = useState<Record<string, boolean> | null>(null);
  const [askOrchReason, setAskOrchReason] = useState(false);
  const [pendingLevel, setPendingLevel] = useState<'off' | 'notify_only' | 'assist' | 'full' | null>(null);
  const [orchNums, setOrchNums] = useState<Record<string, number> | null>(null);
  const update = useUpdateAutomationFlow();
  const replayEvent = useReplayAutomationEvent();
  const [replaySeq, setReplaySeq] = useState<number | null>(null);
  const [f, setF] = useState<Form | null>(null);
  const [askReason, setAskReason] = useState(false);
  if (!q.data) return <section className="card p-4" data-testid="page-automation-flows"><QueryFallback queries={[q]} testid="am-loading" /></section>;

  const { rules, alert_rules, link_triggers, catalogue, orchestration, governance, event_bus } = q.data;
  const activation = (q.data as unknown as { activation?: {
    level: string;
    prerequisites: { key: string; ok: boolean; page: string; fix: string }[];
    queue: { pending: number; dead: number; oldest_pending_seconds: number | null; last_processed_at: string | null; alert_oldest_over_15m: boolean };
  } }).activation;
  const orchVal = orch ?? { outbox_dead_letter_auto: false, ...Object.fromEntries(Object.entries(orchestration).filter(([k, val]) => k !== 'version' && typeof val === 'boolean').map(([k, val]) => [k, val === true])) };
  const orchNumVal = orchNums ?? {
    outbox_max_attempts: Number((orchestration as Record<string, unknown>).outbox_max_attempts ?? 5),
    outbox_retry_minutes: Number((orchestration as Record<string, unknown>).outbox_retry_minutes ?? 15),
    outbox_batch: Number((orchestration as Record<string, unknown>).outbox_batch ?? 100),
    outbox_dead_letter_delay_minutes: Number((orchestration as Record<string, unknown>).outbox_dead_letter_delay_minutes ?? 60),
    outbox_dead_letter_max_replays: Number((orchestration as Record<string, unknown>).outbox_dead_letter_max_replays ?? 3),
  };
  const errs = fieldErrors(create.error ?? update.error);
  const busy = create.isPending || update.isPending;
  const v = f;
  const ar = i18n.language === 'ar';
  const regName = (key: string) => { if (key === '') return t('automationFlows.all_registers'); const r = catalogue.registers.find((x) => x.register_key === key); return r ? (ar && r.name_ar ? r.name_ar : r.name_en) : key; };
  const when = (r: AutomationFlow) => {
    const p = r.trigger as Record<string, unknown>;
    const kind = String(p.kind ?? '');
    if (kind === 'state_changed') return t('automationFlows.when_state', { register: regName(String(p.register_key ?? '')), to: Array.isArray(p.to) ? (p.to as unknown[]).map((x) => t(`automationFlows.state_${String(x)}`)).join(', ') : '' });
    if (kind === 'date_reached') return t('automationFlows.when_date', { register: regName(String(p.register_key ?? '')), field: String(p.date_field ?? ''), before: String(p.days_before ?? ''), after: String(p.days_after ?? '') });
    if (kind === 'record_idle') return t('automationFlows.when_idle', { register: regName(String(p.register_key ?? '')), state: String(p.state ?? ''), days: String(p.days ?? '') });
    if (kind === 'version_created') return t('automationFlows.when_version', { register: regName(String(p.register_key ?? '')) });
    if (kind === 'weekly_status_missing') return t('automationFlows.when_weekly');
    return `${t(`automationFlows.kind_${kind}`)} ${String(p.source ?? '')} ${String(p.event ?? p.every_hours ?? '')}`.trim();
  };
  const then = (r: AutomationFlow) => (r.actions as Record<string, unknown>[]).map((a) => {
    if (a.type === 'notify') return t('automationFlows.then_notify', { audience: t(`automationFlows.aud_${String((a.audience as Record<string, unknown> | undefined)?.type ?? 'system_admin')}`) });
    if (a.type === 'link_proposal') return t('automationFlows.then_propose');
    if (a.type === 'pm_draft') return t('automationFlows.then_draft');
    if (a.type === 'task_create') return t('automationFlows.then_task_create', { code: String(a.task_def_code ?? '') });
    if (a.type === 'task_complete') return t('automationFlows.then_task_complete');
    return t(`automationFlows.act_${String(a.type)}`, { defaultValue: String(a.type) });
  }).join(' · ');
  const condBad = v !== null && parseConditions(v.conditions) === undefined;
  const bad = !v || v.code.trim().length < 2 || v.name_en.trim() === '' || v.name_ar.trim() === '' || condBad
    || (v.kind === 'date_reached' && v.register_key === '')
    || (v.kind === 'engine_event' && (v.source.trim() === '' || v.event.trim() === ''))
    || (v.kind === 'record_event' && v.event === 'field_changed' && v.field === '')
    || (v.kind === 'scheduled' && (!/^[0-9]+$/.test(v.every_hours) || Number(v.every_hours) < 1 || Number(v.every_hours) > 720))
    || (v.kind === 'state_changed' && v.to.length === 0)
    || (v.kind === 'date_reached' && (v.date_field === '' || (v.days_before.trim() === '' && v.days_after.trim() === '') || (v.days_before.trim() !== '' && (!/^[0-9]+$/.test(v.days_before) || Number(v.days_before) > 365)) || (v.days_after.trim() !== '' && (!/^[0-9]+$/.test(v.days_after) || Number(v.days_after) > 365))))
    || (v.kind === 'record_idle' && (!/^[0-9]+$/.test(v.days) || Number(v.days) < 1 || Number(v.days) > 3650))
    || (!v.notify && !v.escalate && !v.email && !v.webhook && !v.assign && !v.transition && !v.create && !v.fill && !v.comment && !v.linkProposal && !v.pmDraft && !v.taskCreate && !v.taskComplete)
    || ((v.notify || v.escalate || v.email) && (v.n_title_en.trim() === '' || v.n_title_ar.trim() === '' || v.n_body_en.trim() === '' || v.n_body_ar.trim() === '' || (v.audience === 'module' && v.module === '') || (v.audience === 'group' && v.group_id === '') || (v.audience === 'role' && v.role === '')))
    || (v.assign && v.assign_user_id === '') || (v.create && v.create_register_key === '')
    || (v.fill && (v.fill_field === '' || v.fill_value === '')) || (v.comment && v.comment_text.trim() === '')
    || (v.linkProposal && v.link_trigger_id === '')
    || (v.pmDraft && v.schedule_id === '') || (v.taskCreate && v.task_def_code.trim() === '')
    || (['weekly_status_missing', 'pmo_event', 'engine_event', 'scheduled', 'settings_changed'].includes(v.kind) && (v.linkProposal || ((v.notify || v.escalate || v.email) && (v.audience === 'ball_holder' || v.audience === 'entry_holders'))));
  const fe = (p: string) => errs[p] ? <p role="alert" id={fieldErrorId(p)} className="text-xs text-lateInk">{t(`fieldError.${errs[p]}`, { defaultValue: errs[p] })}</p> : null;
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

      <div className="card space-y-3 p-4" data-testid="am-activation">
        <h3 className="font-semibold">{ar ? 'مستوى التفعيل' : 'Activation level'}</h3>
        <p className="text-xs text-mute">
          {ar ? 'إجراء واحد يضبط المفاتيح وناقل الأحداث (كل دقيقة) ويُعكس عند الإيقاف باستعادة القيم السابقة.'
              : 'One action sets the switches and the event bus (every minute); switching off restores the prior values.'}
        </p>
        <div className="flex flex-wrap gap-2">
          {(['off', 'notify_only', 'assist', 'full'] as const).map((level) => (
            <button key={level} className="btn" data-testid={`am-activation-${level}`}
              disabled={setOrch.isPending || activation?.level === level}
              onClick={() => { setPendingLevel(level); setAskOrchReason(true); }} data-level={level}>
              {level}{activation?.level === level ? ' ✓' : ''}
            </button>
          ))}
        </div>
        {(activation?.prerequisites ?? []).map((pre) => (
          <p key={pre.key} className="text-sm" data-testid={`am-prereq-${pre.key}`}>
            {pre.ok ? '✓' : '✗'} {pre.key}{pre.ok ? '' : ` — ${pre.fix} (${pre.page})`}
          </p>
        ))}
        <p className="text-sm" data-testid="am-activation-queue">
          {ar ? 'قيد الانتظار' : 'Pending'}: {activation?.queue.pending ?? 0} · {ar ? 'ميت' : 'Dead'}: {activation?.queue.dead ?? 0}
          {activation?.queue.oldest_pending_seconds != null
            ? ` · ${ar ? 'أقدم انتظار (ثانية)' : 'Oldest pending (s)'}: ${activation.queue.oldest_pending_seconds}` : ''}
          {activation?.queue.last_processed_at
            ? ` · ${ar ? 'آخر تفريغ' : 'Last drain'}: ${activation.queue.last_processed_at}` : ''}
        </p>
        {activation?.queue.alert_oldest_over_15m && (
          <p className="text-sm text-lateInk" role="alert" data-testid="am-activation-alert">
            {ar ? 'أقدم حدث منتظر تجاوز 15 دقيقة.' : 'The oldest pending event is over 15 minutes old.'}
          </p>)}
      </div>

      <div className="card space-y-3 p-4" data-testid="am-orchestration">
        <h3 className="font-semibold">{t('automationFlows.orch_title')}</h3>
        <p className="text-xs text-mute">{t('automationFlows.orch_note')}</p>
        <div className="flex flex-wrap gap-3">
          {Object.keys(orchVal).map((k) => (
            <label key={k} className="inline-flex items-center gap-1 text-sm">
              <input type="checkbox" data-testid={`am-orch-${k}`} checked={orchVal[k] === true}
                onChange={(e) => setOrchState({ ...orchVal, [k]: e.target.checked })} />
              {t(`automationFlows.orch_${k}`, { defaultValue: k })}
            </label>
          ))}
        </div>
        <div className="flex flex-wrap gap-3">
          {(['outbox_max_attempts', 'outbox_retry_minutes', 'outbox_batch', 'outbox_dead_letter_delay_minutes', 'outbox_dead_letter_max_replays'] as const).map((k) => (
            <label key={k} className="inline-flex items-center gap-1 text-sm">
              {t(`automationFlows.orch_${k}`, { defaultValue: k })}
              <input type="number" className="input w-24" data-testid={`am-orch-${k}`} value={orchNumVal[k]}
                min={k === 'outbox_dead_letter_max_replays' ? 0 : 1} max={k === 'outbox_max_attempts' ? 20 : k === 'outbox_retry_minutes' ? 1440 : k === 'outbox_dead_letter_delay_minutes' ? 10080 : k === 'outbox_dead_letter_max_replays' ? 10 : 500}
                onChange={(e) => setOrchNums({ ...orchNumVal, [k]: Number(e.target.value) })} />
            </label>
          ))}
        </div>
        <button className="btn" data-testid="am-orch-save" disabled={setOrch.isPending} onClick={() => setAskOrchReason(true)}>{t('common.save')}</button>
      </div>

      <div className="card space-y-3 p-4" data-testid="am-event-bus">
        <h3 className="font-semibold">{ar ? 'ناقل أحداث الأتمتة' : 'Automation event bus'}</h3>
        <p className="text-xs text-mute">
          {ar
            ? 'ترتيب معرف برقم تسلسلي لكل موضوع، منع تكرار بمفتاح حدوث واحد، إعادة بمحاولات وفاصل من الإعدادات أعلاه، وفشل ظاهر في الرسائل الميتة. التعطيل فعال: إيقاف الاستقبال أو الصادر يوقف الإدخال والتفريغ والإعادة.'
            : 'Defined seq order per subject, one dedupe key per occurrence, retry from the settings above, and visible dead letters. Disable is effective: intake/outbox off stops emit, drain and replay.'}
        </p>
        <p className="text-sm" data-testid="am-event-bus-counts">
          {ar ? 'قيد الانتظار' : 'Pending'}: {event_bus?.counts?.pending ?? 0} · {ar ? 'اكتمل' : 'Done'}: {event_bus?.counts?.done ?? 0} · {ar ? 'ميت' : 'Dead'}: {event_bus?.counts?.dead ?? 0} · {ar ? 'محجوب بالترتيب' : 'Blocked by order'}: {event_bus?.blocked ?? 0}
        </p>
        {(event_bus?.dead_letters ?? []).length === 0
          ? <p className="text-sm text-mute" data-testid="am-event-bus-empty">{ar ? 'لا رسائل ميتة.' : 'No dead letters.'}</p>
          : (
            <ul className="grid gap-2">
              {(event_bus?.dead_letters ?? []).map((d) => (
                <li key={d.seq} className="rounded-lg border border-line p-3 text-sm" data-testid={`am-dead-${d.seq}`}>
                  <span className="font-mono text-xs text-mute">#{d.seq}</span> {d.source}/{d.event} · {d.subject_key} · {ar ? 'محاولات' : 'attempts'} {d.attempts}
                  {d.last_error ? <p className="mt-1 text-xs text-lateInk">{d.last_error}</p> : null}
                  <button className="btn mt-2" data-testid={`am-replay-${d.seq}`} disabled={replayEvent.isPending}
                    onClick={() => setReplaySeq(d.seq)}>{ar ? 'إعادة' : 'Replay'}</button>
                </li>
              ))}
            </ul>
          )}
        {replaySeq !== null && (
          <FormDialog open onClose={() => setReplaySeq(null)} testid="am-replay-dialog"
            title={ar ? 'إعادة حدث ميت' : 'Replay dead event'} busy={replayEvent.isPending}
            error={replayEvent.isError ? errText(replayEvent.error!, t) : null}
            onSubmit={(reason) => replayEvent.mutate({ seq: replaySeq, reason },
              { onSuccess: () => { toast(t('settings.audited')); setReplaySeq(null); }, onError: () => setReplaySeq(null) })} />
        )}
      </div>

      <Governance value={governance} />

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
                <span className="flex gap-1">
                  {r.is_starter && <span className="rounded bg-card2 px-1.5 py-0.5 text-xs text-mute" data-testid={`am-starter-${r.code}`}>{t('automationFlows.starter')}</span>}
                  <span className={`rounded px-1.5 py-0.5 text-xs ${r.enabled ? 'bg-accent/10 text-accent' : 'bg-card2 text-mute'}`}>{r.enabled ? t('automationFlows.on') : t('automationFlows.off')}</span>
                </span>
              </div>
              <p className="mt-1 text-sm font-semibold">{ar ? r.name_ar : r.name_en}</p>
              <p className="mt-1 text-sm"><span className="font-semibold">{t('automationFlows.when')}</span> {when(r)}</p>
              <p className="text-sm"><span className="font-semibold">{t('automationFlows.then')}</span> {then(r)}</p>
              {r.conditions && <p className="mt-1 text-xs text-mute">{t('automationFlows.has_conditions')}</p>}
              {r.enabled && r.armed_at && <p className="mt-1 text-xs text-mute" data-testid={`am-armed-${r.code}`}>{t('automationFlows.armed_at', { at: fmtDateTime(r.armed_at, i18n.language) })}</p>}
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
              <Select className="input mt-1 font-normal" data-testid="am-kind" value={v.kind} disabled={v.id !== null} onChange={(e) => setF({ ...v, kind: e.target.value, to: e.target.value === 'state_changed' ? ['approved'] : v.to })}>
                {catalogue.triggers.map((k) => <option key={k.kind} value={k.kind}>{t(`automationFlows.kind_${k.kind}`)}</option>)}
              </Select></label>
          </div>
          {['state_changed', 'date_reached', 'record_idle', 'record_event', 'version_created'].includes(v.kind) && (
            <label className="block text-sm font-semibold">{t('automationFlows.register')}
              <Select className="input mt-1 font-normal" data-testid="am-register" value={v.register_key} onChange={(e) => setF({ ...v, register_key: e.target.value, date_field: '' })}>
                <option value="">{v.kind === 'date_reached' ? t('registers.choose') : t('automationFlows.all_registers')}</option>
                {catalogue.registers.map((r) => <option key={r.register_key} value={r.register_key}>{ar && r.name_ar ? r.name_ar : r.name_en}</option>)}
              </Select></label>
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
                <Select className="input mt-1 font-normal" data-testid="am-date-field" value={v.date_field} onChange={(e) => setF({ ...v, date_field: e.target.value })}>
                  <option value="">{t('registers.choose')}</option>
                  {catalogue.date_fields.filter((d) => d.register_key === v.register_key).map((d) => <option key={d.code} value={d.code}>{ar && d.label_ar ? d.label_ar : d.label_en}</option>)}
                </Select></label>
              <label className="text-sm font-semibold">{t('automationFlows.days_before')}
                <input type="number" min={0} max={365} className="input mt-1 w-28 font-normal" data-testid="am-days-before" value={v.days_before} onChange={(e) => setF({ ...v, days_before: e.target.value })} /></label>
              <label className="text-sm font-semibold">{t('automationFlows.days_after')}
                <input type="number" min={0} max={365} className="input mt-1 w-28 font-normal" data-testid="am-days-after" value={v.days_after} onChange={(e) => setF({ ...v, days_after: e.target.value })} /></label>
            </div>
          )}
          {v.kind === 'record_idle' && (
            <div className="flex flex-wrap gap-3">
              <label className="text-sm font-semibold">{t('automationFlows.state')}
                <Select className="input mt-1 font-normal" data-testid="am-state" value={v.state} onChange={(e) => setF({ ...v, state: e.target.value })}>
                  {catalogue.record_states.map((s) => <option key={s} value={s}>{s}</option>)}
                </Select></label>
              <label className="text-sm font-semibold">{t('automationFlows.days')}
                <input type="number" min={1} max={3650} className="input mt-1 w-28 font-normal" data-testid="am-days" value={v.days} onChange={(e) => setF({ ...v, days: e.target.value })} /></label>
            </div>
          )}
          {v.kind === 'pmo_event' && (
            <label className="block text-sm font-semibold">{t('automationFlows.event')}
              <Select className="input mt-1 font-normal" data-testid="am-event" value={v.event} onChange={(e) => setF({ ...v, event: e.target.value })}>
                {catalogue.pmo_events.map((x) => <option key={x} value={x}>{t(`automationFlows.pmo_${x}`, { defaultValue: x })}</option>)}
              </Select></label>
          )}
          {v.kind === 'engine_event' && (
            <div className="flex flex-wrap gap-3">
              <label className="text-sm font-semibold">{t('automationFlows.source')}
                <Select className="input mt-1 font-normal" data-testid="am-source" value={v.source} onChange={(e) => setF({ ...v, source: e.target.value })}>
                  {catalogue.engine_sources.map((x) => <option key={x} value={x}>{x}</option>)}
                </Select></label>
              <label className="text-sm font-semibold">{t('automationFlows.event')}
                <input className="input mt-1 font-normal" data-testid="am-event" dir="ltr" value={v.event} onChange={(e) => setF({ ...v, event: e.target.value })} /></label>
            </div>
          )}
          {v.kind === 'settings_changed' && (
            <div className="flex flex-wrap gap-3">
              <label className="text-sm font-semibold">{t('automationFlows.setting_key')}
                <input className="input mt-1 font-normal" data-testid="am-setting-key" dir="ltr" value={v.setting_key} onChange={(e) => setF({ ...v, setting_key: e.target.value, key_prefix: '' })} /></label>
              <label className="text-sm font-semibold">{t('automationFlows.key_prefix')}
                <input className="input mt-1 font-normal" data-testid="am-key-prefix" dir="ltr" value={v.key_prefix} onChange={(e) => setF({ ...v, key_prefix: e.target.value, setting_key: '' })} /></label>
            </div>
          )}
          {v.kind === 'record_event' && (
            <div className="flex flex-wrap gap-3">
              <label className="text-sm font-semibold">{t('automationFlows.event')}
                <Select className="input mt-1 font-normal" data-testid="am-event" value={v.event} onChange={(e) => setF({ ...v, event: e.target.value })}>
                  {catalogue.record_events.map((x) => <option key={x} value={x}>{t(`automationFlows.rec_${x}`, { defaultValue: x })}</option>)}
                </Select></label>
              {v.event === 'field_changed' && (v.register_key === '' ? (
                <label className="text-sm font-semibold">{t('automationFlows.field')}
                  <input className="input mt-1 font-normal" data-testid="am-field" dir="ltr" value={v.field} onChange={(e) => setF({ ...v, field: e.target.value })} /></label>
              ) : (
                <label className="text-sm font-semibold">{t('automationFlows.field')}
                  <Select className="input mt-1 font-normal" data-testid="am-field" value={v.field} onChange={(e) => setF({ ...v, field: e.target.value })}>
                    <option value="">{t('registers.choose')}</option>
                    {catalogue.fields.filter((x) => x.register_key === v.register_key).map((x) => <option key={x.code} value={x.code}>{ar && x.label_ar ? x.label_ar : x.label_en}</option>)}
                  </Select></label>
              ))}
            </div>
          )}
          {v.kind === 'scheduled' && (
            <label className="block text-sm font-semibold">{t('automationFlows.every_hours')}
              <input type="number" min={1} max={720} className="input mt-1 w-28 font-normal" data-testid="am-every-hours" value={v.every_hours} onChange={(e) => setF({ ...v, every_hours: e.target.value })} /></label>
          )}
          {['state_changed', 'date_reached', 'record_idle', 'record_event', 'version_created'].includes(v.kind) && v.register_key !== '' && (
            <label className="block text-sm font-semibold">{t('automationFlows.conditions')}
              <textarea className="input mt-1 font-mono text-xs font-normal" rows={3} data-testid="am-conditions" aria-invalid={condBad || undefined} aria-describedby={condBad ? 'am-conditions-error' : undefined} dir="ltr" placeholder='{"op":"and","items":[{"field":"state","op":"eq","value":"entry"}]}' value={v.conditions} onChange={(e) => setF({ ...v, conditions: e.target.value })} />
              <span className="block text-xs font-normal text-mute">{t('automationFlows.conditions_hint')}</span></label>
          )}
          <fieldset className="space-y-3 rounded border border-line p-3">
            <legend className="text-sm font-semibold">{t('automationFlows.actions')}</legend>
            <label className="flex items-center gap-2 text-sm font-semibold">
              <input type="checkbox" data-testid="am-act-notify" checked={v.notify} onChange={(e) => setF({ ...v, notify: e.target.checked })} />{t('automationFlows.act_notify')}</label>
            <label className="flex items-center gap-2 text-sm font-semibold">
              <input type="checkbox" data-testid="am-act-escalate" checked={v.escalate} onChange={(e) => setF({ ...v, escalate: e.target.checked })} />{t('automationFlows.act_escalate')}</label>
            <label className="flex items-center gap-2 text-sm font-semibold">
              <input type="checkbox" data-testid="am-act-email" checked={v.email} onChange={(e) => setF({ ...v, email: e.target.checked })} />{t('automationFlows.act_email')}</label>
            {(v.notify || v.escalate || v.email) && (
              <div className="space-y-3 ps-6">
                <div className="flex flex-wrap gap-3">
                  <label className="text-sm font-semibold">{t('automationFlows.audience')}
                    <Select className="input mt-1 font-normal" data-testid="am-audience" value={v.audience} onChange={(e) => setF({ ...v, audience: e.target.value })}>
                      {catalogue.audiences.map((a) => <option key={a} value={a}>{t(`automationFlows.aud_${a}`)}</option>)}
                    </Select></label>
                  {v.audience === 'module' && (
                    <label className="text-sm font-semibold">{t('automationFlows.module')}
                      <Select className="input mt-1 font-normal" data-testid="am-module" value={v.module} onChange={(e) => setF({ ...v, module: e.target.value })}>
                        <option value="">{t('registers.choose')}</option>
                        {catalogue.modules.map((m) => <option key={m.key} value={m.key}>{m.name_en}</option>)}
                      </Select></label>
                  )}
                  {v.audience === 'group' && (
                    <label className="text-sm font-semibold">{t('automationFlows.group')}
                      <Select className="input mt-1 font-normal" data-testid="am-group" value={v.group_id} onChange={(e) => setF({ ...v, group_id: e.target.value })}>
                        <option value="">{t('registers.choose')}</option>
                        {catalogue.groups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
                      </Select></label>
                  )}
                  {v.audience === 'role' && (
                    <label className="text-sm font-semibold">{t('automationFlows.role')}
                      <Select className="input mt-1 font-normal" data-testid="am-role" value={v.role} onChange={(e) => setF({ ...v, role: e.target.value })}>
                        <option value="">{t('registers.choose')}</option>
                        {catalogue.roles.map((r) => <option key={r.code} value={r.code}>{r.name_en}</option>)}
                      </Select></label>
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
              <input type="checkbox" data-testid="am-act-webhook" checked={v.webhook} onChange={(e) => setF({ ...v, webhook: e.target.checked })} />{t('automationFlows.act_webhook')}</label>
            <label className="flex items-center gap-2 text-sm font-semibold">
              <input type="checkbox" data-testid="am-act-assign" checked={v.assign} onChange={(e) => setF({ ...v, assign: e.target.checked })} />{t('automationFlows.act_assign')}</label>
            {v.assign && (
              <label className="block ps-6 text-sm font-semibold">{t('automationFlows.assign_user')}
                <Select className="input mt-1 font-normal" data-testid="am-assign-user" value={v.assign_user_id} onChange={(e) => setF({ ...v, assign_user_id: e.target.value })}>
                  <option value="">{t('registers.choose')}</option>
                  {catalogue.users.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                </Select></label>
            )}
            <label className="flex items-center gap-2 text-sm font-semibold">
              <input type="checkbox" data-testid="am-act-transition" checked={v.transition} onChange={(e) => setF({ ...v, transition: e.target.checked })} />{t('automationFlows.act_transition')}</label>
            {v.transition && (
              <label className="block ps-6 text-sm font-semibold">{t('automationFlows.to_state')}
                <Select className="input mt-1 font-normal" data-testid="am-to-state" value={v.to_state} onChange={(e) => setF({ ...v, to_state: e.target.value })}>
                  <option value="entry">entry</option><option value="review">review</option>
                </Select></label>
            )}
            <label className="flex items-center gap-2 text-sm font-semibold">
              <input type="checkbox" data-testid="am-act-create" checked={v.create} onChange={(e) => setF({ ...v, create: e.target.checked })} />{t('automationFlows.act_create')}</label>
            {v.create && (
              <label className="block ps-6 text-sm font-semibold">{t('automationFlows.register')}
                <Select className="input mt-1 font-normal" data-testid="am-create-register" value={v.create_register_key} onChange={(e) => setF({ ...v, create_register_key: e.target.value })}>
                  <option value="">{t('registers.choose')}</option>
                  {catalogue.registers.map((r) => <option key={r.register_key} value={r.register_key}>{ar && r.name_ar ? r.name_ar : r.name_en}</option>)}
                </Select></label>
            )}
            <label className="flex items-center gap-2 text-sm font-semibold">
              <input type="checkbox" data-testid="am-act-fill" checked={v.fill} onChange={(e) => setF({ ...v, fill: e.target.checked })} />{t('automationFlows.act_fill')}</label>
            {v.fill && (
              <div className="flex flex-wrap gap-3 ps-6">
                <label className="text-sm font-semibold">{t('automationFlows.field')}
                  <Select className="input mt-1 font-normal" data-testid="am-fill-field" value={v.fill_field} onChange={(e) => setF({ ...v, fill_field: e.target.value })}>
                    <option value="">{t('registers.choose')}</option>
                    {catalogue.fields.filter((x) => x.register_key === v.register_key).map((x) => <option key={x.code} value={x.code}>{ar && x.label_ar ? x.label_ar : x.label_en}</option>)}
                  </Select></label>
                <label className="text-sm font-semibold">{t('automationFlows.fill_value')}
                  <input className="input mt-1 font-normal" data-testid="am-fill-value" value={v.fill_value} onChange={(e) => setF({ ...v, fill_value: e.target.value })} /></label>
              </div>
            )}
            <label className="flex items-center gap-2 text-sm font-semibold">
              <input type="checkbox" data-testid="am-act-comment" checked={v.comment} onChange={(e) => setF({ ...v, comment: e.target.checked })} />{t('automationFlows.act_comment')}</label>
            {v.comment && (
              <label className="block ps-6 text-sm font-semibold">{t('automationFlows.comment_text')}
                <input className="input mt-1 font-normal" data-testid="am-comment-text" value={v.comment_text} onChange={(e) => setF({ ...v, comment_text: e.target.value })} /></label>
            )}
            <label className="flex items-center gap-2 text-sm font-semibold">
              <input type="checkbox" data-testid="am-act-propose" checked={v.linkProposal} disabled={['weekly_status_missing', 'pmo_event', 'engine_event', 'scheduled', 'settings_changed'].includes(v.kind)} onChange={(e) => setF({ ...v, linkProposal: e.target.checked })} />{t('automationFlows.act_propose')}</label>
            {v.linkProposal && (
              <label className="block ps-6 text-sm font-semibold">{t('automationFlows.link_trigger')}
                <Select className="input mt-1 font-normal" data-testid="am-link-trigger" value={v.link_trigger_id} onChange={(e) => setF({ ...v, link_trigger_id: e.target.value })}>
                  <option value="">{t('registers.choose')}</option>
                  {(link_triggers.triggers as { id: string; register_key: string; field_code: string; target_field: string; enabled: boolean }[]).map((x) => <option key={x.id} value={x.id}>{x.register_key}.{x.field_code} → {x.target_field}</option>)}
                </Select></label>
            )}
            <label className="flex items-center gap-2 text-sm font-semibold">
              <input type="checkbox" data-testid="am-act-draft" checked={v.pmDraft} onChange={(e) => setF({ ...v, pmDraft: e.target.checked })} />{t('automationFlows.act_draft')}</label>
            {v.pmDraft && (
              <label className="block ps-6 text-sm font-semibold">{t('automationFlows.schedule')}
                <Select className="input mt-1 font-normal" data-testid="am-schedule" value={v.schedule_id} onChange={(e) => setF({ ...v, schedule_id: e.target.value })}>
                  <option value="">{t('registers.choose')}</option>
                  {(catalogue.schedules as { id: string; name_en: string; name_ar?: string | null; register_key: string; active?: boolean }[]).map((s) => <option key={s.id} value={s.id}>{ar && s.name_ar ? s.name_ar : s.name_en} ({s.register_key})</option>)}
                </Select></label>
            )}
            <label className="flex items-center gap-2 text-sm font-semibold">
              <input type="checkbox" data-testid="am-act-task-create" checked={v.taskCreate} onChange={(e) => setF({ ...v, taskCreate: e.target.checked })} />{t('automationFlows.act_task_create')}</label>
            {v.taskCreate && (
              <label className="block ps-6 text-sm font-semibold">{t('automationFlows.task_def_code')}
                <input className="input mt-1 font-normal" data-testid="am-task-def-code" value={v.task_def_code} onChange={(e) => setF({ ...v, task_def_code: e.target.value })} /></label>
            )}
            <label className="flex items-center gap-2 text-sm font-semibold">
              <input type="checkbox" data-testid="am-act-task-complete" checked={v.taskComplete} onChange={(e) => setF({ ...v, taskComplete: e.target.checked })} />{t('automationFlows.act_task_complete')}</label>
            {v.taskComplete && (
              <label className="block ps-6 text-sm font-semibold">{t('automationFlows.task_def_code')}
                <input className="input mt-1 font-normal" data-testid="am-task-complete-code" value={v.task_complete_code} onChange={(e) => setF({ ...v, task_complete_code: e.target.value })} /></label>
            )}
          </fieldset>
          <label className="flex items-center gap-2 text-sm font-semibold">
            <input type="checkbox" data-testid="am-enabled" checked={v.enabled} onChange={(e) => setF({ ...v, enabled: e.target.checked })} />{t('automationFlows.enabled')}</label>
          {condBad && <p role="alert" id="am-conditions-error" className="text-xs text-danger">{t('automationFlows.conditions_bad')}</p>}
          {['/code', '/name_en', '/name_ar', '/trigger', '/trigger/register_key', '/trigger/to', '/trigger/date_field', '/trigger/days_before', '/trigger/days_after', '/trigger/state', '/trigger/days', '/conditions', '/actions'].map((p) => <span key={p}>{fe(p)}</span>)}
          <div className="flex gap-2">
            <button className="btn btn-accent" data-testid="am-save" disabled={bad || busy} onClick={() => setAskReason(true)}>{t('common.save')}</button>
            <button className="btn" data-testid="am-cancel" onClick={() => setF(null)}>{t('common.cancel')}</button>
          </div>
        </fieldset>
      )}
      {askOrchReason && (
        <FormDialog open onClose={() => setAskOrchReason(false)} testid="am-orch-dialog" title={t('automationFlows.orch_title')} busy={setOrch.isPending}
          error={setOrch.isError ? errText(setOrch.error!, t) : null}
          onSubmit={(reason) => setOrch.mutate({ enabled: orchVal.enabled === true, assign: orchVal.assign === true, transition: orchVal.transition === true, create: orchVal.create === true, fill: orchVal.fill === true, comment: orchVal.comment === true, escalate: orchVal.escalate === true, email: orchVal.email === true, webhook: orchVal.webhook === true, event_intake: orchVal.event_intake === true, outbox: orchVal.outbox === true,
            outbox_max_attempts: orchNumVal.outbox_max_attempts, outbox_retry_minutes: orchNumVal.outbox_retry_minutes,
            outbox_batch: orchNumVal.outbox_batch, outbox_dead_letter_auto: orchVal.outbox_dead_letter_auto === true,
            outbox_dead_letter_delay_minutes: orchNumVal.outbox_dead_letter_delay_minutes,
            outbox_dead_letter_max_replays: orchNumVal.outbox_dead_letter_max_replays, reason, ...(pendingLevel ? { activation_level: pendingLevel } : {}) },
            { onSuccess: () => { toast(t('settings.audited')); setAskOrchReason(false); setOrchState(null); setPendingLevel(null); }, onError: () => { setAskOrchReason(false); setPendingLevel(null); } })} />
      )}
      {askReason && (
        <FormDialog open onClose={() => setAskReason(false)} testid="am-dialog" title={t('automationFlows.title')} busy={busy}
          error={(create.isError || update.isError) && !Object.keys(errs).length ? errText((create.error ?? update.error)!, t) : null}
          onSubmit={save} />
      )}
    </section>
  );
}
