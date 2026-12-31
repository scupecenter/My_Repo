import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  useDecideStageGate, useStageGateDecisionRights, useStageGateDecisions, useStageGateState,
  type StageGateDecision,
} from '@/api/stageGates';
import { errText } from '@/components/FormDialog';
import { PmoGovernancePanel } from '@/components/PmoGovernancePanel';
import { GateVoteCard } from '@/components/GateVoteCard';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { fmtDateTime } from '@/lib/time';
import { Select } from '@/components/ui/Select';
import { PmoPicker } from '@/components/PmoPicker';
import { usePmoCoreAction, usePmoCoreList } from '@/api/pmoCore';

const DECISIONS = ['go', 'hold', 'recycle', 'kill'] as const;

/** Decision log order: oldest first, so the operator reads the gate history as it happened. */
export function sortDecisionLog(decisions: StageGateDecision[]): StageGateDecision[] {
  return [...decisions].sort((a, b) => a.decided_at.localeCompare(b.decided_at));
}

/**
 * PMO operator gates page (/pmo/gates): the working screen over the existing stage-gate API
 * (migration 9795) — gate state for one project or site, a Go/Hold/Recycle/Kill decision with
 * evidence and a reason, who may decide under the live PMO type, and the append-only decision
 * log oldest first. No new endpoint and no new store: every read and write is the carrier's
 * existing /pmo/stage-gates door, so decision rights, quorum and audit stay server-side.
 */
export function PmoGates() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const ar = i18n.language.startsWith('ar');
  const [params] = useSearchParams();
  const deepKind = params.get('kind') === 'site' ? 'site' : 'project';
  const deepId = params.get('id') ?? '';
  const [kind, setKind] = useState<'project' | 'site'>(deepKind);
  const [subjectId, setSubjectId] = useState(deepId);
  const [applied, setApplied] = useState<{ kind: 'project' | 'site'; id: string } | null>(
    deepId ? { kind: deepKind, id: deepId } : null);
  const coreAct = usePmoCoreAction();
  const pendingExec = usePmoCoreList('/pmo/gate-executions?state=pending_manual');
  const [evidenceDocs, setEvidenceDocs] = useState<Record<string, string>>({});
  const [execReason, setExecReason] = useState('');
  const [deliveries, setDeliveries] = useState<Record<string, Record<string, unknown>[]>>({});
  const [gateKey, setGateKey] = useState('');
  const [decision, setDecision] = useState<(typeof DECISIONS)[number]>('go');
  const [note, setNote] = useState('');
  const [evidence, setEvidence] = useState<Record<string, boolean>>({});
  const [amount, setAmount] = useState('');
  const [currency, setCurrency] = useState('LYD');
  const amountNum = amount.trim() === '' ? undefined : Number(amount);

  const state = useStageGateState(applied?.kind ?? 'project', applied?.id ?? '', !!applied);
  const log = useStageGateDecisions(applied?.kind ?? 'project', applied?.id ?? '', !!applied);
  const gates = state.data?.gates ?? [];
  const selectedGate = gates.find((g) => g.gate_key === gateKey)
    ?? gates.find((g) => g.gate_key === state.data?.current_gate_key) ?? gates[0];
  const rights = useStageGateDecisionRights(
    selectedGate?.gate_key ?? '', applied?.kind ?? 'project', applied?.id ?? '', undefined,
    !!applied && !!selectedGate,
    amountNum !== undefined && Number.isFinite(amountNum) && amountNum >= 0 ? amountNum : undefined,
    currency);
  const decide = useDecideStageGate();
  const decisions = useMemo(() => sortDecisionLog(log.data ?? state.data?.decisions ?? []),
    [log.data, state.data]);
  const evidenceItems = selectedGate
    ? [...selectedGate.entry_evidence, ...selectedGate.exit_evidence] : [];
  const canSubmit = !!applied && !!selectedGate && note.trim().length >= 3 && !decide.isPending
    && rights.data?.can_decide !== false;

  const submit = () => {
    if (!applied || !selectedGate) return;
    decide.mutate({
      gate_key: selectedGate.gate_key, subject_kind: applied.kind, subject_id: applied.id,
      decision, note: note.trim(),
      amount: amountNum !== undefined && Number.isFinite(amountNum) && amountNum >= 0 ? amountNum : null,
      currency: amountNum !== undefined ? currency : null,
      evidence: Object.fromEntries(Object.entries(evidence).filter(([, v]) => v)),
    }, {
      onSuccess: () => { toast(t('stageGates.decision_saved')); setNote(''); setEvidence({}); },
    });
  };

  return (
    <section className="card space-y-4 p-4" data-testid="pmo-gates-page">
      <div>
        <h1 className="font-bold">{t('stageGates.operator_title')}</h1>
        <p className="text-sm text-mute">{t('stageGates.operator_note')}</p>
      </div>

      <div className="flex flex-wrap items-end gap-2">
        <label className="block text-sm">
          {t('stageGates.subject_kind')}
          <Select className="input mt-1 block" data-testid="pmo-gates-kind" value={kind}
            onChange={(e) => setKind(e.target.value as 'project' | 'site')}>
            <option value="project">{t('stageGates.subject_project')}</option>
            <option value="site">{t('stageGates.subject_site')}</option>
          </Select>
        </label>
        <label className="block grow text-sm">
          {t('stageGates.subject_id')}
          <PmoPicker kind={kind === 'project' ? 'projects' : 'sites'} testId="pmo-gates-subject"
            value={subjectId} onChange={setSubjectId} />
        </label>
        <button type="button" className="btn btn-accent" data-testid="pmo-gates-load"
          disabled={!subjectId}
          onClick={() => { setApplied({ kind, id: subjectId }); setGateKey(''); }}>
          {t('stageGates.load')}
        </button>
      </div>
      {!applied && <p className="text-sm text-mute" data-testid="pmo-gates-pick">{t('stageGates.pick_subject')}</p>}
      {applied && !state.data && <QueryFallback queries={[state]} testid="pmo-gates-loading" />}

      {applied && state.data && (
        <>
          <p className="text-sm" data-testid="pmo-gates-state">
            <span className="font-semibold">{t('stageGates.state')} </span>
            {t(`stageGates.status_${state.data.status}`)}
            {state.data.current_gate_key && <> · {t('stageGates.current_gate')} {state.data.current_gate_key}</>}
            {' · '}{t('stageGates.type')} {t(`stageGates.type_${state.data.type}`)}
          </p>

          <ul className="space-y-2">
            {gates.map((g) => (
              <li key={g.gate_key} className="border-t border-line pt-2 text-sm"
                data-testid={`pmo-gates-gate-${g.gate_key}`}>
                <span className="font-semibold">{g.sequence}. {(ar && g.name_ar) || g.name_en}</span>
                <span className="block text-mute">
                  {t('stageGates.evidence', { entry: g.entry_evidence.length, exit: g.exit_evidence.length })}
                  {' · '}{g.latest_decision
                    ? t('stageGates.latest', { decision: t(`stageGates.decision_${g.latest_decision.decision}`) })
                    : t('stageGates.no_decision')}
                </span>
              </li>
            ))}
          </ul>

          <div className="space-y-2 border-t border-line pt-3">
            <h2 className="text-sm font-semibold">{t('stageGates.decide')}</h2>
            {rights.data && (
              <p className="text-sm text-mute" data-testid="pmo-gates-rights">
                {(ar && rights.data.rule_ar) || rights.data.rule_en}
                {!rights.data.can_decide && <> · {t('stageGates.cannot_decide')}</>}
                {rights.data.can_approve && (
                  <span className="block" data-testid="pmo-gates-can-approve">
                    {t('stageGates.can_approve', {
                      state: rights.data.can_approve.can_approve === null
                        ? t('stageGates.can_approve_unavailable')
                        : rights.data.can_approve.can_approve
                          ? t('stageGates.can_approve_yes') : t('stageGates.can_approve_no'),
                      role: rights.data.can_approve.required_role ?? '—',
                      reason: rights.data.can_approve.reason_code ?? '—',
                    })}
                  </span>
                )}
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              <label className="block text-sm">
                {t('stageGates.gate')}
                <Select className="input mt-1 block" data-testid="pmo-gates-gate-select"
                  value={selectedGate?.gate_key ?? ''} onChange={(e) => { setGateKey(e.target.value); setEvidence({}); }}>
                  {gates.map((g) => (
                    <option key={g.gate_key} value={g.gate_key}>{(ar && g.name_ar) || g.name_en}</option>
                  ))}
                </Select>
              </label>
              <label className="block text-sm">
                {t('stageGates.decision')}
                <Select className="input mt-1 block" data-testid="pmo-gates-decision" value={decision}
                  onChange={(e) => setDecision(e.target.value as (typeof DECISIONS)[number])}>
                  {DECISIONS.map((d) => (
                    <option key={d} value={d}>{t(`stageGates.decision_${d}`)}</option>
                  ))}
                </Select>
              </label>
            </div>
            {evidenceItems.length > 0 && (
              <fieldset className="space-y-1">
                <legend className="text-sm font-semibold">{t('stageGates.evidence_items')}</legend>
                {evidenceItems.map((item) => (
                  <label key={item.key} className="flex items-center gap-2 text-sm">
                    <input type="checkbox" data-testid={`pmo-gates-evidence-${item.key}`}
                      checked={!!evidence[item.key]}
                      onChange={(e) => setEvidence({ ...evidence, [item.key]: e.target.checked })} />
                    {(ar && item.label_ar) || item.label_en}
                    <PmoPicker kind="documents" className="input ms-2"
                      testId={`pmo-gates-evidence-doc-${item.key}`}
                      value={evidenceDocs[item.key] ?? ''}
                      onChange={(v) => setEvidenceDocs({ ...evidenceDocs, [item.key]: v })} />
                    <button type="button" className="btn ms-1" disabled={!evidenceDocs[item.key] || !applied || !selectedGate}
                      onClick={() => coreAct.mutate({ path: '/pmo-features/gate-evidence', body: {
                        reason: note.trim() || 'Gate evidence', gate_code: selectedGate!.gate_key,
                        document_file_id: evidenceDocs[item.key], kind: 'evidence',
                        ...(applied!.kind === 'project' ? { project_id: applied!.id } : { site_id: applied!.id }),
                      } }, { onSuccess: () => { setEvidence({ ...evidence, [item.key]: true }); toast(t('pmoCore.saved')); } })}>
                      {t('pmoCore.attach_document')}</button>
                  </label>
                ))}
              </fieldset>
            )}
            <div className="flex flex-wrap gap-2">
              <label className="block text-sm">
                {t('stageGates.amount')}
                <input type="number" min={0} className="input mt-1 block" data-testid="pmo-gates-amount"
                  value={amount} onChange={(e) => setAmount(e.target.value)} />
              </label>
              <label className="block text-sm">
                {t('stageGates.currency')}
                <input className="input mt-1 block" data-testid="pmo-gates-currency" maxLength={3}
                  value={currency} onChange={(e) => setCurrency(e.target.value.toUpperCase())} />
              </label>
            </div>
            <label className="block text-sm">
              {t('stageGates.reason')}
              <textarea className="input mt-1 w-full" data-testid="pmo-gates-note" value={note}
                onChange={(e) => setNote(e.target.value)} />
            </label>
            {decide.isError && (
              <p role="alert" className="text-sm text-lateInk" data-testid="pmo-gates-error">
                {errText(decide.error, t)}
              </p>
            )}
            {rights.data?.quorum_policy_id && rights.data?.quorum_subject_id && (
              <GateVoteCard area="pmo_stage_gate" subjectType="pmo_stage_gate"
                subjectId={rights.data.quorum_subject_id} policyId={rights.data.quorum_policy_id}
                round={selectedGate?.next_round ?? 1} />
            )}
            <button type="button" className="btn btn-accent" data-testid="pmo-gates-submit"
              disabled={!canSubmit} onClick={submit}>
              {t('stageGates.record_decision')}
            </button>
          </div>

          <div className="border-t border-line pt-3">
            <h2 className="mb-2 text-sm font-semibold">{t('stageGates.decision_log')}</h2>
            {decisions.length === 0
              ? <p className="text-sm text-mute" data-testid="pmo-gates-log-empty">{t('stageGates.log_empty')}</p>
              : (
                <ol className="space-y-2">
                  {decisions.map((d) => (
                    <li key={d.id} className="text-sm" data-testid={`pmo-gates-log-${d.id}`}>
                      <span className="font-semibold">
                        {`${d.gate_key} · ${t(`stageGates.decision_${d.decision}`)}`}
                      </span>
                      <span className="block text-mute">
                        {d.decided_by_name ?? '—'} · {fmtDateTime(d.decided_at, ar ? 'ar' : 'en')} · {d.note}
                        {d.evidence && Object.keys(d.evidence as object).length > 0 && (
                          <a className="ms-2 text-accent hover:underline" href="/pmo/control/evidence">
                            {t('pmoCore.evidence_documents')}</a>)}
                      </span>
                    </li>
                  ))}
                </ol>
              )}
          </div>
        </>
      )}
      <section className="border-t border-line pt-3" data-testid="pmo-gates-pending-executions">
        <h2 className="mb-2 text-sm font-semibold">{t('pmoCore.pending_executions')}</h2>
        <label className="block text-sm">{t('pmoCore.reason')}
          <input className="input mt-1 block w-full" value={execReason}
            onChange={(e) => setExecReason(e.target.value)} /></label>
        {(pendingExec.data ?? []).length === 0
          ? <p className="text-sm text-mute">{t('pmoCore.empty')}</p>
          : <ul className="space-y-2">{(pendingExec.data ?? []).map((r) => (
            <li key={String(r.decision_id ?? r.id)} className="text-sm" data-testid="pmo-gates-pending-row">
              <span className="font-semibold">{String(r.gate_key ?? '')} · {String(r.requested_action ?? r.decision ?? '')}</span>
              <span className="ms-2" data-testid="pmo-gates-pending-subject">
                {String(r.subject_code ?? '')} {String((ar && r.subject_name_ar) || r.subject_name_en || r.subject_id || '')}
              </span>
              <span className="chip ms-2">{String(r.state ?? 'pending_manual')}</span>
              <span className="ms-2 inline-flex gap-1">
                <button type="button" className="btn" disabled={execReason.trim().length < 3}
                  onClick={() => {
                    if (!window.confirm(t('pmoCore.execute_confirm'))) return;
                    coreAct.mutate({ path: `/pmo/gate-decisions/${r.decision_id}/execution-complete`,
                      body: { reason: execReason.trim() } },
                      { onSuccess: () => toast(t('pmoCore.saved')) });
                  }}>{t('pmoCore.execute_kill_hold')}</button>
                <button type="button" className="btn"
                  onClick={() => coreAct.mutate({ path: `/pmo/gate-decisions/${r.decision_id}/notify`, body: {} },
                    { onSuccess: () => toast(t('pmoCore.saved')) })}>{t('pmoCore.resend_notice')}</button>
                <button type="button" className="btn"
                  onClick={async () => {
                    const { api } = await import('@/api/client');
                    const d = await api.get<{ items?: Record<string, unknown>[] }>(`/pmo/gate-decisions/${r.decision_id}/deliveries`);
                    setDeliveries({ ...deliveries, [String(r.decision_id)]: d.items ?? [] });
                  }}>{t('pmoCore.deliveries')}</button>
              </span>
              {deliveries[String(r.decision_id)] && (
                <table className="mt-1 w-full text-start" data-testid="pmo-gates-deliveries-table">
                  <thead><tr>
                    <th className="text-start">{t('pmoCore.kind')}</th>
                    <th className="text-start">{t('pmoCore.state')}</th>
                    <th className="text-start">{t('pmoCore.note')}</th>
                  </tr></thead>
                  <tbody>{deliveries[String(r.decision_id)].map((d, i) => (
                    <tr key={i}>
                      <td>{String(d.kind ?? '')}</td>
                      <td>{String(d.execution_state ?? d.state ?? '')}</td>
                      <td>{String(d.note ?? '')}</td>
                    </tr>))}</tbody>
                </table>)}
            </li>))}</ul>}
        {coreAct.isError && <p role="alert" className="text-sm text-lateInk">{errText(coreAct.error, t)}</p>}
      </section>
      <PmoGovernancePanel />
    </section>
  );
}
