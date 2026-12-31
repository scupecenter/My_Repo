import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '@/api/client';
import { errText } from '@/components/FormDialog';

interface Line { id: string; seq_no: number; due_date: string; amount: number;
  currency: string; status: string }
interface Lease { id: string; owner_name: string; rent_amount: number; currency: string;
  payment_frequency: string; end_date: string; status: string; schedule: Line[] }
interface LeasesJson { leases: Lease[]; kpi: { annual_rent_total: number;
  rent_due_90d: number; sharing_income_annual: number; leases_expired_in_use: number } }

/** FEAT-10/DOM-30: one legal lease record, rent schedule, sharing income. */
export function SiteLeasesPanel() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [reason, setReason] = useState('');
  const data = useQuery({ queryKey: ['feat10Leases'], retry: false,
    queryFn: () => api.get<LeasesJson>('/finance-hub/leases') });
  const act = useMutation({
    mutationFn: (v: { id: string; action: string }) =>
      api.post(`/finance-hub/leases/${v.id}/${v.action}`, { reason: reason || 'Lease action' }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['feat10Leases'] }),
  });
  const d = data.data;
  return (
    <section className="card space-y-3 p-4" data-testid="feat10-leases">
      <h3 className="font-semibold">{t('feat10.title')}</h3>
      <p className="text-sm text-mute">{t('feat10.help')}</p>
      {d && <p className="text-sm">{t('feat10.annual_rent')}: {d.kpi.annual_rent_total} ·{' '}
        {t('feat10.due_90')}: {d.kpi.rent_due_90d} ·{' '}
        {t('feat10.sharing_income')}: {d.kpi.sharing_income_annual} ·{' '}
        {t('feat10.expired')}: {d.kpi.leases_expired_in_use}</p>}
      <input aria-label={t('feat10.reason')} value={reason} onChange={(e) => setReason(e.target.value)}
        placeholder={t('feat10.reason')} />
      {act.isError && <p role="alert" className="text-sm">{errText(act.error, t)}</p>}
      <table className="w-full text-sm"><thead><tr>
        <th>{t('feat10.owner')}</th><th>{t('feat10.rent')}</th><th>{t('feat10.frequency')}</th>
        <th>{t('feat10.end')}</th><th>{t('feat10.status')}</th><th>{t('feat10.next_due')}</th>
        <th>{t('feat10.actions')}</th>
      </tr></thead><tbody>
        {(d?.leases ?? []).map((l) => {
          const next = l.schedule.find((s) => s.status !== 'paid' && s.status !== 'cancelled');
          return (
            <tr key={l.id}><td>{l.owner_name}</td><td>{l.rent_amount} {l.currency}</td>
              <td>{l.payment_frequency}</td><td>{l.end_date}</td><td>{l.status}</td>
              <td>{next ? `${next.due_date} · ${next.amount} ${next.currency} · ${next.status}` : '—'}</td>
              <td>{l.status === 'draft' && (
                <button type="button" className="btn"
                  onClick={() => act.mutate({ id: l.id, action: 'approve' })}>{t('feat10.approve')}</button>)}
                {l.status === 'active' && (
                <button type="button" className="btn"
                  onClick={() => act.mutate({ id: l.id, action: 'renew' })}>{t('feat10.renew')}</button>)}</td></tr>);
        })}
      </tbody></table>
    </section>
  );
}
