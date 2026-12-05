import * as Dialog from '@radix-ui/react-dialog';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { countdownSeconds } from '@/lib/confirmPrefs';

/**
 * Confirmation dialog before a destructive action (Settings redesign decisions: always ask first, the toast only after the action ran).
 * `highRisk` adds the countdown: OK stays disabled for the configured seconds (default 5, 0 = off) with the number on the button; Cancel is always
 * available and has the focus. The seconds are announced once, not every second. After the countdown OK turns red and carries the action name.
 * Reuses the radix dialog look of FormDialog; this is one option on the existing dialog family, not a second design.
 */
export function CountdownConfirm({ open, title, children, confirmLabel, onConfirm, onCancel, highRisk = false, seconds, busy, testid = 'confirm' }: {
  open: boolean; title: string; children?: ReactNode; confirmLabel?: string; onConfirm: () => void; onCancel: () => void; highRisk?: boolean; seconds?: number; busy?: boolean; testid?: string;
}) {
  const { t } = useTranslation();
  const total = highRisk ? (seconds ?? countdownSeconds()) : 0;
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
          {total > 0 && <p className="sr-only" role="status" data-testid={`${testid}-announce`}>{t('sui.countdown_announce', { count: total })}</p>}
          <div className="flex justify-end gap-2">
            <button ref={cancelRef} type="button" className="btn" data-testid={`${testid}-cancel`} onClick={onCancel}>{t('common.cancel')}</button>
            <button type="button" data-testid={`${testid}-ok`} disabled={waiting || busy} className={`btn ${highRisk && !waiting ? 'btn-danger font-bold' : 'btn-accent'}`} onClick={onConfirm}>
              {waiting ? t('sui.ok_in', { count: left }) : (highRisk ? t('sui.ok_action', { action: confirmLabel ?? title }) : (confirmLabel ?? t('sui.ok')))}
            </button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
