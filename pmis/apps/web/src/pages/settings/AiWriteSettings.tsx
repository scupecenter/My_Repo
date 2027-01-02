import { Link } from 'react-router-dom';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useAiGovernanceReview, useAiOpsPlan, useAiPlcExternalAssess, useAiWriteState, useConfirmAiWrite, useSetAiWrite, useSetAiWriteKey, WRITE_SCOPES, type AiOpsPlan, type AiPlcExternalAssess, type AiWriteConfig, type AiWriteScope, type AiWriteScopeConfig } from '@/api/ai';
import { errText, FormDialog } from '@/components/FormDialog';
import { useToast } from '@/components/Toast';
import { UnsavedGuard } from '@/lib/unsavedGuard';
import { Select } from '@/components/ui/Select';

/**
 * Settings > AI > Write (migration 2020). Everything is off by default and approval is required for every scope. Admin only
 * (the AI settings right, with a reason and a step-up). A scope writes only while the mode above is read and write, the write
 * switch is on, the scope is on and it holds its own write token. A status move always needs the person's approval.
 * Who may ask the AI to write is the right ai.write in the permission grants (no role holds it by default).
 */
export function AiWriteSettings() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useAiWriteState(), set = useSetAiWrite(), setKey = useSetAiWriteKey(), confirm = useConfirmAiWrite();
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [draft, setDraft] = useState<AiWriteConfig | null>(null);
  const [saveOpen, setSaveOpen] = useState(false);
  const [keyScope, setKeyScope] = useState<AiWriteScope | null>(null);
  const [key, setKeyText] = useState('');
  const cur = q.data;
  if (!cur?.can_edit || !cur.write) return null;
  const cfg = draft ?? cur.write;
  const dirty = draft !== null && JSON.stringify(draft) !== JSON.stringify(cur.write);
  const setC = (p: Partial<AiWriteConfig>) => setDraft({ ...cfg, ...p });
  const setS = (s: AiWriteScope, p: Partial<AiWriteScopeConfig>) => setC({ scopes: { ...cfg.scopes, [s]: { ...cfg.scopes[s], ...p } } });
  const ok = cfg.per_user_daily_writes >= 1 && cfg.per_user_daily_writes <= 500 && cfg.global_daily_writes >= 1 && cfg.global_daily_writes <= 50000 && (cfg.proposal_ttl_hours ?? 24) >= 1 && (cfg.proposal_ttl_hours ?? 24) <= 168;
  return (
    <div className="card space-y-3 p-3" data-testid="aiwset">
      <UnsavedGuard scope="settings" dirty={dirty} label={t('ui.guard_settings')} />
      <h3 className="font-medium">{t('aiwrite.set_title')}</h3>
      <p className="text-sm text-mute">{t('aiwrite.set_note')}</p>
      {cur.access !== 'read_write' && <p className="text-sm" data-testid="aiwset-mode">{t('aiwrite.set_mode')}</p>}
      <label className="flex items-center gap-2"><input type="checkbox" data-testid="aiwset-enabled" checked={cfg.enabled} onChange={(e) => setC({ enabled: e.target.checked })} />{t('aiwrite.set_enabled')}</label>
      <ul className="space-y-2">
        {WRITE_SCOPES.map((s) => (
          <li key={s} className="flex flex-wrap items-center gap-3" data-testid={`aiwset-scope-${s}`}>
            <span className="min-w-40 font-medium">{t(`aiwrite.scope_${s}`)}</span>
            <label className="flex items-center gap-1"><input type="checkbox" data-testid={`aiwset-on-${s}`} checked={cfg.scopes[s].enabled} onChange={(e) => setS(s, { enabled: e.target.checked })} />{t('aiwrite.set_on')}</label>
            <label className="flex items-center gap-1"><input type="checkbox" data-testid={`aiwset-appr-${s}`} checked={s === 'status_moves' || cfg.scopes[s].approval_required} disabled={s === 'status_moves'} onChange={(e) => setS(s, { approval_required: e.target.checked })} />{t('aiwrite.set_appr')}</label>
            <label className="flex items-center gap-1">{t('aiwrite.set_phase')}
              <Select className="input w-28" data-testid={`aiwset-phase-${s}`} value={cfg.scopes[s].phase ?? 'off'} onChange={(e) => setS(s, { phase: e.target.value as 'off' | 'pilot' | 'general' })}>
                <option value="off">{t('aiwrite.phase_off')}</option><option value="pilot">{t('aiwrite.phase_pilot')}</option><option value="general">{t('aiwrite.phase_general')}</option>
              </Select></label>
            <span className="text-sm text-mute" data-testid={`aiwset-key-${s}`}>{cur.has_key?.[s] ? t('aiwrite.set_has_key') : t('aiwrite.set_no_key')}</span>
            <button type="button" className="btn" data-testid={`aiwset-keybtn-${s}`} onClick={() => setKeyScope(s)}>{t('aiwrite.set_key')}</button>
          </li>
        ))}
      </ul>
      <label className="flex items-center gap-2"><input type="checkbox" data-testid="aiwset-second" checked={cfg.second_approver === true} onChange={(e) => setC({ second_approver: e.target.checked })} />{t('aiwrite.set_second')}</label>
      <label className="flex items-center gap-2"><input type="checkbox" data-testid="aiwset-qc" checked={cfg.qc?.enabled === true} onChange={(e) => setC({ qc: { ...cfg.qc, enabled: e.target.checked } })} />{t('aiwrite.set_qc')}</label>
      <label className="flex items-center gap-2"><input type="checkbox" data-testid="aiwset-ops" checked={cfg.ops?.enabled === true} onChange={(e) => setC({ ops: { ...cfg.ops, enabled: e.target.checked, mode: 'simulate_only' } })} />{t('aiwrite.set_ops')}</label>
      <label className="flex items-center gap-2"><input type="checkbox" data-testid="aiwset-plc-external" checked={cfg.plc_external?.enabled === true} onChange={(e) => setC({ plc_external: { ...cfg.plc_external, enabled: e.target.checked, connectors: cfg.plc_external?.connectors ?? [] } })} />{t('aiwrite.set_plc_external')}</label>
      <label className="flex items-center gap-2"><input type="checkbox" data-testid="aiwset-plc-external-kill" checked={cfg.plc_external?.kill_switches?.global === true} onChange={(e) => setC({ plc_external: { enabled: cfg.plc_external?.enabled === true, ...cfg.plc_external, kill_switches: { ...cfg.plc_external?.kill_switches, global: e.target.checked } } })} />{t('aiwrite.set_plc_external_kill')}</label>
      {(cfg.plc_external?.connectors ?? []).length === 0
        ? <p className="text-sm text-mute" data-testid="aiwset-plc-external-none">{t('aiwrite.plc_external_none')}</p>
        : <ul className="space-y-1 text-sm" data-testid="aiwset-plc-external-connectors">{(cfg.plc_external?.connectors ?? []).map((x) => <li key={x.key}>{x.key} — {x.name} ({x.owner}, {x.environment}) {x.enabled ? '●' : '○'} {Object.keys(x.sources).join(', ')}</li>)}</ul>}
      <label className="flex items-center gap-2"><input type="checkbox" data-testid="aiwset-emergency" checked={cfg.emergency_stop === true} onChange={(e) => setC({ emergency_stop: e.target.checked })} />{t('aiwrite.set_emergency')}</label>
      <label className="flex items-center gap-2"><input type="checkbox" data-testid="aiwset-require-reason" checked={cfg.require_reason === true} onChange={(e) => setC({ require_reason: e.target.checked })} />{t('aiwrite.set_require_reason')}</label>
      <label>{t('aiwrite.set_proposal_ttl')} <input className="input w-24" type="number" min={1} max={168} data-testid="aiwset-proposal-ttl" value={cfg.proposal_ttl_hours ?? 24} onChange={(e) => setC({ proposal_ttl_hours: Number(e.target.value) })} /></label>
      <div className="flex flex-wrap gap-3">
        <span>{t('aiwrite.set_maker_checker')}</span>
        {WRITE_SCOPES.map((s) => (
          <label key={s} className="flex items-center gap-1"><input type="checkbox" data-testid={`aiwset-maker-${s}`} checked={(cfg.maker_checker_scopes ?? ['status_moves', 'documents']).includes(s)} onChange={(e) => setC({ maker_checker_scopes: e.target.checked ? [...(cfg.maker_checker_scopes ?? ['status_moves', 'documents']), s] : (cfg.maker_checker_scopes ?? ['status_moves', 'documents']).filter((x) => x !== s) })} />{t(`aiwrite.scope_${s}`)}</label>
        ))}
      </div>
      <p className="text-sm text-mute">{t('aiwrite.set_second_note')}</p>
      <div className="flex flex-wrap gap-4">
        <label>{t('aiwrite.set_user_cap')} <input className="input w-24" type="number" min={1} max={500} data-testid="aiwset-user-cap" value={cfg.per_user_daily_writes} onChange={(e) => setC({ per_user_daily_writes: Number(e.target.value) })} /></label>
        <label>{t('aiwrite.set_global_cap')} <input className="input w-28" type="number" min={1} max={50000} data-testid="aiwset-global-cap" value={cfg.global_daily_writes} onChange={(e) => setC({ global_daily_writes: Number(e.target.value) })} /></label>
      </div>
      {cfg.anomaly && <p className="text-sm text-mute" data-testid="aiwset-anomaly">{t('aiwrite.set_anomaly', { n: cfg.anomaly.refusals_per_hour })}</p>}
      <button type="button" className="btn" data-testid="aiwset-confirm" onClick={() => setConfirmOpen(true)}>{t('aiwrite.set_confirm')}</button>
      <FormDialog open={confirmOpen} onClose={() => setConfirmOpen(false)} title={t('aiwrite.set_confirm')} testid="aiwset-confirm-dialog" busy={confirm.isPending} error={confirm.isError ? errText(confirm.error, t) : null} submitLabel={t('aiwrite.set_confirm')}
        onSubmit={(reason) => confirm.mutate({ version: cur.version ?? 0, reason }, { onSuccess: () => { toast(t('settings.audited')); setConfirmOpen(false); } })} />
      <OpsPlanSection />
      <PlcExternalSection />
      <p><Link className="underline" to="/ai/plc-external" data-testid="aiwset-plc-external-surface">{t('aiwrite.plc_external_title')}</Link></p>
      <button type="button" className="btn btn-primary" data-testid="aiwset-save" disabled={!dirty || !ok} onClick={() => setSaveOpen(true)}>{t('aiwrite.set_save')}</button>
      <FormDialog open={saveOpen} onClose={() => setSaveOpen(false)} title={t('aiwrite.set_title')} testid="aiwset-dialog" busy={set.isPending} error={set.isError ? errText(set.error, t) : null} submitLabel={t('aiwrite.set_save')}
        onSubmit={(reason) => set.mutate({ version: cur.version ?? 0, config: cfg, reason }, { onSuccess: () => { toast(t('settings.audited')); setSaveOpen(false); setDraft(null); } })} />
      <FormDialog open={keyScope !== null} onClose={() => { setKeyScope(null); setKeyText(''); }} title={t('aiwrite.set_key')} testid="aiwset-key-dialog" busy={setKey.isPending} error={setKey.isError ? errText(setKey.error, t) : null} submitLabel={t('aiwrite.set_key')}
        onSubmit={(reason) => keyScope && setKey.mutate({ scope: keyScope, key, reason }, { onSuccess: () => { toast(t('settings.audited')); setKeyScope(null); setKeyText(''); } })}>
        <p className="text-sm font-medium">{keyScope ? t(`aiwrite.scope_${keyScope}`) : ''}</p>
        <input className="input" dir="ltr" type="password" autoComplete="off" maxLength={500} aria-label={t('aiwrite.set_key')} data-testid="aiwset-key-input" value={key} onChange={(e) => setKeyText(e.target.value)} />
        <p className="text-sm text-mute">{t('aiwrite.set_key_note')}</p>
      </FormDialog>
    </div>
  );
}
function OpsPlanSection() {
  const { t } = useTranslation();
  const toast = useToast();
  const ops = useAiOpsPlan();
  const review = useAiGovernanceReview();
  const [instruction, setInstruction] = useState('');
  const [plan, setPlan] = useState<AiOpsPlan | null>(null);
  const [findings, setFindings] = useState('');
  return (
    <div className="space-y-2 rounded border border-line p-3" data-testid="aiwset-ops">
      <h4 className="font-medium">{t('aiwrite.ops_title')}</h4>
      <p className="text-sm text-mute">{t('aiwrite.ops_note')}</p>
      <div className="flex flex-wrap items-center gap-2">
        <input className="input min-w-64 flex-1" data-testid="aiwset-ops-input" maxLength={2000} placeholder={t('aiwrite.ops_placeholder')} value={instruction} onChange={(e) => setInstruction(e.target.value)} />
        <button type="button" className="btn" data-testid="aiwset-ops-run" disabled={instruction.trim().length < 3 || ops.isPending}
          onClick={() => ops.mutate({ instruction: instruction.trim() }, { onSuccess: (r) => setPlan(r) })}>{t('aiwrite.ops_run')}</button>
      </div>
      {ops.isError && <p role="alert" className="text-sm text-lateInk">{errText(ops.error, t)}</p>}
      {plan && (
        <div className="space-y-1 text-sm" data-testid="aiwset-ops-plan">
          <p>{t('aiwrite.ops_status', { status: plan.status, n: plan.simulation.records_affected, risk: plan.impact.risk })}</p>
          <ol className="list-decimal ps-5">{plan.steps.map((s) => <li key={s.step}>{s.kind}: {s.detail}</li>)}</ol>
          {plan.loops.length > 0 && <p className="text-lateInk">{plan.loops.join(' ')}</p>}
          <p className="text-mute">{plan.simulation.note} {plan.activation}</p>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <input className="input min-w-64 flex-1" data-testid="aiwset-review-input" maxLength={1000} placeholder={t('aiwrite.review_placeholder')} value={findings} onChange={(e) => setFindings(e.target.value)} />
        <button type="button" className="btn" data-testid="aiwset-review-run" disabled={findings.trim().length < 3 || review.isPending}
          onClick={() => review.mutate({ checked: ['write_governance'], findings: findings.trim(), reason: findings.trim() }, { onSuccess: () => { toast(t('settings.audited')); setFindings(''); } })}>{t('aiwrite.review_run')}</button>
      </div>
    </div>
  );
}

function PlcExternalSection() {
  const { t } = useTranslation();
  const assess = useAiPlcExternalAssess();
  const [connector, setConnector] = useState('');
  const [source, setSource] = useState('');
  const [destination, setDestination] = useState('');
  const [result, setResult] = useState<AiPlcExternalAssess | null>(null);
  return (
    <div className="space-y-2 rounded border border-line p-3" data-testid="aiwset-plc-external-assess">
      <h4 className="font-medium">{t('aiwrite.plc_external_title')}</h4>
      <p className="text-sm text-mute">{t('aiwrite.plc_external_note')}</p>
      <div className="flex flex-wrap items-center gap-2">
        <input className="input w-40" data-testid="aiwset-plc-connector" maxLength={80} placeholder={t('aiwrite.plc_external_connector')} value={connector} onChange={(e) => setConnector(e.target.value)} />
        <input className="input w-40" data-testid="aiwset-plc-source" maxLength={80} placeholder={t('aiwrite.plc_external_source')} value={source} onChange={(e) => setSource(e.target.value)} />
        <input className="input w-56" data-testid="aiwset-plc-destination" maxLength={253} placeholder={t('aiwrite.plc_external_destination')} value={destination} onChange={(e) => setDestination(e.target.value)} />
        <button type="button" className="btn" data-testid="aiwset-plc-run" disabled={!connector.trim() || !source.trim() || !destination.trim() || assess.isPending}
          onClick={() => assess.mutate({ connector_key: connector.trim(), source: source.trim(), destination: destination.trim(), fields: [], facts: [] }, { onSuccess: (r) => setResult(r) })}>{t('aiwrite.plc_external_run')}</button>
      </div>
      {assess.isError && <p role="alert" className="text-sm text-lateInk">{errText(assess.error, t)}</p>}
      {result && <p className="text-sm" data-testid="aiwset-plc-result">{t('aiwrite.plc_external_result', { ok: String(result.ok), state: result.facts.state })}</p>}
    </div>
  );
}
