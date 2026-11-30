import { useTranslation } from 'react-i18next';

/** Under a list read in pages: how many rows are shown (of the total when the server counts) and a button for the next page. Nothing when the whole list is shown. */
export function LoadMore({ list, testid = 'load-more' }: { list: { data?: unknown[]; total?: number; hasMore: boolean; loadMore: () => void; loadingMore: boolean }; testid?: string }) {
  const { t } = useTranslation();
  if (!list.hasMore) return null;
  const n = list.data?.length ?? 0;
  return (
    <div className="flex flex-wrap items-center justify-center gap-3 p-3 text-sm text-mute" data-testid={`${testid}-bar`}>
      <span data-testid={`${testid}-count`}>{list.total !== undefined ? t('loadMore.shown_of', { n, total: list.total }) : t('loadMore.shown_more', { n })}</span>
      <button className="btn" data-testid={testid} disabled={list.loadingMore} onClick={list.loadMore}>{t('loadMore.button')}</button>
    </div>
  );
}
