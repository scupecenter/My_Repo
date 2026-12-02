import { ClipboardList, Plus, Send, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useAddShiftHandover, useConfirmShiftHandover, useShiftHandovers, useSubmitShiftHandover, useVoidShiftHandover, type ShiftHandover } from '@/api/shiftHandover';
import { useUiFeatures } from '@/api/uiFeatures';
import { fmtDate, fmtDateTime } from '@/lib/time';
import { errText } from './FormDialog';
import { ErrorState, LoadingSkeleton } from './States';

/**
 * N-138: the shift handover log of a site, as a section of the Site page (tab `handover`). End-of-shift notes the next shift reads and confirms.
 * The whole section is off until Settings turns `shift_handover.enabled` on. The server decides who may write (sites edit right in the region);
 * every reader confirms a submitted note once.
 */
export function ShiftHandoverPanel({ siteId }: { siteId: string }) {
  const { t, i18n } = useTranslation();
  const feats = useUiFeatures();
  const q = useShiftHandovers(siteId);
  const add = useAddShiftHandover(siteId);
  const submitM = useSubmitShiftHandover(siteId);
  const confirm = useConfirmShiftHandover(siteId);
  const voidM = useVoidShiftHandover(siteId);
  const [label, setLabel] = useState('');
  const [date, setDate] = useState('');
  const [notes, setNotes] = useState('');
  if (!feats.shift_handover?.enabled) return null;
  if (q.isLoading) return <LoadingSkeleton rows={3} testid="sh-loading" />;
  if (q.isError || !q.data) return <ErrorState onRetry={() => void q.refetch()} message={q.isError ? errText(q.error, t) : undefined} testid="sh-error" />;
  const items = q.data.items;
  const err = add.isError ? add.error : submitM.isError ? submitM.error : confirm.isError ? confirm.error : voidM.isError ? voidM.error : null;
  const write = (submit: boolean) => {
    const l = label.trim(), n = notes.trim();
    if (!l || !n) return;
    add.mutate({ shift_label: l, notes: n, ...(date ? { shift_date: date } : {}), submit }, { onSuccess: () => { setLabel(''); setDate(''); setNotes(''); } });
  };
  const row = (h: ShiftHandover) => (
    <li key={h.id} className="rounded-lg border border-line p-3" data-testid={`sh-item-${h.id}`}>
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="font-semibold" data-testid={`sh-label-${h.id}`}>{h.shift_label}</span>
        <span className="text-mute">{fmtDate(h.shift_date, i18n.language)}</span>
        <span className={`rounded-full px-2 py-0.5 text-xs ${h.status === 'submitted' ? 'bg-accentSoft text-accentText' : 'bg-line text-mute'}`} data-testid={`sh-status-${h.id}`}>
          {h.status === 'draft' ? t('sh.draft') : t('sh.submitted', { at: h.submitted_at ? fmtDateTime(h.submitted_at, i18n.language) : '' })}
        </span>
        {h.author && <span className="text-xs text-mute">{t('sh.by', { name: h.author.display_name })}</span>}
      </div>
      <p className="mt-1 whitespace-pre-wrap text-sm" data-testid={`sh-notes-${h.id}`}>{h.notes}</p>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        {h.status === 'submitted' && !h.confirmed_by_me && (
          <button type="button" className="btn" data-testid={`sh-confirm-${h.id}`} disabled={confirm.isPending} onClick={() => confirm.mutate(h.id)}>{t('sh.confirm')}</button>
        )}
        {h.status === 'draft' && (
          <button type="button" className="btn" data-testid={`sh-submit-${h.id}`} disabled={submitM.isPending} onClick={() => submitM.mutate(h.id)}><Send size={14} />{t('sh.submit')}</button>
        )}
        <button type="button" className="btn btn-ghost" aria-label={t('sh.void')} data-testid={`sh-void-${h.id}`} disabled={voidM.isPending} onClick={() => voidM.mutate(h.id)}><Trash2 size={14} /></button>
        <span className="text-xs text-mute" data-testid={`sh-read-${h.id}`}>
          {h.confirms.length ? t('sh.confirmed_by', { names: h.confirms.map((c) => c.display_name).join(', ') }) : (h.status === 'submitted' ? t('sh.confirmed_none') : '')}
        </span>
      </div>
    </li>
  );
  return (
    <section aria-labelledby="sh-h" data-testid="shift-handover">
      <h3 id="sh-h" className="mb-1 flex items-center gap-1 font-semibold"><ClipboardList size={14} aria-hidden />{t('sh.title')}</h3>
      <p className="mb-2 text-sm text-mute">{t('sh.note')}</p>
      {items.length === 0 && <p className="text-sm text-mute" data-testid="sh-none">{t('sh.none')}</p>}
      <ul className="space-y-2">{items.map(row)}</ul>
      <form className="mt-3 space-y-2" onSubmit={(e) => { e.preventDefault(); write(true); }}>
        <div className="flex flex-wrap gap-2">
          <input className="input w-40" data-testid="sh-label-in" maxLength={60} value={label} placeholder={t('sh.label_ph')} aria-label={t('sh.label')} onChange={(e) => setLabel(e.target.value)} />
          <input type="date" className="input w-40" data-testid="sh-date-in" value={date} aria-label={t('sh.date')} onChange={(e) => setDate(e.target.value)} />
        </div>
        <textarea className="input min-h-20 w-full" data-testid="sh-notes-in" maxLength={4000} value={notes} placeholder={t('sh.notes_ph')} aria-label={t('sh.notes_ph')} onChange={(e) => setNotes(e.target.value)} />
        <div className="flex gap-2">
          <button type="button" className="btn btn-ghost" data-testid="sh-save-draft" disabled={add.isPending || !label.trim() || !notes.trim()} onClick={() => write(false)}>{t('sh.save_draft')}</button>
          <button type="submit" className="btn" data-testid="sh-add" disabled={add.isPending || !label.trim() || !notes.trim()}><Plus size={14} />{t('sh.submit')}</button>
        </div>
      </form>
      {err && <p role="alert" className="mt-2 text-sm text-lateInk" data-testid="sh-error-msg">{errText(err, t)}</p>}
    </section>
  );
}
