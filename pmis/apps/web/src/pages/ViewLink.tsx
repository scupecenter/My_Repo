import { Navigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useSavedView } from '@/api/views';
import { viewLanding } from '@/lib/viewLink';

/**
 * LNK-4-CRIT: `/views/<id>` — the shareable link of a saved view. The server
 * decides whether the caller may read the view (owner, or shared with them and
 * allowed on its screen); anyone else gets the same "not available" answer as
 * for a view that does not exist, and no filter ever reaches them.
 */
export function ViewLink() {
  const { t } = useTranslation();
  const { id = '' } = useParams();
  const q = useSavedView(id);
  if (q.isPending) return <p className="p-6 text-sm text-mute" data-testid="view-link-opening">{t('savedViews.link_opening')}</p>;
  const view = q.data;
  if (q.isError || !view || !view.is_active) {
    return <p className="p-6 text-sm" role="alert" data-testid="view-link-unavailable">{t('savedViews.link_unavailable')}</p>;
  }
  const landing = viewLanding(view.screen_key, view.id);
  if (!landing) {
    return <p className="p-6 text-sm" role="alert" data-testid="view-link-screen-unknown">{t('savedViews.link_screen_unknown', { name: view.name })}</p>;
  }
  return <Navigate to={landing} replace />;
}
