import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type ApiError } from '@/api/client';
import { errText, FormDialog } from '@/components/FormDialog';
import { useToast } from '@/components/Toast';

interface PlanResult {
  total: number; projected_open: number; under_fifty: boolean;
  counts: Record<string, number>;
  carriers: { area: string; feature: string; carrier: number; members: number[] }[];
  owner_approval_required: number[];
}

/** MRG-01: paste the measured PR-state rows, preview the carrier plan, save it with a reason. */
export function PrCarrierPanel() {
  const { t } = useTranslation();
  const toast = useToast();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['pr-carriers'], queryFn: () => api.get<Record<string, unknown>>('/settings/system-health/pr-carriers') });
  const [rows, setRows] = useState('');
  const [plan, setPlan] = useState<PlanResult | null>(null);
  const [open, setOpen] = useState(false);
  const run = useMutation<PlanResult, ApiError, { save: boolean; reason?: string }>({
    mutationFn: ({ save, reason }) => api.post('/settings/system-health/pr-carriers/plan', {
      body: { prs: JSON.parse(rows || '[]') as unknown, save, reason },
    }),
    onSuccess: (p) => { setPlan(p); void qc.invalidateQueries({ queryKey: ['pr-carriers'] }); },
  });
  return (
    <section className="card space-y-3 p-4" data-testid="mrg01-panel">
      <div><h2 className="font-bold">{t('mrg01.title')}</h2><p className="text-sm text-mute">{t('mrg01.note')}</p></div>
      {q.data && <p className="text-sm text-mute">{t('mrg01.runs', { n: Array.isArray(q.data.runs) ? q.data.runs.length : 0 })}</p>}
      <label className="block text-sm">{t('mrg01.rows')}
        <textarea className="input mt-1 block w-full" data-testid="mrg01-rows" rows={6} dir="ltr" value={rows} onChange={(e) => setRows(e.target.value)} />
      </label>
      <div className="flex gap-3">
        <button type="button" className="btn" data-testid="mrg01-preview" disabled={run.isPending} onClick={() => run.mutate({ save: false })}>{t('mrg01.preview')}</button>
        <button type="button" className="btn btn-accent" data-testid="mrg01-save" disabled={!plan} onClick={() => setOpen(true)}>{t('mrg01.save')}</button>
      </div>
      {run.isError && <p role="alert" className="text-sm text-lateInk">{errText(run.error, t)}</p>}
      {plan && (
        <div className="space-y-2 text-sm">
          <p>{t('mrg01.summary', { total: plan.total, projected: plan.projected_open, carriers: plan.carriers.length, approvals: plan.owner_approval_required.length })}</p>
          <ul className="space-y-1">
            {plan.carriers.map((c) => (
              <li key={`${c.area}/${c.feature}`}>{c.area} · {c.feature} · #{c.carrier} · {c.members.length}</li>
            ))}
          </ul>
        </div>
      )}
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="mrg01-dialog" title={t('mrg01.save')}
          busy={run.isPending} error={run.isError ? errText(run.error, t) : null}
          onSubmit={(reason) => run.mutate({ save: true, reason }, { onSuccess: () => { toast(t('mrg01.done')); setOpen(false); } })} />
      )}
    </section>
  );
}
