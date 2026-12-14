import { useTranslation } from 'react-i18next';

/**
 * PMI/PRINCE2 report context chip in the Ask contextual bar (topic 9):
 * on Report Center surfaces it names the exception/checkpoint context
 * Ask can answer about — sourced and proposal-only, never an approval.
 */
export function PmiReportAskChip({ pathname }: { pathname: string }) {
  const { i18n } = useTranslation();
  const ar = i18n.language === 'ar';
  if (!pathname.startsWith('/reports')) return null;
  return (
    <span className="chip bg-card2" data-testid="ask-pmi-report-context">
      {ar ? 'سياق تقارير الاستثناء ونقاط الفحص PMI/PRINCE2' : 'PMI/PRINCE2 exception & checkpoint context'}
    </span>
  );
}
