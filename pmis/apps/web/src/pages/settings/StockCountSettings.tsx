import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError } from '@/api/client';
import { useSetStockCount, useStockCountSetting } from '@/api/stockCount';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';

/**
 * Settings, Registers (migration 1459, contract 0.15.1459): the warehouse stock count switch. Off by default; while it is on the Stock tab of the
 * Warehouse page shows the count button. System Admin only; saving needs a reason and step-up.
 */
export function StockCountSettings() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useStockCountSetting(), set = useSetStockCount();
  const [draft, setDraft] = useState<boolean | null>(null);
  const [open, setOpen] = useState(false);
  if (q.isError && q.error instanceof ApiError && q.error.status === 403) return null;
  if (!q.data) return <QueryFallback queries={[q]} testid="stock-count-loading" />;
  const cur = q.data;
  const d = draft ?? cur.enabled;
  const dirty = draft !== null && draft !== cur.enabled;
  return (
    <section className="card space-y-3 p-4" data-testid="page-stock-count">
      <h2 className="font-bold">{t('count.settings_title')}</h2>
      <p className="text-sm text-mute">{t('count.settings_note')}</p>
      <p className="mono text-xs text-mute" data-testid="stock-count-version">{t('scopeMatch.version', { version: cur.version })}{dirty && <span className="chip ms-2">{t('scopeMatch.unsaved')}</span>}</p>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" data-testid="stock-count-enabled" checked={d} onChange={(e) => setDraft(e.target.checked)} />{t('count.enabled')}</label>
      <button className="btn btn-accent" data-testid="stock-count-save" disabled={!dirty} onClick={() => setOpen(true)}>{t('common.save')}</button>
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="stock-count-dialog" title={t('count.settings_title')} busy={set.isPending} error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) => set.mutate({ version: cur.version, reason, enabled: d }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setDraft(null); } })}>
          <p className="text-sm text-mute">{t('count.confirm_note')}</p>
        </FormDialog>
      )}
    </section>
  );
}
