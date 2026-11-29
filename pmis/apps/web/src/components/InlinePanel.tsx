import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { restoreDraft, useFormDraft } from '@/lib/formDraft';
import { useAskLeave, useGuardApi, useUnsavedGuard, type GuardSource } from '@/lib/unsavedGuard';

/**
 * Settings, edit in place: the same contract as FormDialog (same testids `<testid>-reason`, `-reason-error`, `-error`, `-submit`, same mandatory reason of
 * 3 characters, `onSubmit` gets the trimmed reason) but the form is part of the page, where the row or the section is, not a modal. The save path, the
 * version check and the audit are the caller's and do not change.
 */
export function InlinePanel({ onClose, title, testid, children, onSubmit, submitLabel, busy, error, disabled, withReason = true, as: Tag = 'div' }: {
  onClose: () => void; title: string; testid: string; children?: ReactNode; onSubmit: (reason: string) => void; submitLabel?: string; busy?: boolean;
  error?: string | null; disabled?: boolean; withReason?: boolean; as?: 'div' | 'section';
}) {
  const { t } = useTranslation();
  const [reason, setReason] = useState('');
  const [touched, setTouched] = useState(false);
  const ref = useRef<HTMLElement>(null);
  useEffect(() => { ref.current?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' }); }, []);
  const short = withReason && reason.trim().length < 3;
  // Decision 11: typed input is guarded for Cancel, Esc and for leaving the page
  const [typed, setTyped] = useState(false);
  const src: GuardSource = { scope: 'inline', dirty: typed, label: title, onSave: () => { if (short || disabled || busy) { setTouched(true); return false; } sentRef.current = true; onSubmit(reason.trim()); return 'stay'; } };
  useUnsavedGuard(src);
  const ask = useAskLeave(src);
  // E6 (R3-6): same server draft as FormDialog, offered back when this panel is opened again
  const drafts = useGuardApi().enabledFor('inline');
  const dr = useFormDraft(testid, ref, drafts);
  const draft = dr.offer;
  const sentRef = useRef(false); const errRef = useRef<string | null | undefined>(error); useEffect(() => { errRef.current = error; });
  useEffect(() => () => { if (sentRef.current && !errRef.current) dr.clear(); }, [testid]); // eslint-disable-line react-hooks/exhaustive-deps -- saved and closed by its parent: the draft is done
  // eslint-disable-next-line react-hooks/immutability -- a ref written from an event handler
  const submit = () => { if (short) setTouched(true); else { sentRef.current = true; onSubmit(reason.trim()); } };
  const close = () => ask(() => { dr.clear(); onClose(); });
  return (
    <Tag ref={ref as never} data-testid={testid} role="group" aria-label={title} className="space-y-3 rounded-md border border-line bg-card2 p-4"
      onInput={() => { setTyped(true); dr.touch(); }} onKeyDown={(e) => { if (e.key === 'Escape') close(); }}>
      <h3 className="font-bold">{title}</h3>
      {draft && !typed && (
        <div role="status" className="flex flex-wrap items-center gap-2 rounded border border-line bg-card p-2 text-sm" data-testid={`${testid}-draft`}>
          <span className="me-auto">{t('ui.draft_found')}</span>
          <button type="button" className="btn px-2 py-1 text-xs" data-testid={`${testid}-draft-restore`} onClick={() => { if (ref.current) restoreDraft(ref.current, draft); dr.dismiss(); }}>{t('ui.draft_restore')}</button>
          <button type="button" className="btn px-2 py-1 text-xs" data-testid={`${testid}-draft-discard`} onClick={dr.clear}>{t('ui.draft_discard')}</button>
        </div>
      )}
      {children}
      {withReason && (
        <div>
          <label htmlFor={`${testid}-reason`} className="text-sm font-semibold">{t('common.reason')}</label>
          <textarea id={`${testid}-reason`} data-testid={`${testid}-reason`} className="input mt-1 min-h-16" value={reason} onChange={(e) => setReason(e.target.value)} onBlur={() => setTouched(true)} />
          {touched && short && <p role="alert" data-testid={`${testid}-reason-error`} className="mt-1 text-sm text-lateInk">{t('common.reason_required')}</p>}
        </div>
      )}
      {error && <p role="alert" data-testid={`${testid}-error`} className="text-lateInk">{error}</p>}
      <div className="flex justify-end gap-2">
        <button type="button" className="btn" onClick={close}>{t('common.cancel')}</button>
        <button type="button" className="btn btn-accent" data-testid={`${testid}-submit`} disabled={busy || disabled} onClick={submit}>{submitLabel ?? t('common.save')}</button>
      </div>
    </Tag>
  );
}
