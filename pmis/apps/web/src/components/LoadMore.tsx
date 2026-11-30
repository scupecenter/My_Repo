import { useTranslation } from 'react-i18next';

/** Under a list read in pages: how many rows are shown (of the total when the server counts) and, while more pages remain, a button for the next one. The count stays once the last page is in; only the button and its error go. */
export function LoadMore({ list, testid = 'load-more' }: { list: { data?: unknown[]; total?: number; hasMore: boolean; loadMore: () => void; loadingMore: boolean; loadError?: boolean }; testid?: string }) {
  const { t } = useTranslation();
  const n = list.data?.length ?? 0;
  if (!list.hasMore && n === 0) return null;
  return (
    <div className="flex flex-wrap items-center justify-center gap-3 p-3 text-sm text-mute" data-testid={`${testid}-bar`}>
      <span data-testid={`${testid}-count`}>{list.total !== undefined ? t('loadMore.shown_of', { n, total: list.total }) : list.hasMore ? t('loadMore.shown_more', { n }) : t('loadMore.shown_all', { n })}</span>
      {list.hasMore && list.loadError && <span role="alert" className="text-lateInk" data-testid={`${testid}-error`}>{t('loadMore.failed')}</span>}
      {list.hasMore && <button className="btn" data-testid={testid} disabled={list.loadingMore} aria-busy={list.loadingMore || undefined} onClick={list.loadMore}>{list.loadingMore ? t('common.loading') : list.loadError ? t('loadMore.retry') : t('loadMore.button')}</button>}
    </div>
  );
}
