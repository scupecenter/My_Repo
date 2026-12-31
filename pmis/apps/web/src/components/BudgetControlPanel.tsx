import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '@/api/client';

interface PositionItem {
  group_key: string; budget: number; commitment: number;
  actual: number; forecast: number; remaining: number;
}
interface BudgetVersion {
  id: string; fiscal_year: number; name: string; status: string; total: number;
  lines: Array<Record<string, unknown>>;
}

/** FEAT-06 Finance hub: Budget, Commitments, Cash forecast, Budget transfer. */
export function BudgetControlPanel() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [groupBy, setGroupBy] = useState('period');
  const [importText, setImportText] = useState('');
  const budgets = useQuery({
    queryKey: ['finBudgets'], retry: false,
    queryFn: () => api.get<{ items: BudgetVersion[] }>('/finance/budgets'),
  });
  const position = useQuery({
    queryKey: ['finPosition', groupBy], retry: false,
    queryFn: () => api.get<{ items: PositionItem[]; ledger_actual_total: number }>(
      `/finance/position?group_by=${groupBy}`),
  });
  const forecast = useQuery({
    queryKey: ['finCashForecast'], retry: false,
    queryFn: () => api.get<{ items: Array<Record<string, unknown>> }>('/finance/cash-forecast'),
  });
  const invalidate = () => {
    void qc.invalidateQueries({ queryKey: ['finBudgets'] });
    void qc.invalidateQueries({ queryKey: ['finPosition'] });
    void qc.invalidateQueries({ queryKey: ['finCashForecast'] });
  };
  const act = useMutation({
    mutationFn: (v: { id: string; action: string }) =>
      api.post(`/finance/budgets/${v.id}/${v.action}`,
        { body: { reason: `${v.action} budget from Finance hub` } }),
    onSettled: invalidate,
  });
  const importLines = useMutation({
    mutationFn: (versionId: string) => api.post(`/finance/budgets/${versionId}/import`,
      { body: { text: importText, reason: 'Excel budget import from Finance hub' } }),
    onSettled: invalidate,
  });
  const draft = budgets.data?.items.find((v) => v.status === 'draft');
  return (
    <section className="card space-y-3 p-4" data-testid="feat06-budget-control">
      <h3 className="font-semibold">{t('feat06.title')}</h3>
      <p className="text-sm text-mute">{t('feat06.help')}</p>
      <div className="flex flex-wrap gap-2">
        <select className="input" value={groupBy} aria-label={t('feat06.group_by')}
          onChange={(e) => setGroupBy(e.target.value)}>
          <option value="period">{t('feat06.by_period')}</option>
          <option value="site">{t('feat06.by_site')}</option>
          <option value="project">{t('feat06.by_project')}</option>
          <option value="programme">{t('feat06.by_programme')}</option>
          <option value="cost_class">CAPEX / OPEX</option>
        </select>
      </div>
      <table className="w-full text-sm" data-testid="feat06-position">
        <thead><tr>
          <th>{t('feat06.group')}</th><th>{t('feat06.budget')}</th>
          <th>{t('feat06.commitment')}</th><th>{t('feat06.actual')}</th>
          <th>{t('feat06.forecast')}</th><th>{t('feat06.remaining')}</th>
        </tr></thead>
        <tbody>
          {(position.data?.items ?? []).map((i) => (
            <tr key={i.group_key}>
              <td>{i.group_key}</td><td>{i.budget}</td><td>{i.commitment}</td>
              <td>{i.actual}</td><td>{i.forecast}</td><td>{i.remaining}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <ul className="space-y-1">
        {(budgets.data?.items ?? []).map((v) => (
          <li key={v.id} className="flex flex-wrap items-center gap-2 text-sm">
            <span className="font-semibold">{v.name} {v.fiscal_year}</span>
            <span>{v.status} · {v.total}</span>
            {v.status === 'draft' &&
              <button type="button" className="btn" onClick={() => act.mutate({ id: v.id, action: 'submit' })}>{t('feat06.submit')}</button>}
            {v.status === 'submitted' &&
              <button type="button" className="btn" onClick={() => act.mutate({ id: v.id, action: 'approve' })}>{t('feat06.approve')}</button>}
          </li>
        ))}
      </ul>
      {draft && (
        <div className="space-y-2">
          <label className="text-sm">{t('feat06.import_help')}</label>
          <textarea className="input w-full" rows={4} value={importText}
            onChange={(e) => setImportText(e.target.value)}
            placeholder={'2026-01\tcapex\tcivil\t100000\tLYD'} data-testid="feat06-import" />
          <button type="button" className="btn" onClick={() => importLines.mutate(draft.id)}>
            {t('feat06.import')}
          </button>
        </div>
      )}
      <p className="text-sm text-mute" data-testid="feat06-forecast-count">
        {t('feat06.forecast_lines')}: {forecast.data?.items.length ?? 0}
      </p>
    </section>
  );
}
