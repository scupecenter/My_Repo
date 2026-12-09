import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useAllCompanyCompliance } from '@/api/companies';
import { useCompanyScoreRanking } from '@/api/companyScore';
import { useUiFeatures } from '@/api/uiFeatures';
import { buildWatchlist, watchCsv, WATCH_DEFAULTS } from '@/lib/contractorWatch';
import { StandardTable, type StdCol } from '@/components/StandardTable';

/** GAP2-07: the companies that need attention, from the compliance and the score the screens already read. Read only; the CSV is made in the browser. */
export function ContractorWatch() {
  const { t } = useTranslation();
  const cfg = { ...WATCH_DEFAULTS, ...useUiFeatures().contractor_watch };
  const comp = useAllCompanyCompliance(cfg.enabled);
  const score = useCompanyScoreRanking();
  if (!cfg.enabled) return null;
  const rows = buildWatchlist(comp.data ?? [], (score.data?.items ?? []).map((s) => ({ party_id: s.party_id, name: s.name, total: s.total, flow: s.flow })), cfg);
  type WatchRow = (typeof rows)[number];
  const cols: StdCol<WatchRow>[] = [
    { id: 'company', label: t('contractorWatch.company'), w: 220, cell: (r) => <Link className="text-link" to={`/companies/${r.party_id}`}>{r.name}</Link>, text: (r) => r.name },
    { id: 'score', label: t('contractorWatch.score'), w: 80, cell: (r) => r.score ?? '—', text: (r) => String(r.score ?? '') },
    { id: 'late', label: t('contractorWatch.late'), w: 80, cell: (r) => r.lateTasks, text: (r) => String(r.lateTasks) },
    { id: 'expired', label: t('contractorWatch.expired'), w: 80, cell: (r) => r.expired, text: (r) => String(r.expired) },
    { id: 'expiring', label: t('contractorWatch.expiring'), w: 80, cell: (r) => r.expiring, text: (r) => String(r.expiring) },
    { id: 'missing', label: t('contractorWatch.missing'), w: 80, cell: (r) => r.missing, text: (r) => String(r.missing) },
    { id: 'flags', label: t('contractorWatch.flags'), w: 280, multi: true, cell: (r) => r.flags.map((f) => <span key={f} className={`chip me-1 ${f === 'expired' ? 'bg-lateBg text-lateInk' : 'bg-waitBg text-waitInk'}`} data-testid={`cw-flag-${r.party_id}-${f}`}>{t(`contractorWatch.flag_${f}`)}</span>), text: (r) => r.flags.map((f) => t(`contractorWatch.flag_${f}`)).join(' ') },
  ];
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
      {!comp.isLoading && !score.isLoading && (
        <StandardTable screen="contractor-watch" testid="cw" noun="items" cols={cols} rows={rows} rowId={(r) => String(r.party_id)}
          rowTestId={(r) => `cw-row-${r.party_id}`} empty={t('contractorWatch.none')} export={false} />
      )}
    </section>
  );
}
