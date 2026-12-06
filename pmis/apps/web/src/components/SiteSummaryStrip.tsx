import { useTranslation } from 'react-i18next';
import type { components } from '@/api/schema';
import { AnimatedMsg } from '@/components/AnimatedNumber';
import { summarizePipeline } from '@/lib/siteSummary';

type SiteDetail = components['schemas']['SiteDetail'];

/** Site Master summary header: where the site stands at a glance. Reads only what the site endpoint already returned for this user. */
export function SiteSummaryStrip({ site }: { site: SiteDetail }) {
  const { t, i18n } = useTranslation();
  const sum = summarizePipeline(site.pipeline);
  if (!sum.total) return null;
  const nm = (n: { name_en: string; name_ar?: string | null }) => (i18n.language === 'ar' && n.name_ar) || n.name_en;
  const c = site.counts ?? {};
  return (
    <section className="my-3 flex flex-wrap gap-2 text-sm" data-testid="site-summary" aria-label={t('siteSummary.title')}>
      <span className="chip border border-line" data-testid="site-summary-progress"><AnimatedMsg i18nKey="siteSummary.progress" k="site-summary-progress" values={{ done: sum.done, total: sum.total }} /></span>
      {sum.current && <span className="chip border border-line" data-testid="site-summary-current">{t('siteSummary.current')}: {nm(sum.current)}</span>}
      {sum.late.length > 0 && <span className="chip bg-lateBg text-lateInk" data-testid="site-summary-late"><AnimatedMsg i18nKey="siteSummary.late" k="site-summary-late" values={{ n: sum.late.length }} /></span>}
      {sum.nextPlanned && <span className="chip border border-line" data-testid="site-summary-next">{t('siteSummary.next')}: {nm(sum.nextPlanned.node)} · <span className="tnum" dir="ltr">{sum.nextPlanned.date}</span></span>}
      {(c.open_snags ?? 0) > 0 && <span className="chip bg-waitBg text-waitInk" data-testid="site-summary-snags"><AnimatedMsg i18nKey="siteSummary.snags" k="site-summary-snags" values={{ n: c.open_snags ?? 0 }} /></span>}
      {(c.open_issues ?? 0) > 0 && <span className="chip bg-waitBg text-waitInk" data-testid="site-summary-issues"><AnimatedMsg i18nKey="siteSummary.issues" k="site-summary-issues" values={{ n: c.open_issues ?? 0 }} /></span>}
      {(c.documents_missing ?? 0) > 0 && <span className="chip bg-waitBg text-waitInk" data-testid="site-summary-docs"><AnimatedMsg i18nKey="siteSummary.docs" k="site-summary-docs" values={{ n: c.documents_missing ?? 0 }} /></span>}
    </section>
  );
}
