import { useTranslation } from 'react-i18next';
import { useSiteRollups } from '@/api/siteRollups';
import { na } from '@/lib/dashFormat';

/** F11 (migration 9534): the read-only rollup/lookup cards of the site page, computed from the site's register records
 *  (the catalogue is Settings > Dashboard > Site rollups). Hides itself when no card is set up or every card is filtered out. */
export function SiteRollups({ siteId }: { siteId: string }) {
  const { t, i18n } = useTranslation();
  const q = useSiteRollups(siteId);
  const entries = q.data?.entries ?? [];
  if (entries.length === 0) return null;
  return (
    <section className="space-y-2 rounded-md border border-line p-3" data-testid="site-rollups" aria-label={t('siteRollups.title')}>
      <h2 className="text-sm font-semibold">{t('siteRollups.title')}</h2>
      <div className="flex flex-wrap gap-2">
        {entries.map((e) => (
          <span key={e.key} className="card px-3 py-1.5 text-sm" data-testid={`site-rollup-${e.key}`}>
            {(i18n.language === 'ar' && e.label_ar) || e.label_en}{' '}
            <b className="tnum">{e.value ?? na()}</b>
          </span>
        ))}
      </div>
    </section>
  );
}
