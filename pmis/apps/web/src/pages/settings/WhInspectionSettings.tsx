import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSetWhInspection, useWhInspection } from '@/api/whInspection';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { UnsavedGuard } from '@/lib/unsavedGuard';

type Draft = { enabled: boolean; inspect_retro: boolean; reject_reasons: string[] };

/** Settings > Columns > Warehouse (a): quality inspection on receipt. Off by default. Nothing here changes the stock rules. */
export function WhInspectionSettingsCard() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useWhInspection(), set = useSetWhInspection();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [open, setOpen] = useState(false);
  const [add, setAdd] = useState('');
  if (!q.data) return <QueryFallback queries={[q]} testid="whi-loading" />;
  const cur = q.data;
  const base: Draft = { enabled: cur.enabled, inspect_retro: cur.inspect_retro, reject_reasons: cur.reject_reasons };
  const v = draft ?? base;
  const dirty = JSON.stringify(v) !== JSON.stringify(base);
  const ro = !cur.can_edit;
  const patch = (p: Partial<Draft>) => setDraft({ ...v, ...p });
  const addReason = () => { const n = add.trim(); if (n === '' || v.reject_reasons.some((x) => x.toLowerCase() === n.toLowerCase())) return; patch({ reject_reasons: [...v.reject_reasons, n] }); setAdd(''); };
  return (
    <section className="card mt-4 space-y-4 p-4" data-testid="page-wh-inspection">
      <div><h2 className="font-bold">{t('whInspection.title')}</h2><p className="text-sm text-mute">{t('whInspection.note')}</p></div>
      <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" data-testid="whi-enabled" checked={v.enabled} disabled={ro} onChange={(e) => patch({ enabled: e.target.checked })} />
        <span className="font-semibold">{t('whInspection.enabled')}</span></label>
      <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" data-testid="whi-retro" checked={v.inspect_retro} disabled={ro} onChange={(e) => patch({ inspect_retro: e.target.checked })} />
        <span><span className="font-semibold">{t('whInspection.retro')}</span><span className="block text-xs text-mute">{t('whInspection.retro_note')}</span></span></label>
      <div className="space-y-2">
        <h3 className="text-sm font-semibold">{t('whInspection.reasons')}</h3>
        <ul className="flex flex-wrap gap-2" data-testid="whi-reasons">
          {v.reject_reasons.map((x) => (<li key={x} className="chip">{x}{!ro && <button type="button" className="ms-1" aria-label={t('whInspection.remove')} onClick={() => patch({ reject_reasons: v.reject_reasons.filter((y) => y !== x) })}>×</button>}</li>))}
        </ul>
        {!ro && (<div className="flex gap-2">
          <input className="input" aria-label={t('whInspection.reason_ph')} placeholder={t('whInspection.reason_ph')} maxLength={40} value={add} onChange={(e) => setAdd(e.target.value)} />
          <button type="button" className="btn" onClick={addReason}>{t('whInspection.add')}</button></div>)}
      </div>
      {!ro && <UnsavedGuard scope="settings" dirty={dirty} needsReason label={t('ui.guard_settings')}
        onSave={(reason) => new Promise<boolean>((res) => set.mutate({ version: cur.version, ...v, reason }, { onSuccess: () => { setDraft(null); res(true); }, onError: () => res(false) }))} />}
      {ro ? <p className="text-sm text-mute" data-testid="whi-readonly">{t('whInspection.readonly')}</p>
        : <button className="btn btn-accent" data-testid="whi-save" disabled={!dirty} onClick={() => setOpen(true)}>{t('common.save')}</button>}
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="whi-dialog" title={t('whInspection.title')} busy={set.isPending} error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) => set.mutate({ version: cur.version, ...v, reason }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setDraft(null); } })}>
          <p className="text-sm text-mute">{t('whInspection.confirm')}</p>
        </FormDialog>
      )}
    </section>
  );
}
