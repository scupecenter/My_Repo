import { SwitchRow } from '@/components/SwitchRow';
import { SaveModelNote } from '@/components/SaveModelNote';
import { useState } from 'react';
import { UnsavedGuard } from '@/lib/unsavedGuard';
import { useTranslation } from 'react-i18next';
import type { ApiError } from '@/api/client';
import { useDocMarks, useSaveDocMark } from '@/api/documents';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { PlainInput } from '@/components/fieldTypeLibrary';

const errText = (e: ApiError | null | undefined) => (e ? (e.problem?.errors?.map((x) => `${x.path}: ${x.message}`).join(' ') || e.problem?.detail || e.message) : '');

/**
 * Settings > Documents > Archive, second block (migration 0555): which document types need a signed copy and a stamped copy. The upload then asks whether
 * the file is that copy, the version shows the markers and the slot says "awaiting signed copy" until one carries them. Nothing is blocked. A reason is
 * required and the server audits each change (System Admin or a delegate of document types).
 */
export function DocumentMarksSettings({ types }: { types: { code: string; name: string }[] }) {
  const { t } = useTranslation();
  const toast = useToast();
  const marks = useDocMarks();
  const save = useSaveDocMark();
  const [draft, setDraft] = useState<Record<string, { signature: boolean; stamp: boolean }>>({});
  const [reason, setReason] = useState('');
  if (!marks.data) return <QueryFallback queries={[marks]} />;
  const cur = (code: string) => draft[code] ?? marks.data!.types[code] ?? { signature: false, stamp: false };
  const set = (code: string, k: 'signature' | 'stamp', v: boolean) => setDraft({ ...draft, [code]: { ...cur(code), [k]: v } });
  const changed = Object.keys(draft);
  const run = async () => {
    for (const code of changed) {
      try { await save.mutateAsync({ code, signature: draft[code]!.signature, stamp: draft[code]!.stamp, reason: reason.trim() }); } catch { return; }
    }
    setDraft({}); setReason(''); toast(t('marks.saved'));
  };
  return (
    <fieldset className="card p-3" data-testid="settings-doc-marks">
      <legend className="px-1 font-semibold">{t('marks.title')}</legend>
      <SaveModelNote model="button" />
      <p className="mb-2 text-sm text-mute">{t('marks.note')}</p>
      <ul className="space-y-1">
        {types.map((x) => (
          <li key={x.code} className="flex flex-wrap items-center gap-3 text-sm" data-testid={`marks-row-${x.code}`}>
            <span className="mono w-28">{x.code}</span><span className="min-w-40 flex-1">{x.name}</span>
            <SwitchRow label={t('marks.signature')} checked={cur(x.code).signature} testid={`marks-signature-${x.code}`} onChange={(on) => set(x.code, 'signature', on)} />
            <SwitchRow label={t('marks.stamp')} checked={cur(x.code).stamp} testid={`marks-stamp-${x.code}`} onChange={(on) => set(x.code, 'stamp', on)} />
            <label className="flex items-center gap-1"><PlainInput type="yes_no" code="field" value={(cur(x.code).signature) ? 'true' : ''} onChange={(nv) => set(x.code, 'signature', (nv === 'true'))} extra={{ testid: `marks-signature-${x.code}` }} />{t('marks.signature')}</label>
            <label className="flex items-center gap-1"><PlainInput type="yes_no" code="field" value={(cur(x.code).stamp) ? 'true' : ''} onChange={(nv) => set(x.code, 'stamp', (nv === 'true'))} extra={{ testid: `marks-stamp-${x.code}` }} />{t('marks.stamp')}</label>
          </li>
        ))}
      </ul>
      <div className="mt-3 flex flex-wrap items-end gap-2">
        <label className="min-w-60 flex-1 text-sm font-semibold">{t('marks.reason')}<PlainInput type="text" code="marks-reason" value={reason} onChange={(nv) => setReason(nv)} extra={{ className: "input mt-1 w-full font-normal", testid: "marks-reason" }} /></label>
        <button type="button" className="btn btn-primary" data-testid="marks-save" disabled={!changed.length || reason.trim().length < 3 || save.isPending} onClick={() => void run()}>{t('marks.save')}</button>
      </div>
      <UnsavedGuard scope="settings" dirty={changed.length > 0} needsReason label={t('ui.guard_settings')}
        onSave={async (why) => { for (const code of changed) { try { await save.mutateAsync({ code, signature: draft[code]!.signature, stamp: draft[code]!.stamp, reason: why }); } catch { return false; } } setDraft({}); setReason(''); return true; }} />
      {save.isError && <p className="mt-2 text-sm text-lateInk" role="alert" data-testid="marks-error">{errText(save.error)}</p>}
    </fieldset>
  );
}
