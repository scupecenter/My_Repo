import { useTranslation } from 'react-i18next';

/** A list the server cuts at a fixed size (the files and the links of a record, 500) says so, so it is never read as complete. Show it when the answer's `truncated` is true. */
export function CutListNote({ cut, shown, testid }: { cut: boolean | undefined; shown: number; testid: string }) {
  const { t } = useTranslation();
  if (!cut) return null;
  return <p role="status" className="mb-2 rounded border border-line bg-waitBg p-2 text-sm text-waitInk" data-testid={testid}>{t('cutList.note', { shown })}</p>;
}
