import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSetWhAsnSettings, useWhAsnSettings } from '@/api/whAsn';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { UnsavedGuard } from '@/lib/unsavedGuard';

type Draft = { enabled: boolean; tolerance_pct: number };

/** Settings > Columns > Warehouse (a): quality inspection on receipt. Off by default. Nothing here changes the stock rules. */
export function WhAsnSettingsCard() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useWhAsnSettings(), set = useSetWhAsnSettings();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [open, setOpen] = useState(false);
    if (!q.data) return <QueryFallback queries={[q]} testid="wha-loading" />;
  const cur = q.data;
  const base: Draft = { enabled: cur.enabled, tolerance_pct: cur.tolerance_pct };
  const v = draft ?? base;
  const dirty = JSON.stringify(v) !== JSON.stringify(base);
  const ro = !cur.can_edit;
  const patch = (p: Partial<Draft>) => setDraft({ ...v, ...p });
  return (
    <section className="card mt-4 space-y-4 p-4" data-testid="page-wh-asn">
      <div><h2 className="font-bold">{t('whAsn.title_s')}</h2><p className="text-sm text-mute">{t('whAsn.note_s')}</p></div>
      <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" data-testid="wha-enabled" checked={v.enabled} disabled={ro} onChange={(e) => patch({ enabled: e.target.checked })} />
        <span className="font-semibold">{t('whAsn.enabled')}</span></label>
      <label className="block text-sm"><span className="font-semibold">{t('whAsn.tolerance')}</span><span className="block text-xs text-mute">{t('whAsn.tolerance_note')}</span>
        <input type="number" min={0} max={100} step="any" className="input mt-1 w-32" data-testid="wha-tol" value={v.tolerance_pct} disabled={ro} onChange={(e) => patch({ tolerance_pct: Number(e.target.value) })} /></label>
      {!ro && <UnsavedGuard scope="settings" dirty={dirty} needsReason label={t('ui.guard_settings')}
        onSave={(reason) => new Promise<boolean>((res) => set.mutate({ version: cur.version, ...v, reason }, { onSuccess: () => { setDraft(null); res(true); }, onError: () => res(false) }))} />}
      {ro ? <p className="text-sm text-mute" data-testid="wha-readonly">{t('whAsn.readonly')}</p>
        : <button className="btn btn-accent" data-testid="wha-save" disabled={!dirty} onClick={() => setOpen(true)}>{t('common.save')}</button>}
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="wha-dialog" title={t('whAsn.title_s')} busy={set.isPending} error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) => set.mutate({ version: cur.version, ...v, reason }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setDraft(null); } })}>
          <p className="text-sm text-mute">{t('whAsn.confirm')}</p>
        </FormDialog>
      )}
    </section>
  );
}
