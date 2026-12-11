import { useState } from 'react';
import { useTranslation } from 'react-i18next';

/**
 * The one conflict dialog for every edit screen (contract 0.15.10463): the record changed since it was read. The draft is
 * kept — the writer reloads the current copy or merges by hand, and never overwrites silently.
 */
export function VersionConflictDialog({ current, draft, testid, onReload, onKeepDraft }: {
  current: string;
  draft: string;
  testid: string;
  onReload: () => void;
  onKeepDraft: () => void;
}) {
  const { t } = useTranslation();
  const [view, setView] = useState<'current' | 'draft'>('current');
  return (
    <div className="rounded border border-line p-3" data-testid={testid} role="alertdialog" aria-label={t('optimistic_locking.conflict_title')}>
      <h3 className="mb-2 text-sm font-semibold">{t('optimistic_locking.conflict_title')}</h3>
      <p className="mb-2 text-sm text-mute">{t('optimistic_locking.conflict_note')}</p>
      <div className="mb-2 flex gap-2">
        <button className="btn" data-testid={`${testid}-show-current`} onClick={() => setView('current')}>{t('optimistic_locking.show_current')}</button>
        <button className="btn" data-testid={`${testid}-show-draft`} onClick={() => setView('draft')}>{t('optimistic_locking.show_draft')}</button>
      </div>
      <pre className="mb-2 max-h-48 overflow-auto rounded bg-surface-muted p-2 text-sm" data-testid={`${testid}-view`}>{view === 'current' ? current : draft}</pre>
      <div className="flex gap-2">
        <button className="btn" data-testid={`${testid}-reload`} onClick={onReload}>{t('optimistic_locking.reload')}</button>
        <button className="btn" data-testid={`${testid}-keep-draft`} onClick={onKeepDraft}>{t('optimistic_locking.keep_draft')}</button>
      </div>
    </div>
  );
}
