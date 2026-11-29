import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useFieldUndoSettings, useSetFieldUndoSettings } from '@/api/settings';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';

/** Settings, Registers: the minutes after a change in which one field can be undone (migration 0973, setting registers.field_undo). Read by everyone; changed with a reason by a System Admin or an all-regions delegate of settings. */
export function FieldUndoCard() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useFieldUndoSettings(), set = useSetFieldUndoSettings();
  const [val, setVal] = useState<number | null>(null);
  const [open, setOpen] = useState(false);
  if (!q.data) return <QueryFallback queries={[q]} testid="undowin-loading" />;
  const cur = q.data;
  const v = val ?? cur.window_minutes;
  const valid = Number.isInteger(v) && v >= 1 && v <= 1440;
  return (
    <section className="card space-y-3 p-4" data-testid="page-undowin-settings">
      <h2 className="font-bold">{t('fieldUndo.settings_title')}</h2>
      <p className="text-sm text-mute">{t('fieldUndo.settings_note')}</p>
      <label className="text-sm font-semibold" htmlFor="undowin-input">{t('fieldUndo.settings_max')}</label>
      <input id="undowin-input" data-testid="undowin-input" type="number" min={1} max={1440} className="input ms-2 w-24" value={v} disabled={!cur.can_edit} onChange={(e) => setVal(Number(e.target.value))} />
      {cur.can_edit
        ? <div><button className="btn btn-accent" data-testid="undowin-save" disabled={!valid || v === cur.window_minutes} onClick={() => setOpen(true)}>{t('common.save')}</button></div>
        : <p className="text-sm text-mute" data-testid="undowin-readonly">{t('importsSettings.readonly')}</p>}
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="undowin-dialog" title={t('fieldUndo.settings_title')} busy={set.isPending} error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) => set.mutate({ version: cur.version, window_minutes: v, reason }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setVal(null); } })}>
          <p className="text-sm text-mute">{t('fieldUndo.settings_confirm', { minutes: v })}</p>
        </FormDialog>
      )}
    </section>
  );
}
