import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '@/api/client';
import { errText } from '@/components/FormDialog';
import { FixedAssetsSettings } from '@/components/FixedAssetsSettings';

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
    queryFn: () => api.get<FaJson>('/finance-hub/budget?view=fixed-assets') });
  const run = useMutation({
    mutationFn: () => api.post('/pmo-finance/ledger/entries',
      { body: { fixed_assets_action: 'depreciation_run',
        period_code: period, reason } }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['feat18Assets'] }),
  });
  const post = useMutation({
    mutationFn: (id: string) => api.post('/pmo-finance/ledger/entries',
      { body: { fixed_assets_action: 'depreciation_run_post', id,
        status: 'posted', reason: reason || 'Post depreciation run' } }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['feat18Assets'] }),
  });
  const d = data.data;
  return (
    <section className="card space-y-3 p-4" data-testid="feat18-fixed-assets">
      <h3 className="font-semibold">{t('feat18.title')}</h3>
      <p className="text-sm text-mute">{t('feat18.help')}</p>
      <FixedAssetsSettings />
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
      <div className="grid grid-cols-5 gap-2 text-sm font-semibold" aria-label={t('feat18.title')}>
        <span>{t('feat18.asset')}</span><span>{t('feat18.cost')}</span><span>{t('feat18.accumulated')}</span>
        <span>{t('feat18.nbv')}</span><span>{t('feat18.status')}</span></div>
      <ul className="text-sm">{(d?.capitalisations ?? []).map((c) => (
        <li key={c.id} className="grid grid-cols-5 gap-2 border-t border-line">
          <span>{c.asset_id.slice(0, 8)}</span><span>{c.cost} {c.currency}</span>
          <span>{c.accumulated_depreciation}</span><span>{c.net_book_value}</span><span>{c.status}</span></li>))}
      </ul>
      <div className="grid grid-cols-5 gap-2 text-sm font-semibold" aria-label={t('feat18.run')}>
        <span>{t('feat18.period')}</span><span>{t('feat18.mode')}</span><span>{t('feat18.status')}</span>
        <span>{t('feat18.total')}</span><span>{t('feat18.actions')}</span></div>
      <ul className="text-sm">{(d?.runs ?? []).map((r) => (
        <li key={r.id} className="grid grid-cols-5 gap-2 border-t border-line">
          <span>{r.period_code}</span><span>{r.mode}</span><span>{r.status}</span>
          <span>{r.total_amount}</span>
          <span>{r.status === 'draft' && (
            <button type="button" className="btn" onClick={() => post.mutate(r.id)}>
              {r.mode === 'erp_feed' ? t('feat18.export') : t('feat18.post')}</button>)}</span></li>))}
      </ul>
    </section>
  );
}
