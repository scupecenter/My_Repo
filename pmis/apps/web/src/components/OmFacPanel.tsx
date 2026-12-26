import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  useOmCostLineClose, useOmCostLineCreate, useOmCostSummary, useOmFacCreate,
  useOmFacIssue, useOmRetentionDecide, useOmRetentionRequest, useOmWarrantyRoute,
} from '@/api/omFac';
import { errText } from '@/components/FormDialog';
import { useToast } from '@/components/Toast';

/**
 * O&M FAC operations (999737): create/issue a FAC, request and decide a
 * retention release, route a warranty fault, and record/close CAPEX/OPEX
 * cost lines. Every action goes through the database doors; the panel only
 * collects the identifiers the doors validate.
 */
export function OmFacPanel() {
  const { t } = useTranslation();
  const toast = useToast();
  const [projectId, setProjectId] = useState('');
  const [contractorId, setContractorId] = useState('');
  const [custodyId, setCustodyId] = useState('');
  const [facId, setFacId] = useState('');
  const [releaseId, setReleaseId] = useState('');
  const [faultId, setFaultId] = useState('');
  const [costLineId, setCostLineId] = useState('');
  const [amount, setAmount] = useState('');
  const [description, setDescription] = useState('');
  const summary = useOmCostSummary(projectId || null);
  const facCreate = useOmFacCreate();
  const facIssue = useOmFacIssue();
  const retentionRequest = useOmRetentionRequest();
  const retentionDecide = useOmRetentionDecide();
  const warrantyRoute = useOmWarrantyRoute();
  const costLineCreate = useOmCostLineCreate();
  const costLineClose = useOmCostLineClose();
  const busy = facCreate.isPending || facIssue.isPending || retentionRequest.isPending
    || retentionDecide.isPending || warrantyRoute.isPending || costLineCreate.isPending
    || costLineClose.isPending;
  const error = facCreate.error ?? facIssue.error ?? retentionRequest.error
    ?? retentionDecide.error ?? warrantyRoute.error ?? costLineCreate.error ?? costLineClose.error;
  const field = (label: string, value: string, set: (v: string) => void, testid: string) => (
    <label className="block text-sm">
      <span className="font-semibold">{label}</span>
      <input className="input mt-1 block w-64" dir="ltr" data-testid={testid} value={value}
        onChange={(e) => set(e.target.value)} />
    </label>
  );
  const done = (msg: string) => () => toast(msg);
  return (
    <div className="space-y-3" data-testid="om-fac-panel">
      <h3 className="font-bold">{t('registryCards.omfac_ops_title')}</h3>
      <div className="flex flex-wrap gap-4">
        {field(t('registryCards.omfac_project'), projectId, setProjectId, 'om-fac-project')}
        {field(t('registryCards.omfac_contractor'), contractorId, setContractorId, 'om-fac-contractor')}
        {field(t('registryCards.omfac_custody'), custodyId, setCustodyId, 'om-fac-custody')}
        {field(t('registryCards.omfac_amount'), amount, setAmount, 'om-fac-amount')}
      </div>
      {summary.data && (
        <p className="text-sm" data-testid="om-fac-summary">
          CAPEX {summary.data.capex_total} · OPEX {summary.data.opex_total} ·{' '}
          {t('registryCards.omfac_open_variance')} {summary.data.open_variance_value} ·{' '}
          {t('registryCards.omfac_retention_released')} {summary.data.retention_released}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn" data-testid="om-fac-create" disabled={busy || !projectId || !contractorId || !custodyId}
          onClick={() => facCreate.mutate(
            { project_id: projectId, contractor_record_id: contractorId, custody_holder_id: custodyId, retention_total: Number(amount) || 0 },
            { onSuccess: (f) => { setFacId(f.id); done(t('registryCards.omfac_done'))(); } })}>
          {t('registryCards.omfac_create')}
        </button>
        <button type="button" className="btn" data-testid="om-fac-issue" disabled={busy || !facId}
          onClick={() => facIssue.mutate({ id: facId }, { onSuccess: done(t('registryCards.omfac_done')) })}>
          {t('registryCards.omfac_issue')}
        </button>
        <button type="button" className="btn" data-testid="om-fac-retention-request" disabled={busy || !facId || !(Number(amount) > 0)}
          onClick={() => retentionRequest.mutate(
            { fac_id: facId, amount: Number(amount) },
            { onSuccess: (r) => { setReleaseId(r.id); done(t('registryCards.omfac_done'))(); } })}>
          {t('registryCards.omfac_retention_request')}
        </button>
        {(['approve', 'release', 'reject'] as const).map((action) => (
          <button key={action} type="button" className="btn" data-testid={`om-fac-retention-${action}`}
            disabled={busy || !releaseId}
            onClick={() => retentionDecide.mutate({ id: releaseId, action }, { onSuccess: done(t('registryCards.omfac_done')) })}>
            {t(`registryCards.omfac_retention_${action}`)}
          </button>
        ))}
        <button type="button" className="btn" data-testid="om-fac-warranty-route" disabled={busy || !faultId}
          onClick={() => warrantyRoute.mutate(faultId, { onSuccess: done(t('registryCards.omfac_done')) })}>
          {t('registryCards.omfac_warranty_route')}
        </button>
        <button type="button" className="btn" data-testid="om-fac-cost-create"
          disabled={busy || !projectId || !custodyId || !description.trim()}
          onClick={() => costLineCreate.mutate(
            { project_id: projectId, fault_id: faultId || null, contractor_record_id: contractorId || null, custody_holder_id: custodyId, cost_class: 'OPEX', description: description.trim(), amount: Number(amount) || 0 },
            { onSuccess: (c) => { setCostLineId(c.id); done(t('registryCards.omfac_done'))(); } })}>
          {t('registryCards.omfac_cost_create')}
        </button>
        <button type="button" className="btn" data-testid="om-fac-cost-close" disabled={busy || !costLineId}
          onClick={() => costLineClose.mutate({ id: costLineId }, { onSuccess: done(t('registryCards.omfac_done')) })}>
          {t('registryCards.omfac_cost_close')}
        </button>
      </div>
      <div className="flex flex-wrap gap-4">
        {field(t('registryCards.omfac_fac_id'), facId, setFacId, 'om-fac-fac-id')}
        {field(t('registryCards.omfac_release_id'), releaseId, setReleaseId, 'om-fac-release-id')}
        {field(t('registryCards.omfac_fault_id'), faultId, setFaultId, 'om-fac-fault-id')}
        {field(t('registryCards.omfac_cost_line_id'), costLineId, setCostLineId, 'om-fac-cost-line-id')}
        {field(t('registryCards.omfac_description'), description, setDescription, 'om-fac-description')}
      </div>
      {error != null && <p role="alert" className="text-xs text-lateInk" data-testid="om-fac-panel-error">{errText(error, t)}</p>}
    </div>
  );
}
