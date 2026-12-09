import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useContractBaselineSettings, useSetContractBaselineSettings } from '@/api/contractBaseline';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { UnsavedGuard } from '@/lib/unsavedGuard';

/** Settings > Workflow > Approval levels > Approval levels (B1): the switch of the one contract baseline. */
export function ContractBaselineSettingsCard() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useContractBaselineSettings(), set = useSetContractBaselineSettings();
  const [draft, setDraft] = useState<boolean | null>(null);
  const [open, setOpen] = useState(false);
  if (!q.data) return <QueryFallback queries={[q]} testid="cb-loading" />;
  const cur = q.data;
  const v = draft ?? cur.boq_wins;
  const dirty = v !== cur.boq_wins;
  const ro = !cur.can_edit;
  return (
    <section className="card mt-4 space-y-4 p-4" data-testid="page-contract-baseline-settings">
      <div><h2 className="font-bold">{t('contractBaseline.title')}</h2><p className="text-sm text-mute">{t('contractBaseline.note')}</p></div>
      <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" data-testid="cb-boq-wins" checked={v} disabled={ro} onChange={(e) => setDraft(e.target.checked)} />
        <span><span className="font-semibold">{t('contractBaseline.boq_wins')}</span><span className="block text-xs text-mute">{t('contractBaseline.boq_wins_note')}</span></span></label>
      {!ro && <UnsavedGuard scope="settings" dirty={dirty} needsReason label={t('ui.guard_settings')}
        onSave={(reason) => new Promise<boolean>((res) => set.mutate({ version: cur.version, boq_wins: v, reason }, { onSuccess: () => { setDraft(null); res(true); }, onError: () => res(false) }))} />}
      {ro ? <p className="text-sm text-mute" data-testid="cb-readonly">{t('contractBaseline.readonly')}</p>
        : <button className="btn btn-accent" data-testid="cb-save" disabled={!dirty} onClick={() => setOpen(true)}>{t('common.save')}</button>}
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="cb-dialog" title={t('contractBaseline.title')} busy={set.isPending} error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) => set.mutate({ version: cur.version, boq_wins: v, reason }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setDraft(null); } })}>
          <p className="text-sm text-mute">{t('contractBaseline.confirm')}</p>
        </FormDialog>
      )}
    </section>
  );
}
