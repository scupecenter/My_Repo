import { useTranslation } from 'react-i18next';
import { usePmiReportAskContext } from '@/api/ask';

/**
 * PMI/PRINCE2 report context chip in the Ask contextual bar (topic 9):
 * on Report Center surfaces it names the exception/checkpoint context
 * Ask can answer about — sourced and proposal-only, never an approval.
 * When a report context input is supplied, the chip loads it through
 * POST /ask/pmi-report-context and shows the suggested questions count.
 */
export function PmiReportAskChip({ pathname, contextInput }: {
  pathname: string;
  contextInput?: Record<string, unknown>;
}) {
  const { i18n } = useTranslation();
  const ar = i18n.language === 'ar';
  const load = usePmiReportAskContext();
  if (!pathname.startsWith('/reports')) return null;
  return (
    <span className="chip bg-card2" data-testid="ask-pmi-report-context">
      {ar ? 'سياق تقارير الاستثناء ونقاط الفحص PMI/PRINCE2' : 'PMI/PRINCE2 exception & checkpoint context'}
      {contextInput && (
        <button type="button" className="btn btn-sm min-h-11" data-testid="ask-pmi-report-load"
          disabled={load.isPending} onClick={() => load.mutate(contextInput)}>
          {ar ? 'تحميل السياق' : 'Load context'}
        </button>
      )}
      {load.data && (
        <span data-testid="ask-pmi-report-questions">{load.data.suggested_questions.length}</span>
      )}
    </span>
  );
}
