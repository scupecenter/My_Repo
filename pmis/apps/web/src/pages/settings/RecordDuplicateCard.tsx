import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useRecordDuplicateSettings, useSetRecordDuplicateSettings } from '@/api/settings';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';

/** Settings, Registers: the most copies one Duplicate action may make (migration 0972, setting registers.duplicate). Read by everyone; changed with a reason by a System Admin or an all-regions delegate of settings. */
export function RecordDuplicateCard() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useRecordDuplicateSettings(), set = useSetRecordDuplicateSettings();
  const [val, setVal] = useState<number | null>(null);
  const [open, setOpen] = useState(false);
  if (!q.data) return <QueryFallback queries={[q]} testid="dupmax-loading" />;
  const cur = q.data;
  const v = val ?? cur.max_copies;
  const valid = Number.isInteger(v) && v >= 1 && v <= 50;
  return (
    <section className="card space-y-3 p-4" data-testid="page-dupmax-settings">
      <h2 className="font-bold">{t('dupRecord.settings_title')}</h2>
      <p className="text-sm text-mute">{t('dupRecord.settings_note')}</p>
      <label className="text-sm font-semibold" htmlFor="dupmax-input">{t('dupRecord.settings_max')}</label>
      <input id="dupmax-input" data-testid="dupmax-input" type="number" min={1} max={50} className="input ms-2 w-24" value={v} disabled={!cur.can_edit} onChange={(e) => setVal(Number(e.target.value))} />
      {cur.can_edit
        ? <div><button className="btn btn-accent" data-testid="dupmax-save" disabled={!valid || v === cur.max_copies} onClick={() => setOpen(true)}>{t('common.save')}</button></div>
        : <p className="text-sm text-mute" data-testid="dupmax-readonly">{t('importsSettings.readonly')}</p>}
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="dupmax-dialog" title={t('dupRecord.settings_title')} busy={set.isPending} error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) => set.mutate({ version: cur.version, max_copies: v, reason }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setVal(null); } })}>
          <p className="text-sm text-mute">{t('dupRecord.settings_confirm', { max: v })}</p>
        </FormDialog>
      )}
    </section>
  );
}
