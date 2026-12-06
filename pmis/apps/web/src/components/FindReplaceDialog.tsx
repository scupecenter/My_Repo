import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useRecordBulkBatch, useUpdateRecord } from '@/api/registers';
import type { RegisterDefinition, RegisterRecord } from '@/api/types';
import { planReplace, type FrChange } from '@/lib/findReplace';
import { fieldLabel } from './RegisterFields';
import { FormDialog } from './FormDialog';
import { useToast } from './Toast';

type Done = { id: string; label: string; field: string; before: string; record: RegisterRecord };

/**
 * N-058: find and replace in one text field of the selected records, with a preview and an undo. It writes through the normal record update (the same
 * rights, versions, validation and audit as the inline edit), only to records the caller may edit inline; the others are counted, not touched.
 * Undo writes the old values back, on the newest version of each record, and refuses a record that was changed since.
 */
export function FindReplaceDialog({ open, onClose, registerKey, def, rows, admin }: { open: boolean; onClose: () => void; registerKey: string; def: RegisterDefinition; rows: RegisterRecord[]; admin: boolean }) {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const update = useUpdateRecord(registerKey);
  const recordBatch = useRecordBulkBatch(registerKey);
  const fields = def.fields.filter((f) => f.type === 'text' && !f.read_only);
  const [field, setField] = useState('');
  const [find, setFind] = useState('');
  const [replace, setReplace] = useState('');
  const [matchCase, setMatchCase] = useState(false);
  const [wholeValue, setWholeValue] = useState(false);
  const [done, setDone] = useState<Done[]>([]);
  const [busy, setBusy] = useState(false);
  const code = field || fields[0]?.code || '';
  const fc = fields.find((f) => f.code === code);
  const canEdit = (r: RegisterRecord) => !!fc && !!r.allowed_actions?.includes('edit') && (admin || (!fc.locked && !r.locked));
  const editable = rows.filter(canEdit);
  const val = (r: RegisterRecord) => { const v = r.data?.[code]; return typeof v === 'string' ? v : ''; };
  const label = (r: RegisterRecord) => r.site_code ?? r.id.slice(0, 8);
  const plan: FrChange[] = useMemo(
    () => planReplace(editable.map((r) => ({ id: r.id, label: label(r), value: val(r) })), { find, replace, matchCase, wholeValue }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [rows, code, find, replace, matchCase, wholeValue],
  );
  const byId = new Map(rows.map((r) => [r.id, r]));

  const apply = async () => {
    setBusy(true);
    const ok: Done[] = [];
    let refused = 0;
    for (const c of plan) {
      const r = byId.get(c.id);
      if (!r) continue;
      try {
        const saved = await update.mutateAsync({ record: r, patch: { data: { [code]: c.after } } });
        ok.push({ id: c.id, label: c.label, field: code, before: c.before, record: saved });
      } catch { refused += 1; }
    }
    setBusy(false);
    setDone(ok);
    // FR-13: kept in the audit log, so the change can also be undone from the register's bulk changes list after a reload
    if (ok.length) recordBatch.mutate({ kind: 'find_replace', items: ok.map((d) => ({ id: d.id, field: d.field, before: d.before, after: d.record.data?.[d.field] ?? null })) });
    toast(t('findReplace.result', { done: ok.length, refused }));
  };
  const undo = async () => {
    setBusy(true);
    let back = 0;
    for (const d of done) {
      try { await update.mutateAsync({ record: d.record, patch: { data: { [d.field]: d.before } } }); back += 1; } catch { /* changed since: left as it is */ }
    }
    setBusy(false);
    toast(t('findReplace.undone', { done: back, left: done.length - back }));
    setDone([]);
  };
  const close = () => { setDone([]); setFind(''); setReplace(''); onClose(); };

  return (
    <FormDialog open={open} onClose={close} title={t('findReplace.title', { count: rows.length })} testid="find-replace" withReason={false} wide
      submitLabel={t('findReplace.apply', { count: plan.length })} busy={busy} disabled={plan.length === 0 || done.length > 0} onSubmit={() => void apply()}>
      <div className="space-y-3">
        <label className="block text-sm font-semibold">{t('findReplace.field')}
          <select className="input mt-1 font-normal" data-testid="fr-field" value={code} onChange={(e) => setField(e.target.value)}>
            {fields.map((f) => <option key={f.code} value={f.code}>{fieldLabel(f, i18n.language)}</option>)}
          </select></label>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block text-sm font-semibold">{t('findReplace.find')}
            <input className="input mt-1 font-normal" data-testid="fr-find" value={find} onChange={(e) => setFind(e.target.value)} /></label>
          <label className="block text-sm font-semibold">{t('findReplace.replace_with')}
            <input className="input mt-1 font-normal" data-testid="fr-replace" value={replace} onChange={(e) => setReplace(e.target.value)} /></label>
        </div>
        <div className="flex flex-wrap gap-4 text-sm">
          <label className="flex items-center gap-2"><input type="checkbox" data-testid="fr-case" checked={matchCase} onChange={(e) => setMatchCase(e.target.checked)} />{t('findReplace.match_case')}</label>
          <label className="flex items-center gap-2"><input type="checkbox" data-testid="fr-whole" checked={wholeValue} onChange={(e) => setWholeValue(e.target.checked)} />{t('findReplace.whole_value')}</label>
        </div>
        <p className="text-sm text-mute" data-testid="fr-summary">{t('findReplace.summary', { changes: plan.length, skipped: rows.length - editable.length })}</p>
        {plan.length > 0 && done.length === 0 && (
          <ul className="max-h-60 overflow-auto rounded-md border border-line text-sm" data-testid="fr-preview">
            {plan.slice(0, 100).map((c) => (
              <li key={c.id} className="flex flex-wrap gap-2 border-b border-line px-2 py-1 last:border-0">
                <span className="font-semibold">{c.label}</span><del className="text-mute">{c.before}</del><span aria-hidden>→</span><ins className="no-underline">{c.after}</ins>
              </li>))}
            {plan.length > 100 && <li className="px-2 py-1 text-mute">{t('findReplace.more', { count: plan.length - 100 })}</li>}
          </ul>
        )}
        {done.length > 0 && (
          <div className="flex items-center gap-3" data-testid="fr-done">
            <span>{t('findReplace.result', { done: done.length, refused: 0 })}</span>
            <button type="button" className="btn" data-testid="fr-undo" disabled={busy} onClick={() => void undo()}>{t('findReplace.undo')}</button>
          </div>
        )}
      </div>
    </FormDialog>
  );
}
