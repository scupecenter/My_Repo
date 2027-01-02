import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError } from '@/api/client';
import { useSetPoReceiptCheck, usePoReceiptCheckSetting } from '@/api/poReceipt';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { UnsavedGuard } from '@/lib/unsavedGuard';

/**
 * Settings, Registers (migration 1484, contract 0.15.1484): the receipt-vs-order check switch. Off by default; while it is on, a receipt that names a
 * Procurement order is checked against the order lines and the order shows its derived received status. System Admin only; saving needs a reason and step-up.
 */
export function PoReceiptCheckSettings() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = usePoReceiptCheckSetting(), set = useSetPoReceiptCheck();
  const [draft, setDraft] = useState<boolean | null>(null);
  const [open, setOpen] = useState(false);
  if (q.isError && q.error instanceof ApiError && q.error.status === 403) return null;
  if (!q.data) return <QueryFallback queries={[q]} testid="po-receipt-check-loading" />;
  const cur = q.data;
  const d = draft ?? cur.enabled;
  const dirty = draft !== null && draft !== cur.enabled;
  return (
    <section className="card space-y-3 p-4" data-testid="page-po-receipt-check">
      <h2 className="font-bold">{t('poRcpt.settings_title')}</h2>
      <p className="text-sm text-mute">{t('poRcpt.settings_note')}</p>
      <p className="mono text-xs text-mute" data-testid="po-receipt-check-version">{t('scopeMatch.version', { version: cur.version })}{dirty && <span className="chip ms-2">{t('scopeMatch.unsaved')}</span>}</p>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" data-testid="po-receipt-check-enabled" checked={d} onChange={(e) => setDraft(e.target.checked)} />{t('poRcpt.enabled')}</label>
      <UnsavedGuard scope="settings" dirty={dirty} needsReason label={t('poRcpt.settings_title')}
        onSave={(reason) => new Promise<boolean>((res) => set.mutate({ version: cur.version, reason, enabled: d }, { onSuccess: () => { setDraft(null); res(true); }, onError: () => res(false) }))} />
      <button className="btn btn-accent" data-testid="po-receipt-check-save" disabled={!dirty} onClick={() => setOpen(true)}>{t('common.save')}</button>
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="po-receipt-check-dialog" title={t('poRcpt.settings_title')} busy={set.isPending} error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) => set.mutate({ version: cur.version, reason, enabled: d }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setDraft(null); } })}>
          <p className="text-sm text-mute">{t('poRcpt.confirm_note')}</p>
        </FormDialog>
      )}
    </section>
  );
}
