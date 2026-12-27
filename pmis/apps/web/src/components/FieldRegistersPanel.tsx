import { ClipboardList, Pencil, Send } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { RegisterDefinition, RegisterRecord } from '@/api/types';
import { entryFields, entryProblems, entrySupported } from '@/lib/fieldRegisters';
import { fieldLabel, FieldInput } from './RegisterFields';
import { Tip } from './Tip';
import { Select } from '@/components/ui/Select';

export type EntryDraft = { registerKey: string; registerLabel: string; data: Record<string, unknown>; recordId?: string; baseVersion?: number };

/**
 * Field mode > Register entry (0.15.1502): the person picks one of the registers an admin opened for offline entry, fills the simple fields and queues the entry.
 * An entry still in state "entry" can be changed again; the change is sent with the version it was read at, and a record someone else changed meanwhile is
 * shown as "needs attention" with the server's words, never overwritten. The server checks the rights again when the action is sent.
 */
export function FieldRegistersPanel({ siteId, keys, defs, entries, onQueue, loadEntries }: {
  siteId: string | null; keys: string[]; defs: RegisterDefinition[] | undefined; entries: RegisterRecord[] | undefined;
  onQueue: (d: EntryDraft) => Promise<boolean>; loadEntries: (key: string) => void;
}) {
  const { t, i18n } = useTranslation();
  const ar = i18n.language === 'ar';
  const usable = useMemo(() => (defs ?? []).filter((d) => keys.includes(d.register_key) && entrySupported(d) && entryFields(d).length > 0), [defs, keys]);
  const [key, setKey] = useState('');
  const [data, setData] = useState<Record<string, unknown>>({});
  const [edit, setEdit] = useState<RegisterRecord | null>(null);
  const [tried, setTried] = useState(false);
  const def = usable.find((d) => d.register_key === key) ?? null;
  const bad = def ? entryProblems(def, data) : [];
  const name = (d: RegisterDefinition) => (ar && d.name_ar) || d.name_en;
  const reset = () => { setData({}); setEdit(null); setTried(false); };
  const submit = async () => {
    if (!def) return;
    setTried(true);
    if (bad.length) return;
    const ok = await onQueue({ registerKey: def.register_key, registerLabel: name(def), data, recordId: edit?.id, baseVersion: edit?.version });
    if (ok) reset();
  };
  const mine = (entries ?? []).filter((r) => r.state === 'entry' && r.allowed_actions?.includes('edit')).slice(0, 20);
  return (
    <section className="card space-y-3 p-4" data-testid="field-registers">
      <h2 className="flex items-center gap-2 font-bold"><ClipboardList size={16} aria-hidden />{t('field.reg_title')}</h2>
      {!siteId && <p className="text-sm text-mute" data-testid="field-reg-nosite">{t('field.reg_pick_site')}</p>}
      {siteId && defs && usable.length === 0 && <p className="text-sm text-mute" data-testid="field-reg-none">{t('field.reg_none')}</p>}
      {siteId && usable.length > 0 && (
        <>
          <Select className="input" aria-label={t('field.reg_pick')} data-testid="field-reg-kind" value={key} onChange={(e) => { setKey(e.target.value); reset(); if (e.target.value) loadEntries(e.target.value); }}>
            <option value="">{t('field.reg_pick')}</option>
            {usable.map((d) => <option key={d.register_key} value={d.register_key}>{name(d)}</option>)}
          </Select>
          {def && (
            <div className="space-y-3" data-testid="field-reg-body">
              {edit && <p className="text-sm text-mute" data-testid="field-reg-editing">{t('field.reg_editing')}</p>}
              {entryFields(def).map((f) => {
                const err = tried && bad.includes(f.code);
                return (
                  <div key={f.code}>
                    <span className="block text-xs font-semibold text-mute">{fieldLabel(f, i18n.language)}{f.required ? ' *' : ''}</span>
                    <FieldInput field={f} value={data[f.code]} onChange={(v) => setData({ ...data, [f.code]: v })} invalid={err} />
                    {err && <p role="alert" id={`reg-field-${f.code}-error`} className="mt-1 text-xs text-danger">{t('field.forms_required')}</p>}
                  </div>
                );
              })}
              <div className="flex gap-2">
                <button type="button" className="btn btn-accent gap-1" data-testid="field-reg-queue" onClick={() => void submit()}><Send size={14} aria-hidden />{t('field.reg_queue')}</button>
                {edit && <button type="button" className="btn" data-testid="field-reg-cancel-edit" onClick={reset}>{t('common.cancel')}</button>}
              </div>
              {mine.length > 0 && (
                <div className="space-y-1 border-t border-line pt-2" data-testid="field-reg-entries">
                  <h3 className="text-sm font-semibold">{t('field.reg_entries')}</h3>
                  {mine.map((r) => (
                    <p key={r.id} className="flex items-center gap-2 text-sm text-mute" data-testid="field-reg-entry">
                      <span>{r.id}</span>
                      <Tip text={t('field.reg_edit')}>
                        <button type="button" className="btn ms-auto min-h-8 min-w-8 px-2" aria-label={t('field.reg_edit')} data-testid="field-reg-edit"
                          onClick={() => { setEdit(r); setData({ ...(r.data as Record<string, unknown>) }); setTried(false); }}><Pencil size={14} aria-hidden /></button>
                      </Tip>
                    </p>
                  ))}
                </div>
              )}
            </div>
          )}
        </>
      )}
    </section>
  );
}
