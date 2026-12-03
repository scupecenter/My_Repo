import { useTranslation } from 'react-i18next';

/** A list is read page by page. When the server has more rows, say how many are shown and offer "Load more", so a long list is never read as complete. */
export function MoreRowsNote({ more, shown, testid, onMore, busy }: { more: boolean; shown: number; testid: string; onMore?: () => void; busy?: boolean }) {
  const { t } = useTranslation();
  if (!more) return null;
  return (
    <div className="mb-2 flex flex-wrap items-center gap-2 rounded border border-line bg-waitBg p-2 text-sm text-waitInk" role="status" data-testid={testid}>
      <span>{t('wh.more_rows', { shown })}</span>
      {onMore && <button type="button" className="btn" data-testid={`${testid}-load`} disabled={busy} onClick={onMore}>{t('wh.load_more')}</button>}
    </div>
  );
}
