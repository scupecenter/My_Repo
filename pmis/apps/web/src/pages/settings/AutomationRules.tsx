import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useRegisterDefs } from '@/api/registers';
import { useAutomationRules, useAutomationBuilder, useSaveAutomationBuilder, useAutomationLog, useLinkTriggers, useSaveAutomationRule, useDeleteAutomationRule, usePreviewAutomationRule, type AutomationRule, type AutomationRuleInput, type AutomationBuilderInput } from '@/api/settings';
import { useAutomationRules, useAutomationLog, useLinkTriggers, useSaveAutomationRule, useDeleteAutomationRule, usePreviewAutomationRule, type AutomationRule, type AutomationRuleInput } from '@/api/settings';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { errText } from '@/components/FormDialog';

type Clause = AutomationRuleInput['when'][number];
type Action = AutomationRuleInput['actions'][number];
const blank = (): AutomationRuleInput => ({ code: '', name: '', enabled: false, register_key: '', on: 'created', when: [], actions: [{ kind: 'notify', params: { recipient: 'creator', title: '', body: '' } }] });
const scalar = (text: string): unknown => { try { return JSON.parse(text); } catch { return text; } };
const text = (value: unknown): string => value === undefined ? '' : typeof value === 'string' ? value : JSON.stringify(value);

/** The rule editor uses the register field catalogue and the same action forms as the dry run. No permissions or approval-state actions are offered. */
export function AutomationRules() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const q = useAutomationRules();
  const builder = useAutomationBuilder();
  const saveBuilder = useSaveAutomationBuilder();
  const [cfg, setCfg] = useState<AutomationBuilderInput | null>(null);
  const [cfgReason, setCfgReason] = useState('');
  const defs = useRegisterDefs();
  const triggers = useLinkTriggers();
  const save = useSaveAutomationRule();
  const remove = useDeleteAutomationRule();
  const preview = usePreviewAutomationRule();
  const [selected, setSelected] = useState<AutomationRule | null>(null);
  const [draft, setDraft] = useState<AutomationRuleInput>(blank);
  const [reason, setReason] = useState('');
  const [recordFilter, setRecordFilter] = useState('');
  const [tab, setTab] = useState<'edit' | 'log'>('edit');
  const log = useAutomationLog(tab === 'log' ? selected?.id ?? null : null);
  const tr = (k: string) => t(`automationRules.${k}`);
  const fail = (e: unknown) => toast(errText(e, t), 'err');
  const reset = () => { setSelected(null); setDraft(blank()); setReason(''); setTab('edit'); preview.reset(); };
  const edit = (r: AutomationRule) => { setSelected(r); setDraft({ code: r.code, name: r.name, enabled: r.enabled, register_key: r.register_key, on: r.on, when: structuredClone(r.when), actions: structuredClone(r.actions) }); setReason(''); setTab('edit'); preview.reset(); };
  const patch = (v: Partial<AutomationRuleInput>) => { setDraft((d) => ({ ...d, ...v })); preview.reset(); };
  const clause = (i: number, v: Partial<Clause>) => patch({ when: draft.when.map((c, n) => n === i ? { ...c, ...v } : c) });
  const action = (i: number, v: Action) => patch({ actions: draft.actions.map((a, n) => n === i ? v : a) });
  const fields = defs.data?.find((d) => d.register_key === draft.register_key)?.fields ?? [];
  const fieldOptions = <><option value="">{tr('choose')}</option><option value="state">{tr('state')}</option>{fields.map((f) => <option key={f.code} value={f.code}>{f.code}</option>)}</>;
  const valid = !!draft.register_key && /^[a-z][a-z0-9_]{1,40}$/.test(draft.code) && draft.name.trim().length > 0 && draft.when.every((c) => !!c.field) && draft.actions.length > 0;
  const busy = save.isPending || remove.isPending;
  if (!q.data || !builder.data) return <QueryFallback queries={[q, builder]} testid="automation-loading" />;
  const bcfg = cfg ?? { ...builder.data, reason: '' };
  const num = (k: 'max_rules_per_register' | 'max_clauses' | 'log_keep_days', max: number) => <label>{tr(k === 'max_rules_per_register' ? 'maxRules' : k === 'max_clauses' ? 'maxClauses' : 'keepDays')}<input data-testid={`ab-${k}`} type="number" min={1} max={max} className="input w-full" value={bcfg[k]} onChange={(e) => setCfg({ ...bcfg, [k]: Number(e.target.value) })} /></label>;
  const cfgOk = cfgReason.trim().length >= 3 && bcfg.max_rules_per_register >= 1 && bcfg.max_rules_per_register <= 200 && bcfg.max_clauses >= 1 && bcfg.max_clauses <= 10 && bcfg.log_keep_days >= 1 && bcfg.log_keep_days <= 3650;
  const switchPanel = <form className="space-y-2 rounded border border-line p-4" data-testid="ab-panel" onSubmit={(e) => { e.preventDefault(); if (cfgOk) saveBuilder.mutate({ ...bcfg, reason: cfgReason }, { onError: fail, onSuccess: () => { setCfg(null); setCfgReason(''); toast(tr('builderSaved'), 'ok'); } }); }}>
    <h3 className="font-semibold">{tr('builderTitle')}</h3>
    <p className="text-sm text-mute">{builder.data.enabled ? tr('builderOn') : tr('builderOff')}</p>
    <label className="flex items-center gap-2"><input data-testid="ab-enabled" type="checkbox" checked={bcfg.enabled} onChange={(e) => setCfg({ ...bcfg, enabled: e.target.checked })} />{tr('builderSwitch')}</label>
    <div className="grid gap-3 sm:grid-cols-3">{num('max_rules_per_register', 200)}{num('max_clauses', 10)}{num('log_keep_days', 3650)}</div>
    <label className="block">{tr('reason')}<input data-testid="ab-reason" className="input w-full" minLength={3} maxLength={1000} value={cfgReason} onChange={(e) => setCfgReason(e.target.value)} /></label>
    <button data-testid="ab-save" className="btn btn-accent" type="submit" disabled={!cfgOk || saveBuilder.isPending}>{tr('builderSave')}</button>
  </form>;
  if (!builder.data.enabled) return <section className="space-y-4" data-testid="automation-rules"><header><h2 className="text-lg font-semibold">{tr('title')}</h2><p className="text-sm text-mute">{tr('intro')}</p></header>{switchPanel}</section>;
  return <section className="space-y-4" data-testid="automation-rules">
    <header><h2 className="text-lg font-semibold">{tr('title')}</h2><p className="text-sm text-mute">{tr('intro')}</p><p className="text-xs text-mute">{tr('hourly')}</p></header>
    {switchPanel}
  if (!q.data) return <QueryFallback queries={[q]} testid="automation-loading" />;
  return <section className="space-y-4" data-testid="automation-rules">
    <header><h2 className="text-lg font-semibold">{tr('title')}</h2><p className="text-sm text-mute">{tr('intro')}</p></header>
    <div className="grid gap-4 xl:grid-cols-[minmax(15rem,1fr)_minmax(0,2fr)]">
      <aside className="space-y-2">
        <button className="btn" type="button" onClick={reset}>{tr('new')}</button>
        {!q.data.rules.length && <p>{tr('noRules')}</p>}
        {q.data.rules.map((r) => <article key={r.id} className="rounded border border-line p-3 text-sm" data-testid={`ar-row-${r.id}`}>
          <button type="button" className="font-semibold underline" onClick={() => edit(r)}>{r.name}</button>
          <p className="text-mute" dir="ltr">{r.code} · {r.register_key}</p>
          <p>{tr('lastRun')}: {r.last_run ? new Date(r.last_run).toLocaleString(i18n.language) : tr('never')}</p>
          <label className="flex items-center gap-2"><input type="checkbox" checked={r.enabled} disabled={busy} onChange={(e) => { const why = window.prompt(tr('reason')); if (!why || why.trim().length < 3) return; const { id, version, code, name, register_key, on, when, actions } = r; save.mutate({ id, version, rule: { code, name, register_key, on, when, actions, enabled: e.target.checked }, reason: why }, { onError: fail }); }} />{tr('enabled')}</label>
        </article>)}
      </aside>
      <div className="min-w-0 space-y-3 rounded border border-line p-4">
        <nav className="flex gap-2" aria-label={tr('tabs')}><button type="button" className="btn" aria-pressed={tab === 'edit'} onClick={() => setTab('edit')}>{tr('edit')}</button><button type="button" className="btn" disabled={!selected} aria-pressed={tab === 'log'} onClick={() => setTab('log')}>{tr('log')}</button></nav>
        {tab === 'log' ? <div className="space-y-2" data-testid="ar-log"><label>{tr('recordFilter')}<input className="input w-full" dir="ltr" value={recordFilter} onChange={(e) => setRecordFilter(e.target.value)} /></label>{!log.data ? <QueryFallback queries={[log]} /> : !log.data.items.length ? <p>{tr('noRuns')}</p> : log.data.items.filter((r) => r.record_id.includes(recordFilter.trim())).map((r) => <article key={r.id} className="border-b border-line py-2 text-sm"><p>{new Date(r.at).toLocaleString(i18n.language)} {r.dry_run && <strong>{tr('dry')}</strong>}</p><p dir="ltr">{r.record_id}</p><ul className="break-words">{r.effects.map((e, i) => <li key={i}>{String(e.summary ?? e.kind ?? '')}{e.ok === false ? ` (${String(e.error ?? 'failed')})` : ''}</li>)}</ul></article>)}</div> :
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); if (valid && reason.trim().length >= 3) save.mutate({ id: selected?.id ?? null, version: selected?.version, rule: draft, reason }, { onError: fail, onSuccess: (r) => { edit(r); toast(tr('saved'), 'ok'); } }); }}>
          <div className="grid gap-3 sm:grid-cols-2">
            <label>{tr('code')}<input data-testid="ar-code" className="input w-full" dir="ltr" maxLength={41} required value={draft.code} onChange={(e) => patch({ code: e.target.value })} /></label>
            <label>{tr('name')}<input data-testid="ar-name" className="input w-full" maxLength={120} required value={draft.name} onChange={(e) => patch({ name: e.target.value })} /></label>
          </div>
          <label className="flex items-center gap-2"><input type="checkbox" checked={draft.enabled} onChange={(e) => patch({ enabled: e.target.checked })} />{tr('enabled')}</label>
          <fieldset className="space-y-2"><legend className="font-semibold">{tr('when')}</legend>
            <label>{tr('register')}<select data-testid="ar-register" className="input w-full" required value={draft.register_key} onChange={(e) => patch({ register_key: e.target.value, when: [] })}><option value="">{tr('choose')}</option>{q.data.registers.map((r) => <option key={r.register_key} value={r.register_key}>{i18n.language.startsWith('ar') ? r.name_ar || r.name_en : r.name_en}</option>)}</select></label>
            <label>{tr('event')}<select className="input w-full" value={draft.on} onChange={(e) => patch({ on: e.target.value as AutomationRuleInput['on'] })}>{(['created', 'field_changed', 'state_changed'] as const).map((v) => <option key={v} value={v}>{tr(v)}</option>)}</select></label>
          </fieldset>
          <fieldset className="space-y-2"><legend className="font-semibold">{tr('onlyIf')}</legend>
            {defs.isError && <QueryFallback queries={[defs]} />}
            {draft.when.map((c, i) => <div key={i} className="flex flex-wrap gap-2">
              <select className="input" aria-label={tr('field')} value={c.field} onChange={(e) => clause(i, { field: e.target.value })}>{fieldOptions}</select>
              <select className="input" aria-label={tr('operator')} value={c.op} onChange={(e) => clause(i, { op: e.target.value as Clause['op'] })}>{(['eq', 'ne', 'in', 'gt', 'lt', 'filled', 'empty', 'changed'] as const).map((v) => <option key={v} value={v}>{tr(v)}</option>)}</select>
              {!['filled', 'empty', 'changed'].includes(c.op) && <input className="input min-w-0 flex-1" aria-label={tr('value')} value={text(c.value)} onChange={(e) => clause(i, { value: scalar(e.target.value) })} />}
              <button className="btn" type="button" onClick={() => patch({ when: draft.when.filter((_, n) => n !== i) })}>{tr('remove')}</button>
            </div>)}
            <button className="btn" type="button" disabled={draft.when.length >= builder.data.max_clauses || !draft.register_key} onClick={() => patch({ when: [...draft.when, { field: '', op: 'eq', value: '' }] })}>{tr('addClause')}</button><p className="text-xs text-mute">{tr('valuesHelp')}</p>
            <button className="btn" type="button" disabled={draft.when.length >= 10 || !draft.register_key} onClick={() => patch({ when: [...draft.when, { field: '', op: 'eq', value: '' }] })}>{tr('addClause')}</button><p className="text-xs text-mute">{tr('valuesHelp')}</p>
          </fieldset>
          <fieldset className="space-y-3"><legend className="font-semibold">{tr('then')}</legend>
            {draft.actions.map((a, i) => { const params = a.params as Record<string, unknown>; const param = (k: string, v: unknown) => action(i, { ...a, params: { ...params, [k]: v } }); return <div key={i} className="space-y-2 rounded border border-line p-3">
              <select aria-label={tr('action')} className="input w-full" value={a.kind} onChange={(e) => action(i, { kind: e.target.value as Action['kind'], params: e.target.value === 'notify' ? { recipient: 'creator', title: '', body: '' } : {} })}>{(['notify', 'set_field', 'propose_version'] as const).map((v) => <option key={v} value={v}>{tr(v)}</option>)}</select>
              {a.kind === 'notify' ? <><label>{tr('recipient')}<select className="input w-full" value={String(params.recipient ?? 'creator')} onChange={(e) => param('recipient', e.target.value)}><option value="creator">{tr('creator')}</option><option value="ball_in_court">{tr('holder')}</option></select></label><label>{tr('noticeTitle')}<input data-testid="ar-notice-title" className="input w-full" maxLength={120} required value={text(params.title)} onChange={(e) => param('title', e.target.value)} /></label><label>{tr('body')}<textarea data-testid="ar-body" className="input w-full" maxLength={500} required value={text(params.body)} onChange={(e) => param('body', e.target.value)} /></label></> : a.kind === 'set_field' ? <><label>{tr('field')}<select className="input w-full" required value={text(params.field)} onChange={(e) => param('field', e.target.value)}><option value="">{tr('choose')}</option>{fields.filter((f) => !f.read_only && !f.locked).map((f) => <option key={f.code} value={f.code}>{f.code}</option>)}</select></label><label>{tr('value')}<input className="input w-full" required value={text(params.value)} onChange={(e) => param('value', scalar(e.target.value))} /></label></> : <label>{tr('trigger')}<select className="input w-full" required value={text(params.trigger_id)} onChange={(e) => param('trigger_id', e.target.value)}><option value="">{tr('choose')}</option>{(triggers.data?.triggers ?? []).filter((x) => x.enabled && x.register_key === draft.register_key).map((x) => <option key={x.id} value={x.id}>{x.field_code} → {x.target_register}.{x.target_field}</option>)}</select>{triggers.isError && <QueryFallback queries={[triggers]} />}</label>}
              <button className="btn" type="button" disabled={draft.actions.length === 1} onClick={() => patch({ actions: draft.actions.filter((_, n) => n !== i) })}>{tr('remove')}</button>
            </div>; })}
            <button type="button" className="btn" disabled={draft.actions.length >= 5} onClick={() => patch({ actions: [...draft.actions, { kind: 'notify', params: { recipient: 'creator', title: '', body: '' } }] })}>{tr('addAction')}</button>
          </fieldset>
          <button data-testid="ar-test" type="button" className="btn" disabled={!draft.register_key || preview.isPending} onClick={() => preview.mutate({ id: selected?.id ?? null, register_key: draft.register_key, on: draft.on, when: draft.when, actions: draft.actions }, { onError: fail })}>{tr('test')}</button>
          {preview.data && <div className="rounded bg-hover p-3 text-sm" data-testid="ar-preview"><p>{t('automationRules.wouldFire', { n: preview.data.matched, total: preview.data.records })}</p><p>{tr('previewHelp')}</p><ul>{preview.data.effects.map((e, i) => <li key={i}>{e}</li>)}</ul></div>}
          <label className="block">{tr('reason')}<input data-testid="ar-reason" className="input w-full" minLength={3} maxLength={1000} required value={reason} onChange={(e) => setReason(e.target.value)} /></label>
          <div className="flex gap-2"><button data-testid="ar-save" className="btn btn-accent" type="submit" disabled={!valid || reason.trim().length < 3 || busy}>{tr('save')}</button>{selected && <button type="button" className="btn" disabled={reason.trim().length < 3 || busy} onClick={() => { if (window.confirm(tr('deleteConfirm'))) remove.mutate({ id: selected.id, reason }, { onError: fail, onSuccess: reset }); }}>{tr('delete')}</button>}</div>
        </form>}
      </div>
    </div>
  </section>;
}
