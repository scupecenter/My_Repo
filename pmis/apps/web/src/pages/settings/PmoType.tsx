import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { PMO_TYPES, usePmoType, useSavePmoType, type PmoGovernanceLimits, type PmoType } from '@/api/pmoType';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { UnsavedGuard } from '@/lib/unsavedGuard';
import { fieldErrors, fieldErrorId } from '@/lib/fields';
import { Select } from '@/components/ui/Select';

/**
 * Settings > Data > PMO type (PMO-13, decision PMO-D01): the PMO type setting. Supportive, Controlling,
 * Directive or Strategic; the system starts in Controlling. The type changes governance behavior only —
 * who approves, whether compliance is mandatory, whether the office manages directly — and never the
 * feature set: every feature and every setting stays available in every type. Switching the type is a
 * setting change like any other: a reason, one audit row, and nothing is lost.
 */
export function PmoType() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = usePmoType(), save = useSavePmoType();
  const [pick, setPick] = useState<PmoType | null>(null);
  const [limits, setLimits] = useState<PmoGovernanceLimits | null>(null);
  const [open, setOpen] = useState(false);
  if (!q.data) return <section className="card p-4" data-testid="page-pmo-type"><QueryFallback queries={[q]} testid="pmo-loading" /></section>;
  const current = q.data.type;
  const chosen = pick ?? current;
  const lim = limits ?? q.data.governance_limits;
  const limitsDirty = JSON.stringify(lim) !== JSON.stringify(q.data.governance_limits);
  const setLim = (patch: Partial<PmoGovernanceLimits>) => setLimits({ ...lim, ...patch });
  const num = (v: string) => (v === '' ? 0 : Number(v));
  const can = q.data.can_edit;
  const errs = fieldErrors(save.error);
  const gov = (type: PmoType) => q.data.types.find((g) => g.type === type);
  return (
    <section className="card space-y-3 p-4" data-testid="page-pmo-type">
      <h2 className="font-bold">{t('pmoType.title')}</h2>
      <p className="text-sm text-mute">{t('pmoType.note')}</p>
      <div className="space-y-2" role="table" aria-label={t('pmoType.title')}>
        <div className="grid grid-cols-6 gap-2 text-sm font-semibold" role="row">
          <span>{t('pmoType.col_type')}</span><span>{t('pmoType.col_approval')}</span><span>{t('pmoType.col_compliance')}</span><span>{t('pmoType.col_direct')}</span><span>{t('pmoType.col_decisions')}</span><span>{t('pmoType.col_current')}</span>
        </div>
        {PMO_TYPES.map((type) => {
          const g = gov(type);
          return (
            <div key={type} data-testid={`pmo-row-${type}`} className="grid grid-cols-6 items-start gap-2 text-sm" role="row">
              <span>
                <label className="flex items-center gap-2">
                  <input type="radio" name="pmo-type" disabled={!can} data-testid={`pmo-pick-${type}`} checked={chosen === type} onChange={() => setPick(type)} />
                  <span className="font-semibold">{t(`pmoType.type_${type}`)}</span>
                </label>
                <span className="block text-xs text-mute">{t(`pmoType.desc_${type}`)}</span>
              </span>
              <span>{g ? t(`pmoType.approval_${g.approval_routing}`) : '-'}</span>
              <span>{g ? (g.compliance_mandatory ? t('pmoType.yes') : t('pmoType.no')) : '-'}</span>
              <span>{g ? (g.direct_management ? t('pmoType.yes') : t('pmoType.no')) : '-'}</span>
              <span>{g ? t(`pmoType.decision_${g.decision_rights}`) : '-'}</span>
              <span>{type === current ? <span data-testid="pmo-current">{t('pmoType.current')}</span> : null}</span>
            </div>
          );
        })}
      </div>
      <p className="text-xs text-mute">{t('pmoType.source', { source: q.data.source })}</p>
      <div className="space-y-3 border-t border-line pt-3" data-testid="pmo-limits">
        <h3 className="font-semibold">{t('pmoType.limits_title')}</h3>
        <p className="text-xs text-mute">{t('pmoType.limits_note')}</p>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" data-testid="pmo-limits-enabled" disabled={!can} checked={lim.enabled}
            onChange={(e) => setLim({ enabled: e.target.checked })} /> {t('pmoType.limits_enabled')}
        </label>
        <fieldset className="space-y-2">
          <label className="flex items-center gap-2 text-sm font-semibold">
            <input type="checkbox" data-testid="pmo-delegation-enabled" disabled={!can} checked={lim.financial_delegation.enabled}
              onChange={(e) => setLim({ financial_delegation: { ...lim.financial_delegation, enabled: e.target.checked } })} />
            {t('pmoType.delegation_enabled')}
          </label>
          <div className="flex flex-wrap gap-3">
            <label className="text-sm">{t('pmoType.currency')}
              <input className="input ms-1 w-20" data-testid="pmo-currency" disabled={!can} maxLength={3} value={lim.financial_delegation.currency}
                onChange={(e) => setLim({ financial_delegation: { ...lim.financial_delegation, currency: e.target.value.toUpperCase() } })} /></label>
            {(['project_manager', 'programme_manager', 'pmo', 'portfolio_board'] as const).map((r) => (
              <label key={r} className="text-sm">{t(`pmoType.band_${r}`)}
                <input type="number" min={0} className="input ms-1 w-32" data-testid={`pmo-band-${r}`} disabled={!can}
                  value={lim.financial_delegation.bands[r]}
                  onChange={(e) => setLim({ financial_delegation: { ...lim.financial_delegation, bands: { ...lim.financial_delegation.bands, [r]: num(e.target.value) } } })} /></label>
            ))}
            <label className="text-sm">{t('pmoType.second_approver')}
              <input type="number" min={0} className="input ms-1 w-32" data-testid="pmo-second-approver" disabled={!can}
                value={lim.financial_delegation.require_second_approver_above ?? ''}
                onChange={(e) => setLim({ financial_delegation: { ...lim.financial_delegation, require_second_approver_above: e.target.value === '' ? null : Number(e.target.value) } })} /></label>
          </div>
        </fieldset>
        <fieldset className="space-y-2">
          <label className="flex items-center gap-2 text-sm font-semibold">
            <input type="checkbox" data-testid="pmo-tolerances-enabled" disabled={!can} checked={lim.tolerances.enabled}
              onChange={(e) => setLim({ tolerances: { ...lim.tolerances, enabled: e.target.checked } })} />
            {t('pmoType.tolerances_enabled')}
          </label>
          <div className="flex flex-wrap gap-3">
            {(['cost_pct', 'schedule_days', 'scope_pct', 'benefit_pct'] as const).map((k) => (
              <label key={k} className="text-sm">{t(`pmoType.tol_${k}`)}
                <input type="number" min={0} className="input ms-1 w-24" data-testid={`pmo-tol-${k}`} disabled={!can}
                  value={lim.tolerances[k]}
                  onChange={(e) => setLim({ tolerances: { ...lim.tolerances, [k]: num(e.target.value) } })} /></label>
            ))}
            <label className="text-sm">{t('pmoType.escalate_to')}
              <Select className="input ms-1" data-testid="pmo-escalate-to" disabled={!can} value={lim.tolerances.escalate_to}
                onChange={(e) => setLim({ tolerances: { ...lim.tolerances, escalate_to: e.target.value as PmoGovernanceLimits['tolerances']['escalate_to'] } })}>
                {(['programme_manager', 'pmo', 'portfolio_board'] as const).map((r) => <option key={r} value={r}>{t(`pmoType.role_${r}`)}</option>)}
              </Select></label>
          </div>
        </fieldset>
        <fieldset className="space-y-2">
          <label className="flex items-center gap-2 text-sm font-semibold">
            <input type="checkbox" data-testid="pmo-risk-enabled" disabled={!can} checked={lim.risk.enabled}
              onChange={(e) => setLim({ risk: { ...lim.risk, enabled: e.target.checked } })} />
            {t('pmoType.risk_enabled')}
          </label>
          <div className="flex flex-wrap gap-3">
            <label className="text-sm">{t('pmoType.appetite')}
              <Select className="input ms-1" data-testid="pmo-appetite" disabled={!can} value={lim.risk.appetite}
                onChange={(e) => setLim({ risk: { ...lim.risk, appetite: e.target.value as PmoGovernanceLimits['risk']['appetite'] } })}>
                {(['low', 'moderate', 'high'] as const).map((a) => <option key={a} value={a}>{t(`pmoType.appetite_${a}`)}</option>)}
              </Select></label>
            <label className="text-sm">{t('pmoType.max_exposure')}
              <input type="number" min={0} className="input ms-1 w-32" data-testid="pmo-max-exposure" disabled={!can} value={lim.risk.max_single_exposure}
                onChange={(e) => setLim({ risk: { ...lim.risk, max_single_exposure: num(e.target.value) } })} /></label>
            <label className="text-sm">{t('pmoType.reserve_pct')}
              <input type="number" min={0} max={100} className="input ms-1 w-24" data-testid="pmo-reserve-pct" disabled={!can} value={lim.risk.reserve_pct}
                onChange={(e) => setLim({ risk: { ...lim.risk, reserve_pct: num(e.target.value) } })} /></label>
            <label className="text-sm">{t('pmoType.reserve_release')}
              <Select className="input ms-1" data-testid="pmo-reserve-release" disabled={!can} value={lim.risk.reserve_release_requires}
                onChange={(e) => setLim({ risk: { ...lim.risk, reserve_release_requires: e.target.value as PmoGovernanceLimits['risk']['reserve_release_requires'] } })}>
                {(['programme_manager', 'pmo', 'portfolio_board'] as const).map((r) => <option key={r} value={r}>{t(`pmoType.role_${r}`)}</option>)}
              </Select></label>
          </div>
        </fieldset>
        <fieldset className="space-y-2">
          <label className="flex items-center gap-2 text-sm font-semibold">
            <input type="checkbox" data-testid="pmo-compliance-enabled" disabled={!can} checked={lim.compliance?.enabled ?? false}
              onChange={(e) => setLim({ compliance: { enabled: e.target.checked, required_checks: lim.compliance?.required_checks ?? [] } })} />
            {t('pmoType.compliance_enabled')}
          </label>
          <label className="block text-sm">{t('pmoType.required_checks')}
            <input className="input ms-1 w-80" data-testid="pmo-required-checks" disabled={!can}
              value={(lim.compliance?.required_checks ?? []).join(', ')}
              onChange={(e) => setLim({ compliance: { enabled: lim.compliance?.enabled ?? false, required_checks: e.target.value.split(',').map((x) => x.trim()).filter(Boolean) } })} /></label>
          {q.data.behavior ? <p className="text-xs text-mute" data-testid="pmo-approver-role">{t('pmoType.approver_role')}: {t(`pmoType.role_${q.data.behavior.approver_role}`)}</p> : null}
        </fieldset>
      </div>
      {Object.entries(errs).map(([p, c]) => <p key={p} role="alert" id={fieldErrorId(p)} className="text-xs text-lateInk">{p}: {t(`fieldError.${c}`, { defaultValue: c })}</p>)}
      <button className="btn btn-accent" data-testid="pmo-save" disabled={!can || ((!pick || pick === current) && !limitsDirty)} onClick={() => setOpen(true)}>{t('common.save')}</button>
      {Object.entries(errs).map(([p, c]) => <p key={p} role="alert" className="text-xs text-lateInk">{p}: {t(`fieldError.${c}`, { defaultValue: c })}</p>)}
      <button type="button" className="btn btn-accent" data-testid="pmo-save" disabled={!can || ((!pick || pick === current) && !limitsDirty)} onClick={() => setOpen(true)}>{t('common.save')}</button>
      <UnsavedGuard scope="settings" dirty={(!!pick && pick !== current) || limitsDirty} needsReason label={t('ui.guard_settings')} onSave={(reason) => new Promise<boolean>((res) => save.mutate({ reason, type: chosen, governance_limits: lim }, { onSuccess: () => res(true), onError: () => res(false) }))} />
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="pmo-dialog" title={t('pmoType.title')} busy={save.isPending} error={save.isError && !Object.keys(errs).length ? errText(save.error, t) : null}
          onSubmit={(reason) => save.mutate({ reason, type: chosen, governance_limits: lim }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setPick(null); setLimits(null); } })} />
      )}
    </section>
  );
}
