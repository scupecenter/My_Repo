import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { UnsavedGuard } from '@/lib/unsavedGuard';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { useDisposalDue, useLibraryRetention, useSaveLibraryRetention, type LibraryRetentionItem } from '@/api/library';

const errText = (e: { problem?: { errors?: { path: string; message: string }[]; detail?: string }; message: string } | null | undefined) =>
  e?.problem?.errors?.map((x) => `${x.path}: ${x.message}`).join(' ') || e?.problem?.detail || e?.message || '';

/**
 * Settings > Documents > Archive, third block (migration 1385, item 18): how long each document type is kept, counted from the upload or the approval date.
 * No rule means nothing is due. The list of files past their retention is read only: nothing is withdrawn or deleted from here. A reason is
 * required and the server audits each change (System Admin or an all-regions delegate of document types).
 */
export function LibraryRetentionSettings() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const q = useLibraryRetention();
  const save = useSaveLibraryRetention();
  const due = useDisposalDue(!!q.data?.can_edit);
  const [draft, setDraft] = useState<Record<string, { months: string; basis: 'uploaded' | 'approved' }>>({});
  const [reason, setReason] = useState('');
  if (!q.data) return <QueryFallback queries={[q]} />;
  const ar = i18n.language === 'ar';
  const cur = (x: LibraryRetentionItem) => draft[x.doc_type_id] ?? { months: x.retain_months === null ? '' : String(x.retain_months), basis: x.basis };
  const changed = q.data.items.filter((x) => {
    const d = draft[x.doc_type_id];
    return d && (d.months !== (x.retain_months === null ? '' : String(x.retain_months)) || d.basis !== x.basis);
  });
  const monthsOk = (m: string) => m === '' || (Number.isInteger(Number(m)) && Number(m) >= 1 && Number(m) <= 1200);
  const valid = changed.length > 0 && changed.every((x) => monthsOk(draft[x.doc_type_id]!.months)) && reason.trim().length >= 3;
  const run = async () => {
    for (const x of changed) {
      const d = draft[x.doc_type_id]!;
      try { await save.mutateAsync({ doc_type_id: x.doc_type_id, retain_months: d.months === '' ? null : Number(d.months), basis: d.basis, reason: reason.trim(), version: x.version }); } catch { return; }
    }
    setDraft({}); setReason(''); toast(t('lret.saved'));
  };
  return (
    <fieldset className="card p-3" data-testid="settings-library-retention">
      <legend className="px-1 font-semibold">{t('lret.title')}</legend>
      <p className="mb-2 text-sm text-mute">{t('lret.note')}</p>
      <ul className="space-y-1">
        {q.data.items.filter((x) => x.is_active || x.retain_months !== null).map((x) => (
          <li key={x.doc_type_id} className="flex flex-wrap items-center gap-3 text-sm" data-testid={`lret-row-${x.code}`}>
            <span className="mono w-28">{x.code}</span><span className="min-w-40 flex-1">{(ar && x.name_ar) || x.name_en}</span>
            <label className="flex items-center gap-1">{t('lret.months')}
              <input type="number" min={1} max={1200} className="input w-24" data-testid={`lret-months-${x.code}`} disabled={!q.data!.can_edit} value={cur(x).months}
                onChange={(e) => setDraft({ ...draft, [x.doc_type_id]: { ...cur(x), months: e.target.value } })} /></label>
            <select className="input" aria-label={t('lret.basis')} data-testid={`lret-basis-${x.code}`} disabled={!q.data!.can_edit} value={cur(x).basis}
              onChange={(e) => setDraft({ ...draft, [x.doc_type_id]: { ...cur(x), basis: e.target.value as 'uploaded' | 'approved' } })}>
              <option value="uploaded">{t('lret.basis_uploaded')}</option><option value="approved">{t('lret.basis_approved')}</option>
            </select>
          </li>
        ))}
      </ul>
      {q.data.can_edit && (
        <div className="mt-3 flex flex-wrap items-end gap-2">
          <label className="min-w-60 flex-1 text-sm font-semibold">{t('lret.reason')}<input className="input mt-1 w-full font-normal" data-testid="lret-reason" value={reason} onChange={(e) => setReason(e.target.value)} /></label>
          <button type="button" className="btn btn-primary" data-testid="lret-save" disabled={!valid || save.isPending} onClick={() => void run()}>{t('lret.save')}</button>
        </div>)}
      <UnsavedGuard scope="settings" dirty={changed.length > 0} needsReason label={t('ui.guard_settings')}
        onSave={async (why) => { for (const x of changed) { const d = draft[x.doc_type_id]!; try { await save.mutateAsync({ doc_type_id: x.doc_type_id, retain_months: d.months === '' ? null : Number(d.months), basis: d.basis, reason: why, version: x.version }); } catch { return false; } } setDraft({}); setReason(''); return true; }} />
      {save.isError && <p className="mt-2 text-sm text-lateInk" role="alert" data-testid="lret-error">{errText(save.error)}</p>}
      {due.data && (
        <div className="mt-4" data-testid="lret-due">
          <h3 className="font-semibold">{t('lret.due_title', { count: due.data.total })}</h3>
          <p className="text-xs text-mute">{t('lret.due_note')}</p>
          {!due.data.items.length ? <p className="mt-1 text-sm text-mute" data-testid="lret-due-none">{t('lret.due_none')}</p> : (
            <ul className="mt-1 grid gap-1 text-sm">
              {due.data.items.map((r) => (
                <li key={r.file_id} className="flex flex-wrap items-center gap-2" data-testid={`lret-due-${r.file_id}`}>
                  <span className="mono">{r.doc_code}</span><span className="mono">{r.site_code ?? '-'}</span><span className="min-w-40 flex-1 truncate">{r.original_name}</span>
                  <span className="text-mute">{t('lret.due_since', { date: r.due_at.slice(0, 10) })}</span>
                </li>))}
            </ul>)}
        </div>)}
    </fieldset>
  );
}
