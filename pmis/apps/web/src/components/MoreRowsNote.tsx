import { useTranslation } from 'react-i18next';

/** A list reads one page from the server. When the server says there is more (next_cursor), say so, so a long list is never read as complete; narrowing the search shows the rest. */
export function MoreRowsNote({ more, shown, testid }: { more: boolean; shown: number; testid: string }) {
  const { t } = useTranslation();
  if (!more) return null;
  return <p className="mb-2 rounded border border-line bg-waitBg p-2 text-sm text-waitInk" role="status" data-testid={testid}>{t('wh.more_rows', { shown })}</p>;
}
