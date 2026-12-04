import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSetWhSscc, useWhSscc, type WhSsccInput } from '@/api/whSscc';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { UnsavedGuard } from '@/lib/unsavedGuard';

type Draft = Omit<WhSsccInput, 'reason'>;
const BOOLS = ['enabled', 'scan_receive', 'scan_serials', 'scan_cartons', 'manual_entry', 'show_contents', 'block_receive_with_gaps'] as const;

/** Settings > Columns > Warehouse: SSCC pallet labels and scan to receive. Everything is a switch or a value, all OFF or empty by default. */
export function WhSsccSettingsCard() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useWhSscc(), set = useSetWhSscc();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [open, setOpen] = useState(false);
  if (!q.data) return <QueryFallback queries={[q]} testid="whsc-loading" />;
  const c = q.data;
  const base: Draft = { enabled: c.enabled, company_prefix: c.company_prefix, extension_digit: c.extension_digit, label_size: c.label_size as Draft['label_size'], show_contents: c.show_contents,
    scan_receive: c.scan_receive, scan_serials: c.scan_serials, scan_cartons: c.scan_cartons, manual_entry: c.manual_entry, over_scan: c.over_scan as Draft['over_scan'], block_receive_with_gaps: c.block_receive_with_gaps };
  const v = draft ?? base;
  const dirty = JSON.stringify(v) !== JSON.stringify(base);
  const ro = !c.can_edit;
  const bad = !/^([0-9]{7,10})?$/.test(v.company_prefix) || !/^[0-9]$/.test(v.extension_digit);
  const patch = (p: Partial<Draft>) => setDraft({ ...v, ...p });
  const save = (reason: string, done?: () => void) => new Promise<boolean>((res) => set.mutate({ version: c.version, ...v, reason }, { onSuccess: () => { setDraft(null); done?.(); res(true); }, onError: () => res(false) }));
  return (
    <section className="card mt-4 space-y-4 p-4" data-testid="page-wh-sscc">
      <div><h2 className="font-bold">{t('whsc.title')}</h2><p className="text-sm text-mute">{t('whsc.note')}</p></div>
      {BOOLS.map((k) => (
        <label key={k} className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" data-testid={`whsc-${k}`} checked={v[k]} disabled={ro} onChange={(e) => patch({ [k]: e.target.checked })} />
          <span><span className="font-semibold">{t(`whsc.${k}`)}</span><span className="block text-xs text-mute">{t(`whsc.${k}_note`)}</span></span></label>
      ))}
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="text-sm"><span className="font-semibold">{t('whsc.company_prefix')}</span>
          <input className="input mt-1 w-full" dir="ltr" inputMode="numeric" data-testid="whsc-prefix" maxLength={10} value={v.company_prefix} disabled={ro} onChange={(e) => patch({ company_prefix: e.target.value.replace(/[^0-9]/g, '') })} />
          <span className="block text-xs text-mute">{t('whsc.company_prefix_note')}</span></label>
        <label className="text-sm"><span className="font-semibold">{t('whsc.extension_digit')}</span>
          <input className="input mt-1 w-full" dir="ltr" inputMode="numeric" data-testid="whsc-ext" maxLength={1} value={v.extension_digit} disabled={ro} onChange={(e) => patch({ extension_digit: e.target.value.replace(/[^0-9]/g, '') })} /></label>
        <label className="text-sm"><span className="font-semibold">{t('whsc.label_size')}</span>
          <select className="input mt-1 w-full" data-testid="whsc-size" value={v.label_size} disabled={ro} onChange={(e) => patch({ label_size: e.target.value as Draft['label_size'] })}>
            {(['a6', 'a5', 'a4', 'l100x150'] as const).map((s) => <option key={s} value={s}>{t(`whsc.size_${s}`)}</option>)}</select></label>
        <label className="text-sm"><span className="font-semibold">{t('whsc.over_scan')}</span>
          <select className="input mt-1 w-full" data-testid="whsc-over" value={v.over_scan} disabled={ro} onChange={(e) => patch({ over_scan: e.target.value as Draft['over_scan'] })}>
            <option value="warn">{t('whsc.over_warn')}</option><option value="block">{t('whsc.over_block')}</option></select></label>
      </div>
      {bad && <p role="alert" className="text-sm text-lateInk" data-testid="whsc-bad">{t('whsc.bad')}</p>}
      {!ro && <UnsavedGuard scope="settings" dirty={dirty} needsReason label={t('ui.guard_settings')} onSave={(reason) => save(reason)} />}
      {ro ? <p className="text-sm text-mute" data-testid="whsc-readonly">{t('whsc.readonly')}</p>
        : <button className="btn btn-accent" data-testid="whsc-save" disabled={!dirty || bad} onClick={() => setOpen(true)}>{t('common.save')}</button>}
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="whsc-dialog" title={t('whsc.title')} busy={set.isPending} error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) => { void save(reason, () => { toast(t('settings.audited')); setOpen(false); }); }}>
          <p className="text-sm text-mute">{t('whsc.confirm')}</p>
        </FormDialog>
      )}
    </section>
  );
}
