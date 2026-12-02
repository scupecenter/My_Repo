import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useInvoiceMatchRuleSettings, useSetInvoiceMatchRuleSettings } from '@/api/invoiceMatchRule';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { UnsavedGuard } from '@/lib/unsavedGuard';

/** Settings > Screens > Finance hub (I2): the switch that refuses approving an over-billed invoice. Off by default (the match only warns). */
export function InvoiceMatchRuleSettingsCard() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useInvoiceMatchRuleSettings(), set = useSetInvoiceMatchRuleSettings();
  const [draft, setDraft] = useState<boolean | null>(null);
  const [open, setOpen] = useState(false);
  if (!q.data) return <QueryFallback queries={[q]} testid="cb-loading" />;
  const cur = q.data;
  const v = draft ?? cur.block_approval;
  const dirty = v !== cur.block_approval;
  const ro = !cur.can_edit;
  return (
    <section className="card mt-4 space-y-4 p-4" data-testid="page-invoice-match-rule-settings">
      <div><h2 className="font-bold">{t('invoiceMatchRule.title')}</h2><p className="text-sm text-mute">{t('invoiceMatchRule.note')}</p></div>
      <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" data-testid="cb-block-approval" checked={v} disabled={ro} onChange={(e) => setDraft(e.target.checked)} />
        <span><span className="font-semibold">{t('invoiceMatchRule.block_approval')}</span><span className="block text-xs text-mute">{t('invoiceMatchRule.block_approval_note')}</span></span></label>
      {!ro && <UnsavedGuard scope="settings" dirty={dirty} needsReason label={t('ui.guard_settings')}
        onSave={(reason) => new Promise<boolean>((res) => set.mutate({ version: cur.version, block_approval: v, reason }, { onSuccess: () => { setDraft(null); res(true); }, onError: () => res(false) }))} />}
      {ro ? <p className="text-sm text-mute" data-testid="cb-readonly">{t('invoiceMatchRule.readonly')}</p>
        : <button className="btn btn-accent" data-testid="cb-save" disabled={!dirty} onClick={() => setOpen(true)}>{t('common.save')}</button>}
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="cb-dialog" title={t('invoiceMatchRule.title')} busy={set.isPending} error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) => set.mutate({ version: cur.version, block_approval: v, reason }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setDraft(null); } })}>
          <p className="text-sm text-mute">{t('invoiceMatchRule.confirm')}</p>
        </FormDialog>
      )}
    </section>
  );
}
