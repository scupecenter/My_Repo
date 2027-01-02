// Intentional settings-screen header (duplication ruling, clone 6, kept):
// each settings screen declares its own imports (query/mutation, FormDialog,
// toast, unsaved guard, Select) so its dependencies stay explicit per screen.
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from '@/api/client';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { useUnsavedGuard } from '@/lib/unsavedGuard';
import { Select } from '@/components/ui/Select';

interface Policy {
  project_board_mode: 'off' | 'optional' | 'required_by_tier' | null;
  ccb_mode: 'separate' | 'project_board' | 'authority_matrix_only' | null;
  fallback_authority: 'steering_committee' | 'pmo' | 'sponsor' | null;
  tier_rules: unknown[] | null;
  escalation_policy: { policy: string; sla_hours: number; reminder_hours: number; absence_delegation: boolean } | null;
  auto_provision_board_on_tier: boolean | null;
  hide_disabled_modules_in_ui: boolean | null;
  allow_minor_changes_without_board: boolean | null;
  minor_change_max_amount: number | null;
  minor_change_max_days: number | null;
  prevent_silent_approval: boolean | null;
  audit_reason_required: boolean | null;
  version: number;
}
interface Simulation { decision_owner: string; reason: string }

/**
 * Settings > Governance tailoring (97032): the declared screen for the
 * governance.project_board_* keys. One click chooses a separate CCB, the
 * Project Board itself as CCB, or the authority matrix only; saving
 * needs a reason, the If-Match version and step-up, and is audited.
 */
export function GovernanceTailoringSettings() {
  const { t } = useTranslation();
  const toast = useToast();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['governance-tailoring'], queryFn: () => api.get<Policy>('/settings/governance/tailoring') });
  const save = useMutation<Policy, ApiError, { version: number; reason: string; body: Policy }>({
    mutationFn: ({ version, reason, body }) => api.put('/settings/governance/tailoring', { version, body: { ...body, reason } }),
    onSettled: () => void qc.invalidateQueries({ queryKey: ['governance-tailoring'] }),
  });
  const simulate = useMutation<Simulation, ApiError, { budget?: number; risk_level?: string }>({
    mutationFn: (body) => api.post('/governance/simulate', { body }),
  });
  const [draft, setDraft] = useState<Policy | null>(null);
  const [open, setOpen] = useState(false);
  const [budget, setBudget] = useState('');
  useUnsavedGuard({ scope: 'inline', dirty: draft !== null, label: t('governanceTailoring.title') });
  if (q.isError) return <p role="alert" className="card p-4 text-lateInk" data-testid="governance-tailoring-error">{errText(q.error, t)}</p>;
  if (!q.data) return <QueryFallback queries={[q]} testid="governance-tailoring-loading" />;
  const v = draft ?? q.data;
  const set = (patch: Partial<Policy>) => setDraft({ ...v, ...patch });
  const check = (key: keyof Policy, label: string) => (
    <label className="flex items-center gap-2 text-sm">
      <input type="checkbox" data-testid={`governance-${String(key)}`} checked={Boolean(v[key])}
        onChange={(e) => set({ [key]: e.target.checked } as Partial<Policy>)} />
      {label}
    </label>
  );
  return (
    <section className="card space-y-3 p-4" data-testid="page-governance-tailoring-settings">
      <div>
        <h2 className="font-bold">{t('governanceTailoring.title')}</h2>
        <p className="text-sm text-mute">{t('governanceTailoring.note')}</p>
      </div>
      <label className="block max-w-sm text-sm">{t('governanceTailoring.project_board_mode')}
        <Select className="input mt-1 w-full" data-testid="governance-project-board-mode" value={v.project_board_mode ?? 'off'}
          onChange={(e) => set({ project_board_mode: e.target.value as Policy['project_board_mode'] })}>
          <option value="off">{t('governanceTailoring.mode_off')}</option>
          <option value="optional">{t('governanceTailoring.mode_optional')}</option>
          <option value="required_by_tier">{t('governanceTailoring.mode_required')}</option>
        </Select></label>
      <label className="block max-w-sm text-sm">{t('governanceTailoring.ccb_mode')}
        <Select className="input mt-1 w-full" data-testid="governance-ccb-mode" value={v.ccb_mode ?? 'separate'}
          onChange={(e) => set({ ccb_mode: e.target.value as Policy['ccb_mode'] })}>
          <option value="separate">{t('governanceTailoring.ccb_separate')}</option>
          <option value="project_board">{t('governanceTailoring.ccb_project_board')}</option>
          <option value="authority_matrix_only">{t('governanceTailoring.ccb_authority')}</option>
        </Select></label>
      <label className="block max-w-sm text-sm">{t('governanceTailoring.fallback')}
        <Select className="input mt-1 w-full" data-testid="governance-fallback" value={v.fallback_authority ?? 'steering_committee'}
          onChange={(e) => set({ fallback_authority: e.target.value as Policy['fallback_authority'] })}>
          <option value="steering_committee">{t('governanceTailoring.fallback_steering')}</option>
          <option value="pmo">{t('governanceTailoring.fallback_pmo')}</option>
          <option value="sponsor">{t('governanceTailoring.fallback_sponsor')}</option>
        </Select></label>
      {check('hide_disabled_modules_in_ui', t('governanceTailoring.hide_disabled'))}
      {check('auto_provision_board_on_tier', t('governanceTailoring.auto_provision'))}
      {check('allow_minor_changes_without_board', t('governanceTailoring.allow_minor'))}
      <label className="block max-w-xs text-sm">{t('governanceTailoring.minor_amount')}
        <input type="number" min={0} className="input mt-1 w-full" data-testid="governance-minor-amount"
          value={v.minor_change_max_amount ?? ''} onChange={(e) => set({ minor_change_max_amount: e.target.value === '' ? null : Number(e.target.value) })} /></label>
      <label className="block max-w-xs text-sm">{t('governanceTailoring.minor_days')}
        <input type="number" min={0} className="input mt-1 w-full" data-testid="governance-minor-days"
          value={v.minor_change_max_days ?? ''} onChange={(e) => set({ minor_change_max_days: e.target.value === '' ? null : Number(e.target.value) })} /></label>
      {check('prevent_silent_approval', t('governanceTailoring.prevent_silent'))}
      {check('audit_reason_required', t('governanceTailoring.audit_reason'))}
      <div className="space-y-2 rounded border border-line p-3" data-testid="governance-simulate">
        <h3 className="font-semibold">{t('governanceTailoring.simulate')}</h3>
        <label className="block max-w-xs text-sm">{t('governanceTailoring.budget')}
          <input type="number" min={0} className="input mt-1 w-full" data-testid="governance-simulate-budget"
            value={budget} onChange={(e) => setBudget(e.target.value)} /></label>
        <button type="button" className="btn px-2 py-1 text-xs" data-testid="governance-simulate-run"
          onClick={() => simulate.mutate({ budget: budget === '' ? undefined : Number(budget) })}>
          {t('governanceTailoring.simulate')}
        </button>
        {simulate.data && (
          <p className="text-sm" data-testid="governance-simulate-result">
            {t('governanceTailoring.decision_owner')}: {simulate.data.decision_owner} — {simulate.data.reason}
          </p>
        )}
      </div>
      <div className="flex gap-2">
        <button type="button" className="btn btn-accent" data-testid="governance-tailoring-save" disabled={!draft} onClick={() => setOpen(true)}>{t('common.save')}</button>
        <button type="button" className="btn" data-testid="governance-tailoring-discard" disabled={!draft} onClick={() => setDraft(null)}>{t('common.cancel')}</button>
      </div>
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="governance-tailoring-dialog" title={t('governanceTailoring.title')} busy={save.isPending}
          error={save.isError ? errText(save.error, t) : null}
          onSubmit={(reason) => save.mutate({ version: q.data.version, reason, body: v }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setDraft(null); } })} />
      )}
    </section>
  );
}
