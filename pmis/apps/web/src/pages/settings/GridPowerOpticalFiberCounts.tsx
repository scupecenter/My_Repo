import { useTranslation } from 'react-i18next';
import { useGridPowerOpticalFiberCounts } from '@/api/settings';
import { QueryFallback } from '@/components/States';

type StateRow = { state: string; count: number };

function States({ rows, empty }: { rows: StateRow[]; empty: string }) {
  if (rows.length === 0) return <p className="text-sm text-mute">{empty}</p>;
  return (
    <ul className="text-sm">
      {rows.map((r) => <li key={r.state} className="flex justify-between gap-6"><span>{r.state}</span><span className="tabular-nums font-semibold">{r.count}</span></li>)}
    </ul>
  );
}

function Stat({ label, value, testid }: { label: string; value: number; testid: string }) {
  return <div className="flex justify-between gap-6 text-sm"><span>{label}</span><span className="tabular-nums font-semibold" data-testid={testid}>{value}</span></div>;
}

/**
 * Settings > Data > Grid power / Optical fiber counts (contract 0.15.84). Read only: the numbers of the Grid power, Optical fiber and Procurement records (latest version of each record)
 * that a System Admin needs to see before any move of Grid power or Optical fiber data. The screen has no button that changes data.
 */
export function GridPowerOpticalFiberCounts() {
  const { t } = useTranslation();
  const q = useGridPowerOpticalFiberCounts();
  const d = q.data;
  if (!d) return <section className="card p-4" data-testid="page-grid-power-optical-fiber-counts"><QueryFallback queries={[q]} testid="ghc-loading" /></section>;
  const empty = t('gridPowerOpticalFiberCounts.empty');
  return (
    <section className="card space-y-4 p-4" data-testid="page-grid-power-optical-fiber-counts">
      <h2 className="font-bold">{t('gridPowerOpticalFiberCounts.title')}</h2>
      <p className="text-sm text-mute">{t('gridPowerOpticalFiberCounts.note')}</p>
      <p className="text-xs text-mute">{t('gridPowerOpticalFiberCounts.as_of')}: {new Date(d.as_of).toLocaleString()}</p>
      <div className="grid gap-4 md:grid-cols-3">
        <div className="space-y-1">
          <h3 className="font-semibold">{t('gridPowerOpticalFiberCounts.grid_power')}</h3>
          <Stat label={t('gridPowerOpticalFiberCounts.total')} value={d.grid_power.total} testid="ghc-grid-power-total" />
          <Stat label={t('gridPowerOpticalFiberCounts.with_pr_no')} value={d.grid_power.with_pr_no} testid="ghc-grid-power-pr" />
          <Stat label={t('gridPowerOpticalFiberCounts.with_request_date')} value={d.grid_power.with_request_date} testid="ghc-grid-power-date" />
          <p className="pt-1 text-xs font-semibold text-mute">{t('gridPowerOpticalFiberCounts.by_state')}</p>
          <States rows={d.grid_power.by_state} empty={empty} />
        </div>
        <div className="space-y-1">
          <h3 className="font-semibold">{t('gridPowerOpticalFiberCounts.optical_fiber')}</h3>
          <Stat label={t('gridPowerOpticalFiberCounts.total')} value={d.optical_fiber.total} testid="ghc-optical-fiber-total" />
          <Stat label={t('gridPowerOpticalFiberCounts.linked')} value={d.optical_fiber.linked_to_procurement} testid="ghc-optical-fiber-linked" />
          <Stat label={t('gridPowerOpticalFiberCounts.not_linked')} value={d.optical_fiber.not_linked} testid="ghc-optical-fiber-notlinked" />
          <p className="pt-1 text-xs font-semibold text-mute">{t('gridPowerOpticalFiberCounts.by_state')}</p>
          <States rows={d.optical_fiber.by_state} empty={empty} />
        </div>
        <div className="space-y-1">
          <h3 className="font-semibold">{t('gridPowerOpticalFiberCounts.sites')}</h3>
          <Stat label={t('gridPowerOpticalFiberCounts.sites_grid_power')} value={d.sites.with_grid_power_scope} testid="ghc-sites-grid-power" />
          <Stat label={t('gridPowerOpticalFiberCounts.sites_optical_fiber')} value={d.sites.with_optical_fiber_scope} testid="ghc-sites-optical-fiber" />
        </div>
      </div>
      <div>
        <h3 className="mb-1 font-semibold">{t('gridPowerOpticalFiberCounts.procurement')} ({d.procurement.total})</h3>
        {d.procurement.by_scope_state.length === 0 ? <p className="text-sm text-mute">{empty}</p> : (
          <table className="w-full max-w-md text-sm" data-testid="ghc-procurement">
            <caption className="sr-only">{t('gridPowerOpticalFiberCounts.procurement')}</caption>
            <thead><tr className="text-start text-mute"><th className="text-start">{t('gridPowerOpticalFiberCounts.scope')}</th><th className="text-start">{t('gridPowerOpticalFiberCounts.state')}</th><th className="text-end">{t('gridPowerOpticalFiberCounts.count')}</th></tr></thead>
            <tbody>
              {d.procurement.by_scope_state.map((r) => <tr key={`${r.scope ?? ''}|${r.state}`}><td>{r.scope ?? t('gridPowerOpticalFiberCounts.no_scope')}</td><td>{r.state}</td><td className="text-end tabular-nums">{r.count}</td></tr>)}
            </tbody>
          </table>
        )}
      </div>
    </section>
  );
}
