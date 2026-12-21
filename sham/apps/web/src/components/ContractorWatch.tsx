import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useAllCompanyCompliance } from '@/api/companies';
import { useCompanyScoreRanking } from '@/api/companyScore';
import { useUiFeatures } from '@/api/uiFeatures';
import { buildWatchlist, watchCsv, WATCH_DEFAULTS } from '@/lib/contractorWatch';

/** GAP2-07: the companies that need attention, from the compliance and the score the screens already read. Read only; the CSV is made in the browser. */
export function ContractorWatch() {
  const { t } = useTranslation();
  const cfg = { ...WATCH_DEFAULTS, ...useUiFeatures().contractor_watch };
  const comp = useAllCompanyCompliance(cfg.enabled);
  const score = useCompanyScoreRanking();
  if (!cfg.enabled) return null;
  const rows = buildWatchlist(comp.data ?? [], (score.data?.items ?? []).map((s) => ({ party_id: s.party_id, name: s.name, total: s.total, flow: s.flow })), cfg);
  const csv = () => {
    const head = [t('contractorWatch.company'), t('contractorWatch.score'), t('contractorWatch.late'), t('contractorWatch.expired'), t('contractorWatch.expiring'), t('contractorWatch.missing'), t('contractorWatch.flags')];
    const url = URL.createObjectURL(new Blob([`\uFEFF${watchCsv(rows, head)}`], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a'); a.href = url; a.download = 'contractor-watchlist.csv'; a.click(); URL.revokeObjectURL(url);
  };
  return (
    <section className="card space-y-2 p-4" data-testid="contractor-watch">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="font-bold">{t('contractorWatch.title')}</h2>
        <button type="button" className="btn ms-auto" data-testid="cw-csv" disabled={!rows.length} onClick={csv}>{t('contractorWatch.csv')}</button>
      </div>
      <p className="text-sm text-mute">{t('contractorWatch.note', { score: cfg.min_score, late: cfg.min_late_tasks })}</p>
      {(comp.isLoading || score.isLoading) && <p className="text-sm text-mute" data-testid="cw-loading">{t('common.loading')}</p>}
      {!comp.isLoading && !score.isLoading && rows.length === 0 && <p className="text-sm" data-testid="cw-empty">{t('contractorWatch.none')}</p>}
      {rows.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <caption className="sr-only">{t('contractorWatch.title')}</caption>
            <thead><tr className="text-start text-mute"><th className="p-1 text-start">{t('contractorWatch.company')}</th><th className="p-1">{t('contractorWatch.score')}</th><th className="p-1">{t('contractorWatch.late')}</th><th className="p-1">{t('contractorWatch.expired')}</th><th className="p-1">{t('contractorWatch.expiring')}</th><th className="p-1">{t('contractorWatch.missing')}</th><th className="p-1 text-start">{t('contractorWatch.flags')}</th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.party_id} className="border-t border-line" data-testid={`cw-row-${r.party_id}`}>
                  <td className="p-1"><Link className="text-link" to={`/companies/${r.party_id}`}>{r.name}</Link></td>
                  <td className="p-1 text-center">{r.score ?? '—'}</td>
                  <td className="p-1 text-center">{r.lateTasks}</td>
                  <td className="p-1 text-center">{r.expired}</td>
                  <td className="p-1 text-center">{r.expiring}</td>
                  <td className="p-1 text-center">{r.missing}</td>
                  <td className="p-1">{r.flags.map((f) => <span key={f} className={`chip me-1 ${f === 'expired' ? 'bg-lateBg text-lateInk' : 'bg-waitBg text-waitInk'}`} data-testid={`cw-flag-${r.party_id}-${f}`}>{t(`contractorWatch.flag_${f}`)}</span>)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
