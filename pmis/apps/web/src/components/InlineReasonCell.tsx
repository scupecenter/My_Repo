import { useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

/**
 * E5: one table cell that edits in place when the screen's own edit needs a reason (an audited edit). Click or Enter opens the value and a one-line reason;
 * Enter in the reason (or Save) commits, Esc cancels. The save is the screen's own (`onSave`): its rights, locks, version check, reason and audit stay the server's.
 * A refusal keeps the editor open and shows why. Nothing is saved when the value is unchanged.
 */
export function InlineReasonCell({ testid, value, type = 'text', display, onSave }: {
  testid: string; value: string; type?: 'text' | 'number' | 'date'; display: ReactNode; onSave: (next: string, reason: string) => Promise<unknown>;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [v, setV] = useState(value);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const cancelled = useRef(false);
  const start = () => { cancelled.current = false; setV(value); setReason(''); setErr(null); setOpen(true); };
  const close = () => { cancelled.current = true; setOpen(false); setErr(null); };
  const commit = async () => {
    if (v.trim() === value.trim()) return close();
    if (reason.trim().length < 3) return setErr(t('common.reason_required'));
    setBusy(true);
    try { await onSave(v.trim(), reason.trim()); setOpen(false); } catch (e) { setErr(e instanceof Error ? e.message : t('errors.generic')); } finally { setBusy(false); }
  };
  if (!open) {
    return <button type="button" className="w-full rounded px-1 py-0.5 text-start hover:bg-hover" data-testid={`${testid}-open`} onClick={start} title={t('inlineEdit.hint')}>{display}</button>;
  }
  return (
    <div className="min-w-0 space-y-1" data-testid={`${testid}-editor`} onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); close(); } }}>
      <input autoFocus className="input w-full px-1 py-0.5" type={type === 'number' ? 'number' : type === 'date' ? 'date' : 'text'} aria-label={t('inlineEdit.value')} data-testid={`${testid}-input`} value={v}
        onChange={(e) => setV(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); document.getElementById(`${testid}-reason`)?.focus(); } }} />
      <input id={`${testid}-reason`} className="input w-full px-1 py-0.5" aria-label={t('common.reason')} placeholder={t('common.reason')} data-testid={`${testid}-reason`} value={reason}
        onChange={(e) => setReason(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void commit(); } }} />
      {err && <p role="alert" className="text-xs text-lateInk" data-testid={`${testid}-error`}>{err}</p>}
      <span className="flex gap-1">
        <button type="button" className="btn px-2 py-0.5 text-xs" disabled={busy} data-testid={`${testid}-save`} onClick={() => void commit()}>{t('common.save')}</button>
        <button type="button" className="btn px-2 py-0.5 text-xs" disabled={busy} data-testid={`${testid}-cancel`} onClick={close}>{t('common.cancel')}</button>
      </span>
    </div>
  );
}
