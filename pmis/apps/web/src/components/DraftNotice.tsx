import { useTranslation } from 'react-i18next';

/** E6: the line shown where a kept draft is offered back (drawers and page-level forms; dialogs and inline panels carry their own). */
export function DraftNotice({ testid, onRestore, onDiscard }: { testid: string; onRestore: () => void; onDiscard: () => void }) {
  const { t } = useTranslation();
  return (
    <div role="status" className="flex flex-wrap items-center gap-2 rounded border border-line bg-card2 p-2 text-sm" data-testid={`${testid}-draft`}>
      <span className="me-auto">{t('ui.draft_found')}</span>
      <button type="button" className="btn px-2 py-1 text-xs" data-testid={`${testid}-draft-restore`} onClick={onRestore}>{t('ui.draft_restore')}</button>
      <button type="button" className="btn px-2 py-1 text-xs" data-testid={`${testid}-draft-discard`} onClick={onDiscard}>{t('ui.draft_discard')}</button>
    </div>
  );
}
