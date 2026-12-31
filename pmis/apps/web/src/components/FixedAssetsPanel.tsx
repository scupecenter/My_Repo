import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '@/api/client';
import { errText } from '@/components/FormDialog';

interface Cap { id: string; asset_id: string; cost: number; currency: string;
  accumulated_depreciation: number; net_book_value: number; status: string }
interface Run { id: string; period_code: string; mode: string; status: string; total_amount: number }
interface FaJson { mode: string; capitalisations: Cap[]; runs: Run[];
  kpi: { wip_total: number; net_book_value: number } }

/** FEAT-18: WIP, capitalisation, depreciation, accruals; ERP feed by default. */
export function FixedAssetsPanel() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [period, setPeriod] = useState('');
  const [reason, setReason] = useState('');
  const data = useQuery({ queryKey: ['feat18Assets'], retry: false,
    queryFn: () => api.get<FaJson>('/finance/assets') });
  const run = useMutation({
    mutationFn: () => api.post('/finance/assets/depreciation-runs',
      { period_code: period, reason }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['feat18Assets'] }),
  });
  const post = useMutation({
    mutationFn: (id: string) => api.post(`/finance/assets/depreciation-runs/${id}/post`,
      { reason: reason || 'Post depreciation run' }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['feat18Assets'] }),
  });
  const d = data.data;
  return (
    <section className="card space-y-3 p-4" data-testid="feat18-fixed-assets">
      <h3 className="font-semibold">{t('feat18.title')}</h3>
      <p className="text-sm text-mute">{t('feat18.help')}</p>
      {d && <p className="text-sm">{t('feat18.mode')}: {d.mode === 'erp_feed'
        ? t('feat18.mode_erp') : t('feat18.mode_system')} · {t('feat18.wip')}: {d.kpi.wip_total} ·{' '}
        {t('feat18.nbv')}: {d.kpi.net_book_value}</p>}
      <div className="flex flex-wrap gap-2">
        <input aria-label={t('feat18.period')} value={period} onChange={(e) => setPeriod(e.target.value)}
          placeholder="2027-01" />
        <input aria-label={t('feat18.reason')} value={reason} onChange={(e) => setReason(e.target.value)}
          placeholder={t('feat18.reason')} />
        <button type="button" className="btn"
          disabled={!/^\d{4}-\d{2}$/.test(period) || reason.trim().length < 3 || run.isPending}
          onClick={() => run.mutate()}>{t('feat18.run')}</button>
      </div>
      {(run.isError || post.isError) && (
        <p role="alert" className="text-sm">{errText(run.error ?? post.error, t)}</p>)}
      <table className="w-full text-sm"><thead><tr>
        <th>{t('feat18.asset')}</th><th>{t('feat18.cost')}</th><th>{t('feat18.accumulated')}</th>
        <th>{t('feat18.nbv')}</th><th>{t('feat18.status')}</th>
      </tr></thead><tbody>
        {(d?.capitalisations ?? []).map((c) => (
          <tr key={c.id}><td>{c.asset_id.slice(0, 8)}</td><td>{c.cost} {c.currency}</td>
            <td>{c.accumulated_depreciation}</td><td>{c.net_book_value}</td><td>{c.status}</td></tr>))}
      </tbody></table>
      <table className="w-full text-sm"><thead><tr>
        <th>{t('feat18.period')}</th><th>{t('feat18.mode')}</th><th>{t('feat18.status')}</th>
        <th>{t('feat18.total')}</th><th>{t('feat18.actions')}</th>
      </tr></thead><tbody>
        {(d?.runs ?? []).map((r) => (
          <tr key={r.id}><td>{r.period_code}</td><td>{r.mode}</td><td>{r.status}</td>
            <td>{r.total_amount}</td>
            <td>{r.status === 'draft' && (
              <button type="button" className="btn" onClick={() => post.mutate(r.id)}>
                {r.mode === 'erp_feed' ? t('feat18.export') : t('feat18.post')}</button>)}</td></tr>))}
      </tbody></table>
    </section>
  );
}
