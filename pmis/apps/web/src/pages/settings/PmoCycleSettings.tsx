import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Route } from 'lucide-react';
import type { ApiError } from '@/api/client';
import { usePmoCycleSettings, useSetPmoCycleSettings } from '@/api/dailyPlan';
import { QueryFallback } from '@/components/States';
import { SwitchRow } from '@/components/SwitchRow';
import { useToast } from '@/components/Toast';

const errText = (e: ApiError | null | undefined) =>
  e ? (e.problem?.errors?.map((x) => `${x.path}: ${x.message}`).join(' ') || e.problem?.detail || e.message) : '';

const KINDS = ['vehicle', 'advance', 'assignment'] as const;
type Kind = (typeof KINDS)[number];

/**
 * Settings > PMO > PMO cycle (12527): the routing of the unified PMO request.
 * Approving a Daily Plan generates one request per declared need, addressed to
 * the PMO and routed automatically to the specialist named here: the vehicle to
 * the Car Dispatcher, the custody to the Financial Advisor, the assignment to
 * the chosen PMO position. A named assignee (user id) overrides the role for
 * that kind; the PMO approver role alone approves, issues and closes the
 * assignment. Enter data and activate here only; off by default.
 */
export function PmoCycleSettings() {
  const q = usePmoCycleSettings();
  if (!q.data) return <QueryFallback queries={[q]} testid="pmo-cycle-loading" />;
  // Keyed by the saved version: the form re-seeds from the server settings
  // whenever they change, without an effect copying query data into state.
  return <PmoCycleForm key={q.data.version} data={q.data} />;
}

function PmoCycleForm({ data }: { data: NonNullable<ReturnType<typeof usePmoCycleSettings>['data']> }) {
  const { t } = useTranslation();
  const toast = useToast();
  const save = useSetPmoCycleSettings();
  const [reason, setReason] = useState('');
  const [enabled, setEnabled] = useState(data.enabled);
  const [routing, setRouting] = useState<Record<Kind, string>>({
    vehicle: data.routing?.vehicle ?? '',
    advance: data.routing?.advance ?? '',
    assignment: data.routing?.assignment ?? '',
  });
  const [assignees, setAssignees] = useState<Record<Kind, string>>({
    vehicle: data.assignees?.vehicle ?? '',
    advance: data.assignees?.advance ?? '',
    assignment: data.assignees?.assignment ?? '',
  });
  const [approver, setApprover] = useState(data.pmo_approver_role ?? '');
  const err = errText(save.error as ApiError | null);
  const ready = reason.trim().length >= 3 && KINDS.every((k) => routing[k].trim()) && approver.trim().length > 0;
  const run = async () => {
    try {
      await save.mutateAsync({
        version: data.version,
        reason: reason.trim(),
        enabled,
        routing: {
          vehicle: routing.vehicle.trim(),
          advance: routing.advance.trim(),
          assignment: routing.assignment.trim(),
        },
        assignees: Object.fromEntries(KINDS.filter((k) => assignees[k].trim()).map((k) => [k, assignees[k].trim()])),
        pmo_approver_role: approver.trim(),
      });
      setReason('');
      toast(t('pmocycle.saved'));
    } catch { /* shown below */ }
  };
  return (
    <section className="card space-y-4 p-4" data-testid="page-pmo-cycle">
      <div>
        <h2 className="flex items-center gap-2 font-bold"><Route size={16} aria-hidden />{t('pmocycle.title')}</h2>
        <p className="text-sm text-mute">{t('pmocycle.note')}</p>
      </div>
      <label className="block text-sm font-semibold">{t('pmocycle.reason')}
        <input className="input mt-1 w-full font-normal" data-testid="pmo-cycle-reason" value={reason} onChange={(e) => setReason(e.target.value)} /></label>
      <SwitchRow label={t('pmocycle.enabled')} testid="pmo-cycle-enabled" checked={enabled} onChange={setEnabled} />
      <fieldset className="space-y-3">
        <legend className="font-semibold">{t('pmocycle.routing')}</legend>
        {KINDS.map((kind) => (
          <div key={kind} className="flex flex-wrap items-end gap-2">
            <span className="w-28 text-sm font-semibold">{t(`pmocycle.kind_${kind}`)}</span>
            <label className="text-sm font-semibold">{t('pmocycle.role')}
              <input className="input mono mt-1 font-normal" data-testid={`pmo-cycle-routing-${kind}`} value={routing[kind]}
                onChange={(e) => setRouting((r) => ({ ...r, [kind]: e.target.value }))} /></label>
            <label className="text-sm font-semibold">{t('pmocycle.assignee')}
              <input className="input mono mt-1 font-normal" data-testid={`pmo-cycle-assignee-${kind}`} value={assignees[kind]}
                placeholder={t('pmocycle.assignee_hint')}
                onChange={(e) => setAssignees((a) => ({ ...a, [kind]: e.target.value }))} /></label>
          </div>
        ))}
        <label className="block text-sm font-semibold">{t('pmocycle.approver_role')}
          <input className="input mono mt-1 font-normal" data-testid="pmo-cycle-approver" value={approver}
            onChange={(e) => setApprover(e.target.value)} /></label>
      </fieldset>
      {err && <p className="text-sm text-lateInk" role="alert" data-testid="pmo-cycle-error">{err}</p>}
      <button type="button" className="btn btn-primary" data-testid="pmo-cycle-save" disabled={save.isPending || !ready}
        onClick={() => void run()}>{t('pmocycle.save')}</button>
    </section>
  );
}
