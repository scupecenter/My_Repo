import * as Dialog from '@radix-ui/react-dialog';
import { useTranslation } from 'react-i18next';

/** A confirmation with a count preview ("N of M can be done, K cannot"), shown before a bulk action on records. */
export function BulkConfirmDialog({ open, title, preview, confirmLabel, onClose, onConfirm }: { open: boolean; title: string; preview: string; confirmLabel: string; onClose: () => void; onConfirm: () => void }) {
  const { t } = useTranslation();
  return (
    <Dialog.Root open={open} onOpenChange={(o) => { if (!o) onClose(); }}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[70] bg-scrim/60" />
        <Dialog.Content data-testid="bulk-confirm" className="card fixed inset-x-0 top-1/4 z-[70] mx-auto w-[min(460px,92vw)] space-y-3 p-5">
          <Dialog.Title className="font-bold">{title}</Dialog.Title>
          <Dialog.Description data-testid="bulk-confirm-preview" className="text-sm">{preview}</Dialog.Description>
          <div className="flex justify-end gap-2">
            <button type="button" className="btn" onClick={onClose}>{t('common.cancel')}</button>
            <button type="button" className="btn btn-primary" data-testid="bulk-confirm-go" onClick={onConfirm}>{confirmLabel}</button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
