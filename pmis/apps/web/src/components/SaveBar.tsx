import { ListChecks } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { RequiredMark } from './RequiredMark';
import type { PendingChange } from '@/lib/pendingChange';

export type { PendingChange } from '@/lib/pendingChange';

/**
 * Sticky save bar (Settings redesign): visible only while something is changed. Shows the count, Review changes, Discard and Save.
 * Review lists each old and new value; for admin settings it also holds the reason (min 3 characters, the existing rule), and Save runs after it.
 * The caller keeps the draft, the audit rule and the unsaved-changes guard; this component only presents and collects the reason.
 * On success the caller shows ONE summary toast (the `sui.n_saved` key), never one per setting.
 */
export function SaveBar({ changes, onSave, onDiscard, busy, needsReason = false, testid = 'save-bar' }: {
  changes: PendingChange[]; onSave: (reason: string) => void; onDiscard: () => void; busy?: boolean; needsReason?: boolean; testid?: string;
}) {
  const { t } = useTranslation();
  const [review, setReview] = useState(false);
  const [reason, setReason] = useState('');
  const [touched, setTouched] = useState(false);
  if (changes.length === 0) return null;
  const short = needsReason && reason.trim().length < 3;
  const save = () => {
    if (needsReason && !review) { setReview(true); return; }
    if (short) { setTouched(true); return; }
    onSave(reason.trim());
  };
  return (
    <div data-testid={testid} data-sui-skip="" role="region" aria-label={t('sui.save_bar_label')} className="sui-bar sticky bottom-3 z-30 mt-4 rounded-xl border border-line bg-card shadow-lg">
      {review && (
        <div data-testid={`${testid}-review`} className="max-h-64 space-y-2 overflow-y-auto border-b border-line p-3 text-sm">
          <p className="font-bold">{t('sui.review_title')}</p>
          <ul className="space-y-1">
            {changes.map((c) => (
              <li key={c.id} data-testid={`${testid}-change`} className="flex flex-wrap items-baseline gap-2">
                <span className="font-semibold">{c.label}</span>
                {c.from !== undefined && c.to !== undefined && <><span className="text-mute line-through">{c.from}</span><span aria-hidden>→</span><span className="sr-only">{t('sui.to')}</span><span>{c.to}</span></>}
              </li>
            ))}
          </ul>
          {needsReason && (
            <div>
              <label htmlFor={`${testid}-reason`} className="font-semibold">{t('common.reason')}<RequiredMark /></label>
              <textarea id={`${testid}-reason`} data-testid={`${testid}-reason`} aria-invalid={touched && short || undefined} aria-describedby={touched && short ? `${testid}-reason-error` : undefined} className="input mt-1 min-h-16" value={reason} onChange={(e) => setReason(e.target.value)} onBlur={() => setTouched(true)} />
              {touched && short && <p role="alert" data-testid={`${testid}-reason-error`} className="mt-1 text-lateInk">{t('common.reason_required')}</p>}
            </div>
          )}
        </div>
      )}
      <div className="flex flex-wrap items-center justify-between gap-2 p-2 ps-3">
        <span data-testid={`${testid}-count`} className="rounded-full bg-accentSoft px-2.5 py-1 text-sm font-semibold text-accentText">{t('sui.n_changed', { count: changes.length })}</span>
        <div className="flex items-center gap-2">
          <button type="button" className="btn" data-testid={`${testid}-review-btn`} aria-expanded={review} onClick={() => setReview((v) => !v)}><ListChecks size={14} aria-hidden className="me-1 inline" />{t('sui.review')}</button>
          <button type="button" className="btn" data-testid={`${testid}-discard`} disabled={busy} onClick={() => { setReview(false); setReason(''); setTouched(false); onDiscard(); }}>{t('sui.discard')}</button>
          <button type="button" className="btn btn-accent" data-testid={`${testid}-save`} disabled={busy} onClick={save}>{t('common.save')}</button>
        </div>
      </div>
    </div>
  );
}
