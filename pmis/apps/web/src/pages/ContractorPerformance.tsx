import { useTranslation } from 'react-i18next';
import { EmptyState, QueryFallback } from '@/components/States';
import { Link } from 'react-router-dom';
import { ApiError } from '@/api/client';
import { useContractorPerformance } from '@/api/settings';
import { StandardTable, type StdCol } from '@/components/StandardTable';
import type { ContractorPerformanceRow } from '@/api/types';

type Level = ContractorPerformanceRow['level'];
const TONE: Record<Level, string> = { ok: 'bg-card2', amber: 'bg-lateBg text-lateInk', red: 'bg-lateBg text-lateInk font-bold', insufficient: 'bg-card2 text-mute' };

export function Chip({ level, label, testid }: { level: Level; label: string; testid?: string }) {
  const { t } = useTranslation();
  return <span className={`chip ${TONE[level]}`} data-testid={testid} data-level={level}>{label} <span className="text-xs">({t(`contractorPerf.level_${level}`)})</span></span>;
}

export const pctText = (p: number | null | undefined) => (p === null || p === undefined ? '—' : `${p}%`);

/** Contractor performance, read only (contract 0.15.89): a section of the Contractors reports; a caller who may not read it sees nothing. */
export function ContractorPerformance() {
  const { t } = useTranslation();
  const q = useContractorPerformance();
  if (q.error instanceof ApiError && q.error.status === 403) return null;
  const days = (c: ContractorPerformanceRow['contract']) =>
    c.days_left === null ? t('contractorPerf.no_contract') : c.days_left < 0 ? t('contractorPerf.expired', { n: -c.days_left }) : t('contractorPerf.days_left', { n: c.days_left });
  const note = (open: number, total: number) => t('contractorPerf.open_note', { open, total });
  const cols: StdCol<ContractorPerformanceRow>[] = [
    { id: 'contractor', label: t('contractorPerf.contractor'), w: 200, pinned: true, card: 'title', text: (r) => r.name, cell: (r) => <Link className="font-semibold underline" to="/companies">{r.name}</Link> },
    { id: 'overall', label: t('contractorPerf.overall'), w: 150, card: 'status', text: (r) => t(`contractorPerf.level_${r.level}`), cell: (r) => <Chip level={r.level} label={t(`contractorPerf.level_${r.level}`)} testid={`perf-level-${r.name}`} /> },
    { id: 'delay', label: t('contractorPerf.delay_days'), w: 150, multi: true, card: 'line', num: (r) => r.delay_days, text: (r) => `${r.delay_days} ${note(r.issues_open, r.issues_total)}`, cell: (r) => <>{r.delay_days}<span className="block text-xs text-mute">{note(r.issues_open, r.issues_total)}</span></> },
    { id: 'overdue', label: t('contractorPerf.overdue'), w: 170, multi: true, text: (r) => `${pctText(r.snags.overdue_pct)} ${note(r.snags.open, r.snags.total)}`, cell: (r) => <><Chip level={r.snags.overdue_level} label={pctText(r.snags.overdue_pct)} /><span className="block text-xs text-mute">{note(r.snags.open, r.snags.total)}</span></> },
    { id: 'returned', label: t('contractorPerf.returned'), w: 150, text: (r) => pctText(r.snags.returned_pct), cell: (r) => <Chip level={r.snags.returned_level} label={pctText(r.snags.returned_pct)} /> },
    { id: 'quality', label: t('contractorPerf.quality'), w: 170, multi: true, text: (r) => `${pctText(r.quality.fail_pct)} ${r.quality.failed} / ${r.quality.total}`, cell: (r) => <><Chip level={r.quality.fail_level} label={pctText(r.quality.fail_pct)} /><span className="block text-xs text-mute">{r.quality.failed} / {r.quality.total}</span></> },
    { id: 'orders', label: t('contractorPerf.orders'), w: 100, card: 'line', text: (r) => `${r.orders.open} / ${r.orders.total}`, cell: (r) => `${r.orders.open} / ${r.orders.total}` },
    { id: 'contract', label: t('contractorPerf.contract'), w: 170, text: (r) => days(r.contract), cell: (r) => <Chip level={r.contract.level} label={days(r.contract)} /> },
  ];
  return (
    <section className="card space-y-2 p-4" data-testid="cr-performance">
      <h2 className="font-bold">{t('contractorPerf.title')}</h2>
      <p className="text-sm text-mute">{t('contractorPerf.note')}</p>
      {!q.data && <QueryFallback queries={[q]} testid="cr-perf-loading" />}
      {q.data && !q.data.items.length && <EmptyState testid="cr-perf-empty" title={t('contractorPerf.none')} hint={t('contractorPerf.none_hint')} />}
      {!!q.data?.items.length && (
<<<<<<< HEAD
        <StandardTable<ContractorPerformanceRow> screen="contractor-performance" testid="cperf-table" cols={cols} rows={q.data.items} rowId={(r) => r.party_id} rowTestId={(r) => `perf-${r.name}`} noun="items" exportName="contractor-performance" />
=======
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-mute"><tr>
              <th className="p-2 text-start">{t('contractorPerf.contractor')}</th><th className="p-2 text-start">{t('contractorPerf.overall')}</th>
              <th className="p-2 text-start">{t('contractorPerf.delay_days')}</th><th className="p-2 text-start">{t('contractorPerf.overdue')}</th>
              <th className="p-2 text-start">{t('contractorPerf.returned')}</th><th className="p-2 text-start">{t('contractorPerf.quality')}</th>
              <th className="p-2 text-start">{t('contractorPerf.orders')}</th><th className="p-2 text-start">{t('contractorPerf.contract')}</th>
            </tr></thead>
            <tbody>
              {q.data.items.map((r) => (
                <tr key={r.party_id} className="border-t border-line align-top" data-testid={`perf-${r.name}`}>
                  <td className="p-2 font-semibold"><Link className="underline" to={`/companies/${r.party_id}`}>{r.name}</Link></td>
                  <td className="p-2"><Chip level={r.level} label={t(`contractorPerf.level_${r.level}`)} testid={`perf-level-${r.name}`} /></td>
                  <td className="p-2">{r.delay_days}<span className="block text-xs text-mute">{t('contractorPerf.open_note', { open: r.issues_open, total: r.issues_total })}</span></td>
                  <td className="p-2"><Chip level={r.snags.overdue_level} label={pctText(r.snags.overdue_pct)} /><span className="block text-xs text-mute">{t('contractorPerf.open_note', { open: r.snags.open, total: r.snags.total })}</span></td>
                  <td className="p-2"><Chip level={r.snags.returned_level} label={pctText(r.snags.returned_pct)} /></td>
                  <td className="p-2"><Chip level={r.quality.fail_level} label={pctText(r.quality.fail_pct)} /><span className="block text-xs text-mute">{r.quality.failed} / {r.quality.total}</span></td>
                  <td className="p-2">{r.orders.open} / {r.orders.total}</td>
                  <td className="p-2"><Chip level={r.contract.level} label={days(r.contract)} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
>>>>>>> origin/main
      )}
    </section>
  );
}
