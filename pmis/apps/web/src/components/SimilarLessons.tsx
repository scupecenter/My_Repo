import { useTranslation } from 'react-i18next';
import { ApiError } from '@/api/client';
import { useSimilarLessons } from '@/api/p4c';

/**
 * GR-10: the lessons learned on this site and on sites of the same site type or with the same contractor, the lessons of this site first, shown beside the stages of a site. Read only; the list comes from the
 * Lessons Learned register under the caller's own view right (a person without it sees nothing). Nothing is stored.
 */
export function SimilarLessons({ siteId }: { siteId: string }) {
  const { t } = useTranslation();
  const q = useSimilarLessons(siteId);
  if (q.isLoading) return null;
  if (q.error instanceof ApiError && q.error.status === 403) return null;
  if (q.isError) return <p role="alert" className="text-lateInk" data-testid="similar-lessons-error">{t('site.lessons_failed')}</p>;
  const items = q.data?.items ?? [];
  if (items.length === 0) return null;
  return (
    <section className="card space-y-2 p-3" data-testid="similar-lessons">
      <h3 className="font-semibold">{t('site.lessons_title')}</h3>
      <p className="text-sm text-mute">{t('site.lessons_hint')}</p>
      <ul className="space-y-2 text-sm">
        {items.map((l) => (
          <li key={l.entity_id} className="space-y-0.5" data-testid={`similar-lesson-${l.entity_id}`}>
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-semibold">{l.title}</span>
              {l.category && <span className="chip">{l.category}</span>}
              <span className="chip">{l.same_site ? t('site.lessons_this_site') : l.reason === 'contractor' ? t('site.lessons_contractor', { site: l.site_code }) : l.site_code}</span>
            </div>
            {l.lesson && <p>{l.lesson}</p>}
            {l.recommendation && <p className="text-mute">{t('site.lessons_recommendation')}: {l.recommendation}</p>}
            {l.applied_to && <p className="text-mute">{t('site.lessons_applied', { value: l.applied_to })}</p>}
          </li>
        ))}
      </ul>
    </section>
  );
}
