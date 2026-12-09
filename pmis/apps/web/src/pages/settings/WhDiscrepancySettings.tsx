import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSetWhDiscrepancySettings, useWhDiscrepancySettings } from '@/api/whDiscrepancy';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { UnsavedGuard } from '@/lib/unsavedGuard';

type Draft = { enabled: boolean; reasons: string[] };

/** Settings > Columns > Warehouse (a): quality inspection on receipt. Off by default. Nothing here changes the stock rules. */
export function WhDiscrepancySettingsCard() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useWhDiscrepancySettings(), set = useSetWhDiscrepancySettings();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [open, setOpen] = useState(false);
  const [add, setAdd] = useState('');
  if (!q.data) return <QueryFallback queries={[q]} testid="whd-loading" />;
  const cur = q.data;
  const base: Draft = { enabled: cur.enabled, reasons: cur.reasons };
  const v = draft ?? base;
  const dirty = JSON.stringify(v) !== JSON.stringify(base);
  const ro = !cur.can_edit;
  const patch = (p: Partial<Draft>) => setDraft({ ...v, ...p });
  const addReason = () => { const n = add.trim(); if (n === '' || v.reasons.some((x) => x.toLowerCase() === n.toLowerCase())) return; patch({ reasons: [...v.reasons, n] }); setAdd(''); };
  return (
    <section className="card mt-4 space-y-4 p-4" data-testid="page-wh-disc">
      <div><h2 className="font-bold">{t('whDisc.title_s')}</h2><p className="text-sm text-mute">{t('whDisc.note_s')}</p></div>
      <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" data-testid="whd-enabled" checked={v.enabled} disabled={ro} onChange={(e) => patch({ enabled: e.target.checked })} />
        <span className="font-semibold">{t('whDisc.enabled')}</span></label>
      <div className="space-y-2">
        <h3 className="text-sm font-semibold">{t('whDisc.reasons_h')}</h3>
        <ul className="flex flex-wrap gap-2" data-testid="whd-reasons">
          {v.reasons.map((x) => (<li key={x} className="chip">{x}{!ro && <button type="button" className="ms-1" aria-label={t('whDisc.remove')} onClick={() => patch({ reasons: v.reasons.filter((y) => y !== x) })}>×</button>}</li>))}
        </ul>
        {!ro && (<div className="flex gap-2">
          <input className="input" aria-label={t('whDisc.reason_ph')} placeholder={t('whDisc.reason_ph')} maxLength={40} value={add} onChange={(e) => setAdd(e.target.value)} />
          <button type="button" className="btn" onClick={addReason}>{t('whDisc.add')}</button></div>)}
      </div>
      {!ro && <UnsavedGuard scope="settings" dirty={dirty} needsReason label={t('ui.guard_settings')}
        onSave={(reason) => new Promise<boolean>((res) => set.mutate({ version: cur.version, ...v, reason }, { onSuccess: () => { setDraft(null); res(true); }, onError: () => res(false) }))} />}
      {ro ? <p className="text-sm text-mute" data-testid="whd-readonly">{t('whDisc.readonly')}</p>
        : <button className="btn btn-accent" data-testid="whd-save" disabled={!dirty} onClick={() => setOpen(true)}>{t('common.save')}</button>}
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="whd-dialog" title={t('whDisc.title_s')} busy={set.isPending} error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) => set.mutate({ version: cur.version, ...v, reason }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setDraft(null); } })}>
          <p className="text-sm text-mute">{t('whDisc.confirm')}</p>
        </FormDialog>
      )}
    </section>
  );
}
