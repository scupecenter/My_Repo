import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { FACTORS, type CompanyScore } from '@/api/companyScore';
import { PrintButton, PrintSheet } from '@/components/PrintSheet';
import { avgTotal, bestFirst } from '@/lib/companyScoreGroups';

/**
 * K6, the company score report on the shared A4 layout (PrintSheet, Report Center item 1). The screen keeps the interactive ranking; on paper only this
 * landscape table shows: every company of the chosen tab with its total and the eight factor values, grouped by company type (average and count per
 * group), with the manual adjustment and the late work beside it. The filter line states the type tab and the date the score was computed for.
 * No new data: the rows are the ranking the screen already loaded.
 */
export function CompanyScoreReport({ items, typeOf, type, trade = '', asOf, children }: { items: CompanyScore[]; typeOf: (id: string) => string; type: string; trade?: string; asOf?: string; children: ReactNode }) {
  const { t } = useTranslation();
  const typeName = (x: string) => t(`dash.delay.type.${x}`, { defaultValue: x });
  const groups = [...new Set(items.map((i) => typeOf(i.party_id)))].sort((a, b) => a.localeCompare(b));
  const filters = [`${t('companyScore.by_type')}: ${type ? typeName(type) : t('companyScore.type_all')}`, ...(trade ? [`${t('companyScore.by_trade')}: ${trade}`] : []), ...(asOf ? [`${t('companyScore.report_asof')}: ${asOf}`] : [])];
  return (
    <PrintSheet title={t('companyScore.report_title')} filters={filters} orientation="landscape" testId="score-print">
      <div className="print:hidden">{children}<div className="mt-2"><PrintButton testId="score-print-button" /></div></div>
      <div className="print-only" data-testid="score-print-body">
        {groups.map((g) => {
          const rows = bestFirst(items.filter((i) => typeOf(i.party_id) === g));
          return (
            <section key={g} className="mb-4" data-testid={`score-print-group-${g}`}>
              <h2 className="font-bold">{typeName(g)} <span className="font-normal">({t('companyScore.report_count', { count: rows.length })}, {t('companyScore.avg')} {avgTotal(rows) ?? '-'})</span></h2>
              <table>
                <thead><tr>
                  <th>#</th><th>{t('companyScore.company')}</th><th>{t('companyScore.total')}</th>
                  {FACTORS.map((f) => <th key={f}>{t(`companyScore.f_${f}`)}</th>)}
                  <th>{t('companyScore.report_late')}</th><th>{t('companyScore.manual')}</th>
                </tr></thead>
                <tbody>
                  {rows.map((s, i) => (
                    <tr key={s.party_id} data-testid={`score-print-row-${s.name}`}>
                      <td>{i + 1}</td><td>{s.name}</td><td>{s.total ?? t('companyScore.no_data')}</td>
                      {FACTORS.map((f) => <td key={f}>{s.factors.find((x) => x.factor === f)?.value ?? '-'}</td>)}
                      <td>{s.flow.late_tasks} / {s.flow.late_days}</td>
                      <td>{s.manual && s.adjustment ? `${s.adjustment.points > 0 ? '+' : ''}${s.adjustment.points}: ${s.adjustment.reason}` : ''}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          );
        })}
        {!items.length && <p>{t('companyScore.none')}</p>}
      </div>
    </PrintSheet>
  );
}
