import { useTranslation } from 'react-i18next';
import { useRecordAutomations } from '@/api/settings';
import { QueryFallback } from '@/components/States';
import { fmtDateTime } from '@/lib/time';

/** The Automations tab of a record (contract 0.15.8024): what the automation rules did for it and which enabled rules watch its register. Read only. */
export function RecordAutomationsPanel({ recordId }: { recordId: string }) {
  const { t, i18n } = useTranslation();
  const q = useRecordAutomations(recordId, true);
  const ar = i18n.language === 'ar';
  if (!q.data) return <div data-testid="ra-panel"><QueryFallback queries={[q]} testid="ra-loading" /></div>;
  const { fired, watching } = q.data;
  return (
    <div className="space-y-3" data-testid="ra-panel">
      <p className="text-xs text-mute">{t('automations.tab_note')}</p>
      <section>
        <h3 className="mb-1 font-semibold">{t('automations.fired')}</h3>
        {fired.length === 0 ? <p className="text-sm text-mute" data-testid="ra-fired-empty">{t('automations.tab_empty')}</p> : (
          <ul className="list-disc ps-4 text-sm">{fired.map((f) => (
            <li key={`${f.code}-${f.period_key}`} data-testid={`ra-fired-${f.code}`}>{ar ? f.label_ar : f.label_en} · {fmtDateTime(f.fired_at, i18n.language)}</li>
          ))}</ul>
        )}
      </section>
      <section>
        <h3 className="mb-1 font-semibold">{t('automations.watching')}</h3>
        {watching.length === 0 ? <p className="text-sm text-mute">{t('automations.tab_empty')}</p> : (
          <ul className="list-disc ps-4 text-sm">{watching.map((w) => (
            <li key={w.code} data-testid={`ra-watch-${w.code}`}>{ar ? w.label_ar : w.label_en} · {t(`automations.t_${w.trigger_kind}`)}</li>
          ))}</ul>
        )}
      </section>
    </div>
  );
}
