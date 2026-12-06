import { TriangleAlert } from 'lucide-react';
import { useTranslation } from 'react-i18next';

/** SC-1: the open work of a site, shown while a Cancellation is opened for approval or submitted. Display only: nothing is blocked and nothing is unlinked here. */
export type CancelImpact = {
  open_tasks: number;
  open_snags: number;
  registers: { register_key: string; name_en: string; name_ar?: string | null; count: number }[];
};

export function SiteCancelImpact({ impact, siteCode }: { impact: CancelImpact | undefined; siteCode?: string }) {
  const { t, i18n } = useTranslation();
  if (!impact) return null;
  const rows = impact.registers.filter((r) => r.count > 0);
  const total = impact.open_tasks + impact.open_snags + rows.reduce((n, r) => n + r.count, 0);
  return (
    <section className="rounded-md border border-line bg-waitBg p-3 text-sm text-waitInk" data-testid="cancel-impact" aria-label={t('cancelImpact.title')}>
      <h3 className="flex items-center gap-1 font-semibold"><TriangleAlert size={14} aria-hidden />{t('cancelImpact.title')}</h3>
      <p className="mt-1">{siteCode ? t('cancelImpact.lead_site', { code: siteCode }) : t('cancelImpact.lead')}</p>
      {total === 0 ? (
        <p className="mt-1" data-testid="cancel-impact-empty">{t('cancelImpact.none')}</p>
      ) : (
        <ul className="mt-1 space-y-0.5" data-testid="cancel-impact-list">
          <li data-testid="cancel-impact-tasks"><b className="tnum">{impact.open_tasks}</b> {t('cancelImpact.tasks')}</li>
          <li data-testid="cancel-impact-snags"><b className="tnum">{impact.open_snags}</b> {t('cancelImpact.issues')}</li>
          {rows.map((r) => (
            <li key={r.register_key} data-testid={`cancel-impact-reg-${r.register_key}`}><b className="tnum">{r.count}</b> {(i18n.language === 'ar' && r.name_ar) || r.name_en}</li>
          ))}
        </ul>
      )}
      <p className="mt-1 text-xs">{t('cancelImpact.note')}</p>
    </section>
  );
}
