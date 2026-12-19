import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSetWhInbound, useWhInbound, useWhInboundReport } from '@/api/whInbound';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { UnsavedGuard } from '@/lib/unsavedGuard';

const CODES = ['shipment_no', 'invoice_no', 'bol_awb_no', 'ship_date'] as const;
type Draft = { enabled: boolean; required: string[] };

/**
 * Settings > Columns > Warehouse (P1): the inbound shipment data of a receipt. Every field is optional and nothing is refused for missing data; the setting
 * says which fields make a receipt complete, and the report lists the receipts that are not.
 */
export function WhInboundSettingsCard() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useWhInbound(), set = useSetWhInbound(), rep = useWhInboundReport();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [open, setOpen] = useState(false);
  if (!q.data) return <QueryFallback queries={[q]} testid="whi-loading" />;
  const cur = q.data;
  const base: Draft = { enabled: cur.enabled, required: cur.required };
  const v = draft ?? base;
  const dirty = JSON.stringify({ e: v.enabled, r: [...v.required].sort() }) !== JSON.stringify({ e: base.enabled, r: [...base.required].sort() });
  const ro = !cur.can_edit;
  const toggle = (c: string) => setDraft({ ...v, required: v.required.includes(c) ? v.required.filter((x) => x !== c) : [...v.required, c] });
  return (
    <section className="card mt-4 space-y-4 p-4" data-testid="page-wh-inbound">
      <div><h2 className="font-bold">{t('whInbound.title')}</h2><p className="text-sm text-mute">{t('whInbound.note')}</p></div>
      <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" data-testid="whi-enabled" checked={v.enabled} disabled={ro} onChange={(e) => setDraft({ ...v, enabled: e.target.checked })} />
        <span><span className="font-semibold">{t('whInbound.enabled')}</span><span className="block text-xs text-mute">{t('whInbound.enabled_note')}</span></span></label>
      <fieldset className="space-y-1">
        <legend className="text-sm font-semibold">{t('whInbound.required')}</legend>
        {CODES.map((c) => (
          <label key={c} className="flex items-center gap-2 text-sm"><input type="checkbox" data-testid={`whi-req-${c}`} checked={v.required.includes(c)} disabled={ro} onChange={() => toggle(c)} />{t(`whInbound.${c}`)}</label>
        ))}
      </fieldset>
      {!ro && <UnsavedGuard scope="settings" dirty={dirty} needsReason label={t('ui.guard_settings')}
        onSave={(reason) => new Promise<boolean>((res) => set.mutate({ version: cur.version, ...v, required: v.required as WhInboundRequired, reason }, { onSuccess: () => { setDraft(null); res(true); }, onError: () => res(false) }))} />}
      {ro ? <p className="text-sm text-mute" data-testid="whi-readonly">{t('whInbound.readonly')}</p>
        : <button className="btn btn-accent" data-testid="whi-save" disabled={!dirty} onClick={() => setOpen(true)}>{t('common.save')}</button>}
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="whi-dialog" title={t('whInbound.title')} busy={set.isPending} error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) => set.mutate({ version: cur.version, ...v, required: v.required as WhInboundRequired, reason }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setDraft(null); } })}>
          <p className="text-sm text-mute">{t('whInbound.confirm')}</p>
        </FormDialog>
      )}
      <div className="space-y-2">
        <h3 className="text-sm font-semibold">{t('whInbound.report')}</h3>
        {!rep.data ? <QueryFallback queries={[rep]} testid="whi-rep-loading" /> : (
          <>
            <p className="text-sm text-mute" data-testid="whi-summary">{rep.data.items.length === 0 ? t('whInbound.none') : t('whInbound.summary', { n: rep.data.incomplete, total: rep.data.total })}</p>
            {rep.data.items.length > 0 && (
              <div className="overflow-x-auto"><table className="w-full text-start text-sm" data-testid="whi-rep">
                <thead><tr><th className="p-2">{t('whInbound.doc')}</th><th className="p-2">{t('whInbound.date')}</th><th className="p-2">{t('whInbound.missing')}</th></tr></thead>
                <tbody>{rep.data.items.map((r) => (
                  <tr key={r.record_id} className="border-t border-line"><td className="p-2">{r.doc_no ?? '—'}</td><td className="p-2">{r.doc_date ?? '—'}</td>
                    <td className="p-2">{r.missing.map((c) => t(`whInbound.${c}`, c)).join(', ')}</td></tr>))}</tbody>
              </table></div>
            )}
          </>
        )}
      </div>
    </section>
  );
}
type WhInboundRequired = ('shipment_no' | 'invoice_no' | 'bol_awb_no' | 'ship_date')[];
