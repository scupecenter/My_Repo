import * as Dialog from '@radix-ui/react-dialog';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

/**
 * DAY1-13 (migration 4072): the one confirmation dialog before deleting or cancelling something important. Every destructive
 * convenience action asks through this dialog (or useConfirm, which renders it); the audited destructive doors keep FormDialog
 * with its mandatory reason and the reset keeps its typed phrase. Reuses the radix dialog look of FormDialog.
 * `highRisk` adds the countdown from the setting ui.features.confirm_delete.countdown_seconds (0 = off, passed in as `seconds`):
 * OK stays disabled for that many seconds with the number on the button, then turns red and carries the action name. Cancel is
 * always available and has the focus; the seconds are announced once, not every second.
 */
export function ConfirmDialog({ open, title, children, confirmLabel, onConfirm, onCancel, highRisk = false, seconds = 0, busy, testid = 'confirm' }: {
  open: boolean; title: string; children?: ReactNode; confirmLabel?: string; onConfirm: () => void; onCancel: () => void; highRisk?: boolean; seconds?: number; busy?: boolean; testid?: string;
}) {
  const { t } = useTranslation();
  const total = highRisk ? Math.max(0, Math.min(30, Math.round(seconds))) : 0;
  const [left, setLeft] = useState(total);
  const cancelRef = useRef<HTMLButtonElement>(null);
  // a new opening (or a new length) starts the countdown again; adjusted while rendering, not in an effect
  const [seen, setSeen] = useState({ open, total });
  if (seen.open !== open || seen.total !== total) { setSeen({ open, total }); setLeft(total); }
  useEffect(() => {
    if (!open || total <= 0) return;
    const iv = setInterval(() => setLeft((n) => { if (n <= 1) { clearInterval(iv); return 0; } return n - 1; }), 1000);
    return () => clearInterval(iv);
  }, [open, total]);
  const waiting = left > 0;
  return (
    <Dialog.Root open={open} onOpenChange={(o) => { if (!o) onCancel(); }}>
      <Dialog.Portal>
        <Dialog.Overlay className="motion-overlay fixed inset-0 z-[70] bg-scrim/60" />
        <Dialog.Content data-testid={testid} onOpenAutoFocus={(e) => { e.preventDefault(); cancelRef.current?.focus(); }} className="motion-panel card fixed inset-x-0 top-[12vh] z-[70] mx-auto w-[min(440px,94vw)] space-y-3 p-5">
          <Dialog.Title className="text-lg font-bold">{title}</Dialog.Title>
          <Dialog.Description asChild><div className="text-sm text-mute">{children}</div></Dialog.Description>
          {total > 0 && <p className="sr-only" role="status" data-testid={`${testid}-announce`}>{t('confirm.countdown_announce', { n: total })}</p>}
          <div className="flex justify-end gap-2">
            <button ref={cancelRef} type="button" className="btn" data-testid={`${testid}-cancel`} onClick={onCancel}>{t('common.cancel')}</button>
            <button type="button" data-testid={`${testid}-ok`} disabled={waiting || busy} className={`btn ${!waiting ? 'btn-danger font-bold' : ''}`} onClick={onConfirm}>
              {waiting ? t('confirm.ok_in', { n: left }) : (confirmLabel ?? t('confirm.ok'))}
            </button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
