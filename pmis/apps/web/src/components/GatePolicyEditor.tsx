import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  useGatePresets, useQuorumPolicies, useSaveGateDefinition, useSaveQuorumPolicy, type Row,
} from '@/api/pmoTail';
import { errText } from '@/components/FormDialog';
import { PmoMultiPicker } from '@/components/PmoPicker';
import { useToast } from '@/components/Toast';

export interface GateDefinitionRow {
  gate_key: string; sequence: number; name_en: string; name_ar: string;
  portfolio_gate: boolean;
  entry_evidence: { key: string; label_en: string; label_ar?: string | null }[];
  exit_evidence: { key: string; label_en: string; label_ar?: string | null }[];
  quorum_policy_id?: string | null; is_active: boolean;
}
type Evidence = { key: string; label_en: string; label_ar: string };
const AREAS = ['pmo_stage_gate', 'workflow_task'] as const;
const s = (v: unknown) => (v == null ? '' : String(v));
const evList = (v: unknown): Evidence[] => (Array.isArray(v) ? v.map((e) => {
  const r = e as Row;
  return { key: s(r.key), label_en: s(r.label_en), label_ar: s(r.label_ar) };
}) : []);

/** Pure preset preview (DOM-17): which gates are created/updated and which
 * active gates the preset deactivates. Exported for the targeted test. */
export function presetPreview(presetGates: Row[], current: GateDefinitionRow[]) {
  const keys = presetGates.map((g) => s(g.gate_key));
  return {
    create: keys.filter((k) => !current.some((d) => d.gate_key === k)),
    update: keys.filter((k) => current.some((d) => d.gate_key === k)),
    deactivate: current.filter((d) => d.is_active && !keys.includes(d.gate_key)).map((d) => d.gate_key),
    evidenceRows: presetGates.reduce((n, g) => n + evList(g.entry_evidence).length + evList(g.exit_evidence).length, 0),
  };
}

/**
 * DOM-17: real quorum policy form (area, AR/EN names, people picker,
 * n of m, reject count, value range) and a full gate editor (AR/EN
 * names, order, active, evidence rows, policy select, edit of existing
 * gates), plus preset preview/apply that keeps evidence rows and
 * deactivates gates outside the preset. Settings > Workflow > Stage gates.
 */
export function GatePolicyEditor({ definitions, canEdit }: { definitions: GateDefinitionRow[]; canEdit: boolean }) {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const ar = i18n.language.startsWith('ar');
  const policies = useQuorumPolicies();
  const presets = useGatePresets();
  const savePolicy = useSaveQuorumPolicy();
  const saveGate = useSaveGateDefinition();
  const [area, setArea] = useState<string>('pmo_stage_gate');
  const [policyId, setPolicyId] = useState('');
  const [nameEn, setNameEn] = useState(''); const [nameAr, setNameAr] = useState('');
  const [n, setN] = useState(2); const [m, setM] = useState(3); const [rejectN, setRejectN] = useState(1);
  const [valueField, setValueField] = useState(''); const [valueMin, setValueMin] = useState('');
  const [valueMax, setValueMax] = useState(''); const [currency, setCurrency] = useState('');
  const [voters, setVoters] = useState<string[]>([]);
  const [gateKey, setGateKey] = useState(''); const [gateEn, setGateEn] = useState('');
  const [gateAr, setGateAr] = useState(''); const [sequence, setSequence] = useState(1);
  const [active, setActive] = useState(true); const [gatePolicy, setGatePolicy] = useState('');
  const [entry, setEntry] = useState<Evidence[]>([]); const [exit, setExit] = useState<Evidence[]>([]);
  const [previewCode, setPreviewCode] = useState('');
  const [reason, setReason] = useState('');
  const policyItems = policies.data?.items ?? [];
  const gatePolicies = policyItems.filter((p) => s(p.area) === 'pmo_stage_gate');
  const preset = (presets.data?.items ?? []).find((p) => s(p.code) === previewCode);
  const presetGates = preset && Array.isArray(preset.gates) ? (preset.gates as Row[]) : [];
  const preview = preset ? presetPreview(presetGates, definitions) : null;

  const editPolicy = (p: Row) => {
    setPolicyId(s(p.id)); setArea(s(p.area)); setNameEn(s(p.name_en)); setNameAr(s(p.name_ar));
    setN(Number(p.quorum_n ?? 2)); setM(Number(p.quorum_m ?? 3)); setRejectN(Number(p.reject_n ?? 1));
    setValueField(s(p.value_field)); setValueMin(s(p.value_min)); setValueMax(s(p.value_max));
    setCurrency(s(p.currency));
    setVoters(Array.isArray(p.eligible_user_ids) ? p.eligible_user_ids.map(String) : []);
  };
  const editGate = (d: GateDefinitionRow) => {
    setGateKey(d.gate_key); setGateEn(d.name_en); setGateAr(d.name_ar); setSequence(d.sequence);
    setActive(d.is_active); setGatePolicy(d.quorum_policy_id ?? '');
    setEntry(evList(d.entry_evidence)); setExit(evList(d.exit_evidence));
  };
  const evidenceEditor = (label: string, rows: Evidence[], setRows: (r: Evidence[]) => void, testId: string) => (
    <div className="space-y-1" data-testid={testId}>
      <div className="text-sm font-semibold">{label}</div>
      {rows.map((r, i) => (
        <div key={i} className="flex flex-wrap gap-1">
          <input className="input" data-testid={`${testId}-key-${i}`} value={r.key} placeholder="key"
            onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, key: e.target.value } : x)))} />
          <input className="input" data-testid={`${testId}-en-${i}`} value={r.label_en} placeholder="EN"
            onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, label_en: e.target.value } : x)))} />
          <input className="input" data-testid={`${testId}-ar-${i}`} value={r.label_ar} placeholder="AR"
            onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, label_ar: e.target.value } : x)))} />
          <button type="button" className="btn" data-testid={`${testId}-remove-${i}`}
            onClick={() => setRows(rows.filter((_, j) => j !== i))}>{t('stageGates.remove_row')}</button>
        </div>
      ))}
      <button type="button" className="btn" data-testid={`${testId}-add`}
        onClick={() => setRows([...rows, { key: '', label_en: '', label_ar: '' }])}>{t('stageGates.add_evidence')}</button>
    </div>
  );
  const applyPreset = async () => {
    if (!preset) return;
    for (const [i, g] of presetGates.entries()) {
      const existing = definitions.find((d) => d.gate_key === s(g.gate_key));
      await saveGate.mutateAsync({
        gate_key: s(g.gate_key), sequence: i + 1, name_en: s(g.name_en), name_ar: s(g.name_ar),
        entry_evidence: evList(g.entry_evidence), exit_evidence: evList(g.exit_evidence),
        quorum_policy_id: existing?.quorum_policy_id ?? null, is_active: true,
        reason: reason.trim() || `Load gate preset ${previewCode}`,
      });
    }
    for (const key of preview?.deactivate ?? []) {
      const d = definitions.find((x) => x.gate_key === key);
      if (!d) continue;
      await saveGate.mutateAsync({
        gate_key: d.gate_key, sequence: d.sequence, name_en: d.name_en, name_ar: d.name_ar,
        entry_evidence: evList(d.entry_evidence), exit_evidence: evList(d.exit_evidence),
        quorum_policy_id: d.quorum_policy_id ?? null, is_active: false,
        reason: reason.trim() || `Gate preset ${previewCode} deactivation`,
      });
    }
    toast(t('stageGates.preset_applied')); setPreviewCode('');
  };

  return (
    <div className="space-y-4 border-t border-line pt-3" data-testid="gate-policy-editor">
      <div className="space-y-2">
        <h3 className="font-semibold">{t('stageGates.policy_title')}</h3>
        <ul className="space-y-1">
          {policyItems.map((p) => (
            <li key={s(p.id)} className="flex flex-wrap items-center gap-2 text-sm" data-testid={`quorum-policy-row-${s(p.id)}`}>
              <span className="font-semibold">{(ar && s(p.name_ar)) || s(p.name_en)}</span>
              <span className="text-mute">{s(p.area)} · {s(p.quorum_n)}/{s(p.quorum_m)} · {t('stageGates.reject_n')} {s(p.reject_n)}</span>
              {canEdit && <button type="button" className="btn" data-testid={`quorum-policy-edit-${s(p.id)}`}
                onClick={() => editPolicy(p)}>{t('stageGates.edit')}</button>}
            </li>
          ))}
        </ul>
        {canEdit && (
          <div className="grid gap-2 sm:grid-cols-3" data-testid="quorum-policy-form">
            <label className="block text-sm">{t('stageGates.policy_area')}
              <select className="input mt-1 block w-full" data-testid="policy-area" value={area}
                onChange={(e) => setArea(e.target.value)}>
                {AREAS.map((a) => <option key={a} value={a}>{t(`stageGates.area_${a}`)}</option>)}
              </select></label>
            <label className="block text-sm">{t('stageGates.name_en')}
              <input className="input mt-1 block w-full" data-testid="policy-name-en" value={nameEn}
                onChange={(e) => setNameEn(e.target.value)} /></label>
            <label className="block text-sm">{t('stageGates.name_ar')}
              <input className="input mt-1 block w-full" data-testid="policy-name-ar" value={nameAr}
                onChange={(e) => setNameAr(e.target.value)} /></label>
            <label className="block text-sm">{t('stageGates.quorum_n')}
              <input type="number" min={1} className="input mt-1 block w-full" data-testid="policy-n" value={n}
                onChange={(e) => setN(Number(e.target.value))} /></label>
            <label className="block text-sm">{t('stageGates.quorum_m')}
              <input type="number" min={1} className="input mt-1 block w-full" data-testid="policy-m" value={m}
                onChange={(e) => setM(Number(e.target.value))} /></label>
            <label className="block text-sm">{t('stageGates.reject_n')}
              <input type="number" min={1} className="input mt-1 block w-full" data-testid="policy-reject" value={rejectN}
                onChange={(e) => setRejectN(Number(e.target.value))} /></label>
            <label className="block text-sm">{t('stageGates.value_field')}
              <input className="input mt-1 block w-full" data-testid="policy-value-field" value={valueField}
                onChange={(e) => setValueField(e.target.value)} /></label>
            <label className="block text-sm">{t('stageGates.value_min')}
              <input type="number" className="input mt-1 block w-full" data-testid="policy-value-min" value={valueMin}
                onChange={(e) => setValueMin(e.target.value)} /></label>
            <label className="block text-sm">{t('stageGates.value_max')}
              <input type="number" className="input mt-1 block w-full" data-testid="policy-value-max" value={valueMax}
                onChange={(e) => setValueMax(e.target.value)} /></label>
            <label className="block text-sm">{t('stageGates.currency')}
              <input className="input mt-1 block w-full" data-testid="policy-currency" value={currency} maxLength={3}
                onChange={(e) => setCurrency(e.target.value.toUpperCase())} /></label>
            <label className="block text-sm">{t('stageGates.voters')}
              <PmoMultiPicker kind="users" values={voters} onChange={setVoters} testId="policy-voters" /></label>
            <button type="button" className="btn btn-accent self-end" data-testid="policy-save"
              disabled={!nameEn.trim() || !nameAr.trim() || voters.length === 0 || m < n || n < 1 || rejectN < 1 || savePolicy.isPending}
              onClick={() => savePolicy.mutate({
                id: policyId || undefined, area, name_en: nameEn.trim(), name_ar: nameAr.trim(),
                quorum_n: n, quorum_m: m, reject_n: rejectN,
                value_field: valueField.trim() || null,
                value_min: valueMin === '' ? null : Number(valueMin),
                value_max: valueMax === '' ? null : Number(valueMax),
                currency: currency.trim() || null, eligible_user_ids: voters, is_active: true,
                reason: reason.trim() || 'Quorum policy',
              }, { onSuccess: () => toast(t('stageGates.policy_saved')) })}>
              {t('stageGates.save_policy')}</button>
            {savePolicy.isError && <p role="alert" className="text-sm text-lateInk">{errText(savePolicy.error, t)}</p>}
          </div>
        )}
      </div>

      <div className="space-y-2">
        <h3 className="font-semibold">{t('stageGates.gate_editor')}</h3>
        <ul className="space-y-1">
          {definitions.map((d) => (
            <li key={d.gate_key} className="flex flex-wrap items-center gap-2 text-sm">
              <span>{d.sequence}. {(ar && d.name_ar) || d.name_en} <span className="mono text-mute">{d.gate_key}</span></span>
              {canEdit && <button type="button" className="btn" data-testid={`gate-edit-${d.gate_key}`}
                onClick={() => editGate(d)}>{t('stageGates.edit')}</button>}
            </li>
          ))}
        </ul>
        {canEdit && (
          <div className="space-y-2" data-testid="gate-editor-form">
            <div className="grid gap-2 sm:grid-cols-3">
              <label className="block text-sm">{t('stageGates.gate_key')}
                <input className="input mt-1 block w-full" data-testid="gate-key" value={gateKey}
                  onChange={(e) => setGateKey(e.target.value)} /></label>
              <label className="block text-sm">{t('stageGates.name_en')}
                <input className="input mt-1 block w-full" data-testid="gate-name-en" value={gateEn}
                  onChange={(e) => setGateEn(e.target.value)} /></label>
              <label className="block text-sm">{t('stageGates.name_ar')}
                <input className="input mt-1 block w-full" data-testid="gate-name-ar" value={gateAr}
                  onChange={(e) => setGateAr(e.target.value)} /></label>
              <label className="block text-sm">{t('stageGates.sequence')}
                <input type="number" min={1} className="input mt-1 block w-full" data-testid="gate-sequence" value={sequence}
                  onChange={(e) => setSequence(Number(e.target.value))} /></label>
              <label className="block text-sm">{t('stageGates.policy')}
                <select className="input mt-1 block w-full" data-testid="gate-policy" value={gatePolicy}
                  onChange={(e) => setGatePolicy(e.target.value)}>
                  <option value="">{t('stageGates.no_quorum')}</option>
                  {gatePolicies.map((p) => (
                    <option key={s(p.id)} value={s(p.id)}>{(ar && s(p.name_ar)) || s(p.name_en)} ({s(p.quorum_n)}/{s(p.quorum_m)})</option>
                  ))}
                </select></label>
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" data-testid="gate-active" checked={active}
                  onChange={(e) => setActive(e.target.checked)} />{t('stageGates.active')}</label>
            </div>
            {evidenceEditor(t('stageGates.entry_evidence'), entry, setEntry, 'gate-entry-evidence')}
            {evidenceEditor(t('stageGates.exit_evidence'), exit, setExit, 'gate-exit-evidence')}
            <button type="button" className="btn btn-accent" data-testid="gate-save"
              disabled={!gateKey.trim() || !gateEn.trim() || !gateAr.trim() || saveGate.isPending
                || [...entry, ...exit].some((r) => !r.key.trim() || !r.label_en.trim())}
              onClick={() => saveGate.mutate({
                gate_key: gateKey.trim(), sequence, name_en: gateEn.trim(), name_ar: gateAr.trim(),
                entry_evidence: entry, exit_evidence: exit,
                quorum_policy_id: gatePolicy || null, is_active: active,
                reason: reason.trim() || 'Gate editor',
              }, { onSuccess: () => toast(t('stageGates.gate_saved')) })}>
              {t('stageGates.save_gate')}</button>
            {saveGate.isError && <p role="alert" className="text-sm text-lateInk">{errText(saveGate.error, t)}</p>}
          </div>
        )}
      </div>

      {canEdit && (
        <div className="space-y-2" data-testid="gate-presets-editor">
          <h3 className="font-semibold">{t('stageGates.presets')}</h3>
          <div className="flex flex-wrap gap-2">
            {(presets.data?.items ?? []).map((p) => (
              <button key={s(p.code)} type="button" className="btn" data-testid={`preset-preview-${s(p.code)}`}
                onClick={() => setPreviewCode(s(p.code))}>{(ar && s(p.name_ar)) || s(p.name_en)}</button>
            ))}
          </div>
          {preview && (
            <div className="space-y-1 text-sm" data-testid="preset-preview">
              <p>{t('stageGates.preset_create', { gates: preview.create.join(', ') || '—' })}</p>
              <p>{t('stageGates.preset_update', { gates: preview.update.join(', ') || '—' })}</p>
              <p>{t('stageGates.preset_deactivate', { gates: preview.deactivate.join(', ') || '—' })}</p>
              <p>{t('stageGates.preset_evidence', { count: preview.evidenceRows })}</p>
              <button type="button" className="btn btn-accent" data-testid="preset-apply"
                disabled={saveGate.isPending || preview.evidenceRows === 0}
                onClick={() => void applyPreset()}>{t('stageGates.preset_apply')}</button>
            </div>
          )}
          <label className="block text-sm">{t('stageGates.reason')}
            <input className="input mt-1 block w-full" data-testid="gate-editor-reason" value={reason}
              onChange={(e) => setReason(e.target.value)} /></label>
        </div>
      )}
    </div>
  );
}

