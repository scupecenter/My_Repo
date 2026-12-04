import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMatReconSettings, useSetMatReconSettings } from '@/api/matRecon';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { UnsavedGuard } from '@/lib/unsavedGuard';

/** Settings > Registers > Derived values (B2): computed reconciliation (ON by default) and the optional per-site Contract Quantities breakdown (OFF by default). */
export function MatReconSettingsCard() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useMatReconSettings(), set = useSetMatReconSettings();
  const [draft, setDraft] = useState<{ computed: boolean; per_site_boq: boolean } | null>(null);
  const [open, setOpen] = useState(false);
  if (!q.data) return <QueryFallback queries={[q]} testid="matrecon-loading" />;
  const cur = q.data;
  const v = draft ?? { computed: cur.computed, per_site_boq: cur.per_site_boq };
  const dirty = v.computed !== cur.computed || v.per_site_boq !== cur.per_site_boq;
  const ro = !cur.can_edit;
  const save = (reason: string, done: (ok: boolean) => void) => set.mutate({ version: cur.version, ...v, reason }, { onSuccess: () => { setDraft(null); done(true); }, onError: () => done(false) });
  return (
    <section className="card mt-4 space-y-4 p-4" data-testid="page-mat-recon-settings">
      <div><h2 className="font-bold">{t('matRecon.settings_title')}</h2><p className="text-sm text-mute">{t('matRecon.settings_note')}</p></div>
      <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" data-testid="matrecon-computed" checked={v.computed} disabled={ro} onChange={(e) => setDraft({ ...v, computed: e.target.checked })} />
        <span><span className="font-semibold">{t('matRecon.computed')}</span><span className="block text-xs text-mute">{t('matRecon.computed_note')}</span></span></label>
      <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" data-testid="matrecon-per-site" checked={v.per_site_boq} disabled={ro} onChange={(e) => setDraft({ ...v, per_site_boq: e.target.checked })} />
        <span><span className="font-semibold">{t('matRecon.per_site_boq')}</span><span className="block text-xs text-mute">{t('matRecon.per_site_boq_note')}</span></span></label>
      {!ro && <UnsavedGuard scope="settings" dirty={dirty} needsReason label={t('ui.guard_settings')} onSave={(reason) => new Promise<boolean>((res) => save(reason, res))} />}
      {ro ? <p className="text-sm text-mute" data-testid="matrecon-readonly">{t('matRecon.readonly')}</p>
        : <button className="btn btn-accent" data-testid="matrecon-save" disabled={!dirty} onClick={() => setOpen(true)}>{t('common.save')}</button>}
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="matrecon-dialog" title={t('matRecon.settings_title')} busy={set.isPending} error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) => set.mutate({ version: cur.version, ...v, reason }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setDraft(null); } })}>
          <p className="text-sm text-mute">{t('matRecon.confirm')}</p>
        </FormDialog>
      )}
    </section>
  );
}
