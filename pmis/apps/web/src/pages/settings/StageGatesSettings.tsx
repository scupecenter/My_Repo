import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSetStageGateMaturity, useStageGateSettings } from '@/api/stageGates';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { fmtDateTime } from '@/lib/time';
import { UnsavedGuard } from '@/lib/unsavedGuard';
import { GatePresetsPanel, QuorumVotePanel, VendorSlaPanel } from '@/pages/PmoTailPages';
import { useSaveGateDefinition } from '@/api/pmoTail';
import { useEngineSetting, useSaveEngineSetting } from '@/api/pmoCore';

/**
 * PMO-03 (migration 9795): stage gates with Go/Kill/Hold/Recycle decisions, decision rights that
 * read the live PMO type setting, and the maturity ladder. The PMO type is shown read-only here;
 * its editor is PMO-13. The maturity target is editable by a settings admin with a reason and a
 * step-up (audited). Mounted in Settings > Workflow > Advanced operations, next to the quorum
 * policies the gates build on.
 */
export function StageGatesSettings() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const q = useStageGateSettings();
  const set = useSetStageGateMaturity();
  const [target, setTarget] = useState<number | null>(null);
  const [open, setOpen] = useState(false);
  const saveGate = useSaveGateDefinition();
  const [gateKey, setGateKey] = useState(''); const [gateName, setGateName] = useState('');
  if (!q.data) return <QueryFallback queries={[q]} testid="stage-gates-loading" />;
  const cur = q.data;
  const v = target ?? cur.maturity_target_level;
  const dirty = target !== null && target !== cur.maturity_target_level;
  const ro = !cur.can_edit;
  const ar = i18n.language.startsWith('ar');
  const ok = v >= 1 && v <= 5;
  const save = (reason: string) => set.mutate(
    { target_level: v, reason, version: cur.version },
    { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setTarget(null); } });
  return (
    <section className="card space-y-4 p-4" data-testid="stage-gates-settings">
      <div>
        <h2 className="font-bold">{t('stageGates.title')}</h2>
        <p className="text-sm text-mute">{t('stageGates.note')}</p>
      </div>
      <p className="text-sm" data-testid="stage-gates-type">
        <span className="font-semibold">{t('stageGates.type')} </span>
        {cur.type ? t(`stageGates.type_${cur.type}`) : '—'}
      </p>
      <label className="block text-sm">
        {t('stageGates.maturity_target')}
        <input type="number" min={1} max={5} className="mt-1 w-full rounded border border-line bg-card2 p-2"
          data-testid="stage-gates-target" value={v} disabled={ro}
          onChange={(e) => setTarget(e.target.value === '' ? 0 : Number(e.target.value))} />
        <span className="block text-xs text-mute">{t('stageGates.maturity_target_hint')}</span>
      </label>

      <div>
        <h3 className="mb-2 text-sm font-semibold">{t('stageGates.gates')}</h3>
        <ul className="space-y-2">
          {cur.definitions.map((d) => (
            <li key={d.gate_key} className="flex items-center justify-between gap-3 border-t border-line pt-2"
              data-testid={`stage-gates-gate-${d.gate_key}`}>
              <span>
                <span className="font-semibold">{(ar && d.name_ar) || d.name_en}</span>
                <span className="block text-sm text-mute">
                  {t('stageGates.evidence', { entry: d.entry_evidence.length, exit: d.exit_evidence.length })}
                </span>
              </span>
              <span className="text-sm text-mute">
                {d.quorum_policy_id ? t('stageGates.quorum') : t('stageGates.no_quorum')}
                {!d.is_active && ` · ${t('stageGates.inactive')}`}
              </span>
            </li>
          ))}
        </ul>
      </div>

      <div>
        <h3 className="mb-2 text-sm font-semibold">{t('stageGates.ladder')}</h3>
        <ul className="space-y-1">
          {cur.levels.map((l) => (
            <li key={l.level} className="flex items-center justify-between gap-3 border-t border-line pt-1 text-sm"
              data-testid={`stage-gates-level-${l.level}`}>
              <span>{l.level}. {(ar && l.name_ar) || l.name_en}</span>
              {l.level === v && <span className="font-semibold">{t('stageGates.target_level')}</span>}
            </li>
          ))}
        </ul>
      </div>

      <p className="text-xs text-mute" data-testid="stage-gates-updated">
        {cur.updated_at ? t('stageGates.updated', { when: fmtDateTime(cur.updated_at, ar ? 'ar' : 'en') }) : t('stageGates.never')}
      </p>
      {ro
        ? <p className="text-sm text-mute" data-testid="stage-gates-readonly">{t('stageGates.readonly')}</p>
        : <button type="button" className="btn btn-accent" data-testid="stage-gates-save" disabled={!dirty || !ok} onClick={() => setOpen(true)}>{t('common.save')}</button>}
      <UnsavedGuard scope="settings" dirty={dirty} needsReason label={t('ui.guard_settings')}
        onSave={(reason) => new Promise<boolean>((res) => set.mutate(
          { target_level: v, reason, version: cur.version },
          { onSuccess: () => res(true), onError: () => res(false) }))} />
      {/* PMO-17: gate editor, presets, vendor SLA. */}
      <GatePresetsPanel onLoad={(gates) => gates.forEach((g, i) => saveGate.mutate({
        gate_key: String(g.gate_key), sequence: i + 1, name_en: String(g.name_en), name_ar: String(g.name_ar),
        entry_evidence: [], exit_evidence: [], quorum_policy_id: null, is_active: true, reason: 'Load gate preset' }))} />
      <div className="flex flex-wrap gap-2" data-testid="gate-editor">
        <input className="input" data-testid="gate-key" value={gateKey} onChange={(e) => setGateKey(e.target.value)} placeholder="gate_key" />
        <input className="input" data-testid="gate-name" value={gateName} onChange={(e) => setGateName(e.target.value)} placeholder={t('stageGates.gates')} />
        <button type="button" className="btn" data-testid="gate-save" disabled={!gateKey.trim() || !gateName.trim()}
          onClick={() => saveGate.mutate({ gate_key: gateKey, sequence: cur.definitions.length + 1, name_en: gateName, name_ar: gateName,
            entry_evidence: [], exit_evidence: [], quorum_policy_id: null, is_active: true, reason: 'Gate editor' },
            { onSuccess: () => toast(t('pmoTail.save')) })}>{t('pmoTail.save')}</button>
      </div>
      <VendorSlaPanel />
      <QuorumVotePanel />
      <GateAssuranceCard />
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="stage-gates-dialog" title={t('stageGates.title')}
          busy={set.isPending} error={set.isError ? errText(set.error, t) : null} onSubmit={save}>
          <p className="text-sm text-mute" data-testid="stage-gates-confirm">{t('stageGates.confirm')}</p>
        </FormDialog>
      )}
    </section>
  );
}

/** PMO-05/04: gate assurance card — stored pmo.gate_assurance via the
 * settings-engine door; evidence_requires_document is the PMO-04 switch. */
function GateAssuranceCard() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useEngineSetting('pmo.gate_assurance');
  const save = useSaveEngineSetting();
  const [draft, setDraft] = useState<Record<string, unknown>>({});
  const [reason, setReason] = useState('');
  const v = { enabled: false, require_independent_assurer: true, assurance_expiry_days: 90,
    evidence_require_hash: true, evidence_requires_document: false, ...(q.data?.value ?? {}), ...draft };
  const check = (key: 'enabled' | 'require_independent_assurer' | 'evidence_require_hash' | 'evidence_requires_document') => (
    <label className="flex items-center gap-2 text-sm">
      <input type="checkbox" checked={v[key] === true}
        onChange={(e) => setDraft({ ...draft, [key]: e.target.checked })} />
      {t(`pmoCore.assurance_${key}`)}</label>);
  return (
    <div className="space-y-2 border-t border-line pt-3" data-testid="gate-assurance-card">
      <h3 className="font-semibold">{t('pmoCore.gate_assurance')}</h3>
      {check('enabled')}{check('require_independent_assurer')}
      {check('evidence_require_hash')}{check('evidence_requires_document')}
      <label className="block text-sm">{t('pmoCore.assurance_expiry_days')}
        <input type="number" min={1} className="input mt-1 block" value={Number(v.assurance_expiry_days ?? 90)}
          onChange={(e) => setDraft({ ...draft, assurance_expiry_days: Number(e.target.value) })} /></label>
      <label className="block text-sm">{t('pmoCore.reason')}
        <input className="input mt-1 block w-full" value={reason} onChange={(e) => setReason(e.target.value)} /></label>
      <button type="button" className="btn btn-accent" disabled={reason.trim().length < 3 || save.isPending}
        onClick={() => save.mutate({ key: 'pmo.gate_assurance', value: v, reason: reason.trim(),
          version: q.data?.version }, { onSuccess: () => toast(t('pmoCore.saved')) })}>
        {t('pmoCore.save')}</button>
      {save.isError && <p role="alert" className="text-sm text-lateInk">{errText(save.error, t)}</p>}
    </div>
  );
}
