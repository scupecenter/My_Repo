import { useTranslation } from 'react-i18next';
import { EmptyState, QueryFallback } from '@/components/States';
import { Link } from 'react-router-dom';
import { ApiError } from '@/api/client';
import { useContractorPerformance } from '@/api/settings';
import type { ContractorPerformanceRow } from '@/api/types';
import { StandardTable, type StdCol } from '@/components/StandardTable';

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
  const note = (r: ContractorPerformanceRow) => t('contractorPerf.open_note', { open: r.issues_open, total: r.issues_total });
  const showAcc = !!q.data?.items.some((r) => r.acceptance);
  const cols: StdCol<ContractorPerformanceRow>[] = [
    { id: 'contractor', label: t('contractorPerf.contractor'), w: 200, pinned: true, cell: (r) => <Link className="font-semibold underline" to={`/companies/${r.party_id}`}>{r.name}</Link>, text: (r) => r.name },
    { id: 'overall', label: t('contractorPerf.overall'), w: 150, cell: (r) => <Chip level={r.level} label={t(`contractorPerf.level_${r.level}`)} testid={`perf-level-${r.name}`} />, text: (r) => t(`contractorPerf.level_${r.level}`) },
    { id: 'delay', label: t('contractorPerf.delay_days'), w: 150, multi: true, cell: (r) => <>{r.delay_days}<span className="block text-xs text-mute">{note(r)}</span></>, text: (r) => `${r.delay_days} ${note(r)}` },
    { id: 'overdue', label: t('contractorPerf.overdue'), w: 190, multi: true, cell: (r) => <><Chip level={r.snags.overdue_level} label={pctText(r.snags.overdue_pct)} /><span className="block text-xs text-mute">{t('contractorPerf.open_note', { open: r.snags.open, total: r.snags.total })}</span></>, text: (r) => pctText(r.snags.overdue_pct) },
    { id: 'returned', label: t('contractorPerf.returned'), w: 160, cell: (r) => <Chip level={r.snags.returned_level} label={pctText(r.snags.returned_pct)} />, text: (r) => pctText(r.snags.returned_pct) },
    { id: 'quality', label: t('contractorPerf.quality'), w: 170, multi: true, cell: (r) => <><Chip level={r.quality.fail_level} label={pctText(r.quality.fail_pct)} /><span className="block text-xs text-mute">{r.quality.failed} / {r.quality.total}</span></>, text: (r) => `${pctText(r.quality.fail_pct)} ${r.quality.failed}/${r.quality.total}` },
    ...(showAcc ? [{ id: 'first_pass', label: t('contractorPerf.first_pass'), w: 170, multi: true, cell: (r: ContractorPerformanceRow) => (r.acceptance ? <span data-testid={`perf-first-pass-${r.name}`}><Chip level={r.acceptance.first_pass_level} label={pctText(r.acceptance.first_pass_pct)} /><span className="block text-xs text-mute">{r.acceptance.passed} / {r.acceptance.total}</span></span> : <span data-testid={`perf-first-pass-${r.name}`}>—</span>), text: (r: ContractorPerformanceRow) => (r.acceptance ? pctText(r.acceptance.first_pass_pct) : '') } satisfies StdCol<ContractorPerformanceRow>] : []),
    { id: 'orders', label: t('contractorPerf.orders'), w: 100, cell: (r) => `${r.orders.open} / ${r.orders.total}`, text: (r) => `${r.orders.open}/${r.orders.total}` },
    { id: 'contract', label: t('contractorPerf.contract'), w: 180, cell: (r) => <Chip level={r.contract.level} label={days(r.contract)} />, text: (r) => days(r.contract) },
  ];
  return (
    <section className="card space-y-2 p-4" data-testid="cr-performance">
      <h2 className="font-bold">{t('contractorPerf.title')}</h2>
      <p className="text-sm text-mute">{t('contractorPerf.note')}</p>
      {!q.data && <QueryFallback queries={[q]} testid="cr-perf-loading" />}
      {q.data && !q.data.items.length && <EmptyState testid="cr-perf-empty" title={t('contractorPerf.none')} hint={t('contractorPerf.none_hint')} />}
      {!!q.data?.items.length && (
        <StandardTable<ContractorPerformanceRow> screen="contractor-performance" testid="cr-perf" cols={cols} rows={q.data.items} rowId={(r) => r.party_id} rowTestId={(r) => `perf-${r.name}`} exportName="contractor-performance" noun="items" />
      )}
    </section>
  );
}
