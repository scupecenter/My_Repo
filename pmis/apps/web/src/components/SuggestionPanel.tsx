import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useCreateSuggestion, useDecideSuggestion, useRecordSuggestions, useWithdrawSuggestion, type SuggestionKind } from '@/api/recordSuggestions';
import { FormDialog, errText } from './FormDialog';

/**
 * Suggestions mode on a locked record (contract 0.15.10461): propose a change to a field, and let the holder of the lock right
 * accept or reject it with a reason. A suggestion never changes the record directly; only an accepted one writes, as a system
 * write through the guard. If the lock is lifted, the pending suggestions are void.
 */
export function SuggestionPanel({ kind, id, canDecide, testid }: { kind: SuggestionKind; id: string; canDecide: boolean; testid: string }) {
  const { t } = useTranslation();
  const list = useRecordSuggestions(kind, id);
  const create = useCreateSuggestion(kind, id);
  const decide = useDecideSuggestion();
  const withdraw = useWithdrawSuggestion();
  const [field, setField] = useState('');
  const [value, setValue] = useState('');
  const [dlg, setDlg] = useState<{ id: string; accept: boolean } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const suggestions = list.data ?? [];
  const pending = suggestions.filter((s) => s.status === 'pending');
  return (
    <section className="my-3 rounded border border-line p-3" data-testid={testid} aria-label={t('record_suggestions.title')}>
      <h3 className="mb-2 text-sm font-semibold">{t('record_suggestions.title')}</h3>
      <p className="mb-2 text-sm text-mute">{t('record_suggestions.note')}</p>
      <div className="flex flex-wrap items-center gap-2">
        <input className="input max-w-48" aria-label={t('record_suggestions.field')} data-testid={`${testid}-field`} value={field} onChange={(e) => setField(e.target.value)} placeholder={t('record_suggestions.field_placeholder')} />
        <input className="input max-w-64" aria-label={t('record_suggestions.value')} data-testid={`${testid}-value`} value={value} onChange={(e) => setValue(e.target.value)} placeholder={t('record_suggestions.value_placeholder')} />
        <button className="btn" data-testid={`${testid}-propose`} disabled={!field || !value} onClick={() => { setErr(null); create.mutate({ field, value, reason: t('record_suggestions.default_reason') }, { onSuccess: () => { setField(''); setValue(''); }, onError: (e) => setErr(errText(e, t)) }); }}>{t('record_suggestions.propose')}</button>
      </div>
      {err && <p className="mt-2 text-sm text-danger" data-testid={`${testid}-error`}>{err}</p>}
      <ul className="mt-2 space-y-1 text-sm">
        {suggestions.map((s) => (
          <li key={s.id} data-testid={`${testid}-suggestion-${s.id}`} className="flex flex-wrap items-center gap-2">
            <span className="chip bg-lockBg text-lockInk">{s.field}</span>
            <span>{JSON.stringify(s.value)}</span>
            <span className="text-mute">{s.suggested_by ?? ''} — {t(`record_suggestions.status_${s.status}`)}</span>
            {s.status === 'pending' && canDecide && (
              <>
                <button className="btn" data-testid={`${testid}-accept-${s.id}`} onClick={() => { setErr(null); setDlg({ id: s.id, accept: true }); }}>{t('record_suggestions.accept')}</button>
                <button className="btn" data-testid={`${testid}-reject-${s.id}`} onClick={() => { setErr(null); setDlg({ id: s.id, accept: false }); }}>{t('record_suggestions.reject')}</button>
              </>
            )}
            {s.status === 'pending' && !canDecide && (
              <button className="btn" data-testid={`${testid}-withdraw-${s.id}`} onClick={() => { setErr(null); withdraw.mutate({ id: s.id, reason: t('record_suggestions.withdraw_reason') }, { onError: (e) => setErr(errText(e, t)) }); }}>{t('record_suggestions.withdraw')}</button>
            )}
          </li>
        ))}
        {!suggestions.length && <li className="text-mute">{t('record_suggestions.none')}</li>}
      </ul>
      {pending.length > 0 && <p className="mt-1 text-sm text-mute">{t('record_suggestions.pending_count', { count: pending.length })}</p>}
      {dlg && (
        <FormDialog open onClose={() => setDlg(null)} testid={`${testid}-dialog`} busy={decide.isPending} error={err} title={t(dlg.accept ? 'record_suggestions.accept_title' : 'record_suggestions.reject_title')}
          onSubmit={(reason) => decide.mutate({ id: dlg.id, accept: dlg.accept, reason }, { onSuccess: () => setDlg(null), onError: (e) => setErr(errText(e, t)) })}>
          <p className="text-sm">{t(dlg.accept ? 'record_suggestions.accept_note' : 'record_suggestions.reject_note')}</p>
        </FormDialog>
      )}
    </section>
  );
}
