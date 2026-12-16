import * as Dialog from '@radix-ui/react-dialog';
import { DraftNote } from '@/components/DraftNote';
import { RequiredMark } from './RequiredMark';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError } from '@/api/client';
import { useConfirmPrefs } from '@/lib/confirmPrefs';
import { useFormDraft } from '@/lib/formDraft';
import { useAskLeave, useGuardApi, useUnsavedGuard, type GuardSource } from '@/lib/unsavedGuard';
import { InlinePanel } from './InlinePanel';

/** Message for a failed call: a specific text for known problem codes, else the generic one. */
export function errText(e: unknown, t: (k: string) => string) {
  if (!(e instanceof ApiError)) return t('errors.generic');
  // A field-level code (too_many_rows, not_supported) is more telling than the generic validation_failed.
  const keys = [`errors.${e.code}`, ...(e.problem.errors ?? []).map((x) => `errors.${x.code}`)];
  const first = e.code === 'validation_failed' ? [...keys.slice(1), keys[0]] : keys;
  for (const k of first) { const s = t(k); if (s !== k) return s; }
  return e.status === 403 ? t('errors.forbidden') : t('errors.generic');
}

/** Dialog with an optional mandatory reason (min 3 characters, as the contract says). `onSubmit` gets the trimmed reason. */
export function FormDialog({ open, onClose, title, testid, children, onSubmit, submitLabel, busy, error, disabled, withReason = true, wide, inline, ids, reasonLabel, reasonError, minReason = 3, danger, description, submitTestid, errorTestid }: {
  open: boolean; onClose: () => void; title: string; testid: string; children?: ReactNode; onSubmit: (reason: string) => void; submitLabel?: string; busy?: boolean; error?: string | null; disabled?: boolean; withReason?: boolean; wide?: boolean; /** Older testids kept by a migrated dialog (dialog, submit, reason, reason error, error); each defaults to the `${testid}-...` name. */ ids?: { dialog?: string; submit?: string; reason?: string; reasonError?: string; error?: string }; /** label and error text of the reason field when the page names it differently (a note, a justification) */ reasonLabel?: string; reasonError?: string; /** shortest accepted reason, 3 by default (the server rule) */ minReason?: number; /** destructive submit button */ danger?: boolean; /** visible line under the title (otherwise only for screen readers) */ description?: string; /** Settings, edit in place: render the form in the page (InlinePanel), not as a modal; same testids, same reason rule. */ inline?: boolean; /** Keeps the testid an existing screen and its tests already use for the Save button and the error line (the ids map wins when both are set). */ submitTestid?: string; errorTestid?: string;
}) {
  const { t } = useTranslation();
  const [reason, setReason] = useState('');
  const [touched, setTouched] = useState(false);
  // 9641: a destructive confirmation waits the user's confirm_countdown before its button works (0 = no wait). Only danger dialogs wait; saves never do.
  const { countdownSeconds } = useConfirmPrefs();
  const [tick, setTick] = useState(0);
  const [countKey, setCountKey] = useState('');
  const nextCountKey = danger && open ? String(countdownSeconds) : '';
  if (countKey !== nextCountKey) { setCountKey(nextCountKey); setTick(0); }
  useEffect(() => {
    if (!danger || !open || countdownSeconds <= 0) return;
    const t = setInterval(() => setTick((v) => v + 1), 1000);
    return () => clearInterval(t);
  }, [danger, open, countdownSeconds]);
  const left = danger && open ? Math.max(0, countdownSeconds - tick) : 0;
  const short = withReason && reason.trim().length < minReason;
  // Decision 11: typed input in the dialog (any field, or the reason) is guarded; closing it by Cancel, Esc or a click outside asks first
  const [typed, setTyped] = useState(false);
  const sent = useRef(false); // Save was pressed: what follows (a close, a navigation) is the save itself, so it is not asked about, unless the save failed
  const src: GuardSource = { scope: 'dialogs', dirty: () => typed && open && (!sent.current || !!error), label: title, onSave: () => { if (short || disabled || busy) { setTouched(true); return false; } sent.current = true; onSubmit(reason.trim()); return 'stay'; } };
  useUnsavedGuard(src);
  const ask = useAskLeave(src);
  // E6 (R3-6): a draft of what was typed is kept on the server for this user (while the dialogs guard is on) and offered back after a close or a refresh
  const box = useRef<HTMLDivElement>(null);
  const drafts = useGuardApi().enabledFor('dialogs');
  const dr = useFormDraft(testid, box, open && drafts);
  const reset = () => { setReason(''); setTouched(false); setTyped(false); sent.current = false; dr.clear(); };
  // the dialog is closed by its parent after a save: the typed state of this session must not carry into the next one (adjusted while rendering, not in an effect)
  const [wasOpen, setWasOpen] = useState(open);
  if (wasOpen !== open) { setWasOpen(open); if (!open) { setReason(''); setTouched(false); setTyped(false); } }
  // saved and closed by the parent: the draft is done
  useEffect(() => { if (!open && sent.current && !error) dr.clear(); }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const close = () => ask(() => { reset(); onClose(); });
  if (inline) return open ? <InlinePanel onClose={onClose} title={title} testid={testid} onSubmit={onSubmit} submitLabel={submitLabel} busy={busy} error={error} disabled={disabled} withReason={withReason}>{children}</InlinePanel> : null;
  return (
    <Dialog.Root open={open} onOpenChange={(o) => { if (!o) close(); }}>
      <Dialog.Portal>
        <Dialog.Overlay className="motion-overlay fixed inset-0 z-[70] bg-scrim/60" />
        <Dialog.Content ref={box} data-primer="form-dialog" data-testid={ids?.dialog ?? testid} onInput={() => { setTyped(true); sent.current = false; dr.touch(); }} className={`motion-panel card fixed inset-x-0 top-[6vh] z-[70] mx-auto max-h-[88vh] space-y-3 overflow-y-auto p-5 ${wide ? 'w-[min(720px,94vw)]' : 'w-[min(480px,94vw)]'}`}>
          <Dialog.Title className="text-lg font-bold">{title}</Dialog.Title>
          <Dialog.Description className={description ? 'text-sm text-mute' : 'sr-only'}>{description ?? title}</Dialog.Description>
          <DraftNote dr={dr} root={box} testid={testid} hideOffer={typed} />
          {children}
          {withReason && (
            <div>
              <label htmlFor={`${testid}-reason`} className="text-sm font-semibold">{reasonLabel ?? t('common.reason')}<RequiredMark /></label>
              <textarea id={`${testid}-reason`} data-testid={ids?.reason ?? `${testid}-reason`} className="input mt-1 min-h-16" value={reason} onChange={(e) => setReason(e.target.value)} onBlur={() => setTouched(true)} />
              {touched && short && <p role="alert" data-testid={ids?.reasonError ?? `${testid}-reason-error`} className="mt-1 text-sm text-lateInk">{reasonError ?? t('common.reason_required')}</p>}
            </div>
          )}
          {error && <p role="alert" data-testid={ids?.error ?? errorTestid ?? `${testid}-error`} className="text-lateInk">{error}</p>}
          {danger && left > 0 && <p className="text-xs text-mute" data-testid={`${testid}-countdown`}>{t('confirmations.waiting', { n: left })}</p>}
          <div className="flex justify-end gap-2">
            <button type="button" className="btn" onClick={close}>{t('common.cancel')}</button>
            <button type="button" className={danger ? 'btn btn-danger' : 'btn btn-accent'} data-testid={ids?.submit ?? submitTestid ?? `${testid}-submit`} disabled={busy || disabled || left > 0} onClick={() => { if (short) setTouched(true); else { sent.current = true; onSubmit(reason.trim()); } }}>{left > 0 ? `${submitLabel ?? t('common.save')} (${left})` : (submitLabel ?? t('common.save'))}</button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
