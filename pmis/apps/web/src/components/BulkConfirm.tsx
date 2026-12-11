import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { FormDialog } from '@/components/FormDialog';
import { useUiFeatures } from '@/api/uiFeatures';
import { useConfirmPrefs } from '@/lib/confirmPrefs';

/** UX-2: a bulk action on more items than the Settings threshold (Interface > Inbox triage) asks first; at or below it runs at once. With show_confirmations off (10180) the guard runs at once. The action itself, and what it is allowed to do, is the caller's own. */
export function useBulkConfirm(): { guard: (count: number, run: () => void, what: string) => void; dialog: ReactNode } {
  const { t } = useTranslation();
  const limit = useUiFeatures().triage?.bulk_confirm ?? 20;
  const { showConfirmations } = useConfirmPrefs();
  const [ask, setAsk] = useState<{ count: number; run: () => void; what: string } | null>(null);
  const guard = (count: number, run: () => void, what: string) => { if (showConfirmations && count > limit) setAsk({ count, run, what }); else run(); };
  const dialog = (
    <FormDialog open={!!ask} onClose={() => setAsk(null)} title={t('bulkconfirm.title')} testid="bulk-confirm" withReason={false} submitLabel={t('bulkconfirm.go')}
      onSubmit={() => { const a = ask; setAsk(null); a?.run(); }}>
      <p data-testid="bulk-confirm-text">{t('bulkconfirm.text', { count: ask?.count ?? 0, what: ask?.what ?? '' })}</p>
    </FormDialog>
  );
  return { guard, dialog };
}
