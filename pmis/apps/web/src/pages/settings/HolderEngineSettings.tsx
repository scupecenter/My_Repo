import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useHolderEngineSettings, useSetHolderEngineSettings } from '@/api/holderEngine';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { UnsavedGuard } from '@/lib/unsavedGuard';

/** Settings > Workflow > Approval levels (ENG-22): the switch of the one holder engine. */
export function HolderEngineSettingsCard() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useHolderEngineSettings(), set = useSetHolderEngineSettings();
  const [draft, setDraft] = useState<boolean | null>(null);
  const [open, setOpen] = useState(false);
  if (!q.data) return <QueryFallback queries={[q]} testid="he-loading" />;
  const cur = q.data;
  const v = draft ?? cur.shared;
  const dirty = v !== cur.shared;
  const ro = !cur.can_edit;
  return (
    <section className="card mt-4 space-y-4 p-4" data-testid="page-holder-engine-settings">
      <div><h2 className="font-bold">{t('holderEngine.title')}</h2><p className="text-sm text-mute">{t('holderEngine.note')}</p></div>
      <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" data-testid="he-shared" checked={v} disabled={ro} onChange={(e) => setDraft(e.target.checked)} />
        <span><span className="font-semibold">{t('holderEngine.shared')}</span><span className="block text-xs text-mute">{t('holderEngine.shared_note')}</span></span></label>
      {!ro && <UnsavedGuard scope="settings" dirty={dirty} needsReason label={t('ui.guard_settings')}
        onSave={(reason) => new Promise<boolean>((res) => set.mutate({ version: cur.version, shared: v, reason }, { onSuccess: () => { setDraft(null); res(true); }, onError: () => res(false) }))} />}
      {ro ? <p className="text-sm text-mute" data-testid="he-readonly">{t('holderEngine.readonly')}</p>
        : <button className="btn btn-accent" data-testid="he-save" disabled={!dirty} onClick={() => setOpen(true)}>{t('common.save')}</button>}
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="he-dialog" title={t('holderEngine.title')} busy={set.isPending} error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) => set.mutate({ version: cur.version, shared: v, reason }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setDraft(null); } })}>
          <p className="text-sm text-mute">{t('holderEngine.confirm')}</p>
        </FormDialog>
      )}
    </section>
  );
}
