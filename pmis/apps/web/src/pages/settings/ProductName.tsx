import { useState } from 'react';
import { QueryFallback } from '@/components/States';
import { UnsavedGuard } from '@/lib/unsavedGuard';
import { useTranslation } from 'react-i18next';
import { useSetProductName, useUiProductName } from '@/api/productName';
import { useMe } from '@/api/hooks';
import { errText, FormDialog } from '@/components/FormDialog';
import { canEditDisplayDefaults } from '@/components/TableStandard';
import { useToast } from '@/components/Toast';
import { fieldErrors } from '@/lib/fields';
import { FieldErr } from './Calendar';

/**
 * Administration > Settings > Identity: the product name (owner decision 2026-12-02, migration 1821, contract 0.15.1821). User-visible text names the
 * product from it (default PMIS); the calendar feeds name their calendar from it. Saved by a System Admin or an all-regions delegate of admin.settings,
 * with a reason, If-Match and an audit row (before and after).
 */
export function ProductName() {
  const { t } = useTranslation();
  const toast = useToast();
  const me = useMe(true).data;
  const q = useUiProductName(), save = useSetProductName();
  const [f, setF] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const can = canEditDisplayDefaults(me);
  const errs = fieldErrors(save.error);
  if (q.isError) return <p role="alert" className="card p-4 text-lateInk" data-testid="product-name-error">{errText(q.error, t)}</p>;
  if (!q.data) return <QueryFallback queries={[q]} />;
  const v = f ?? q.data.product_name;
  return (
    <section className="card space-y-4 p-4" data-testid="page-product-name">
      <div>
        <h2 className="font-bold">{t('productName.title')}</h2>
        <p className="text-sm text-mute">{t('productName.note')}</p>
      </div>
      <label className="block max-w-md text-sm font-semibold">{t('productName.field')}
        <input className="input mt-1 font-normal" data-testid="product-name-input" disabled={!can} maxLength={60}
          value={v} onChange={(e) => setF(e.target.value)} />
      </label>
      <FieldErr errs={errs} path="/product_name" />
      <p className="text-xs text-mute">{t('productName.hint')}</p>
      {q.data.updated_by && <p className="text-xs text-mute" data-testid="product-name-updated">{t('productName.updated', { name: q.data.updated_by.display_name, at: q.data.updated_at ?? '' })}</p>}
      {can ? (
        <div className="flex gap-2">
          <button type="button" className="btn btn-accent" data-testid="product-name-save" disabled={!f} onClick={() => setOpen(true)}>{t('common.save')}</button>
          <button type="button" className="btn" data-testid="product-name-discard" disabled={!f} onClick={() => setF(null)}>{t('common.cancel')}</button>
        </div>
      ) : <p className="text-sm text-mute" data-testid="product-name-read-only">{t('productName.read_only')}</p>}
      <UnsavedGuard scope="settings" dirty={!!f} needsReason label={t('ui.guard_settings')} onSave={(reason) => new Promise<boolean>((res) => save.mutate({ product_name: v, reason, version: q.data.version }, { onSuccess: () => res(true), onError: () => res(false) }))} />
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="product-name-dialog" title={t('productName.title')} busy={save.isPending} error={save.isError && !Object.keys(errs).length ? errText(save.error, t) : null}
          onSubmit={(reason) => save.mutate({ product_name: v, reason, version: q.data.version }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setF(null); } })} />
      )}
    </section>
  );
}
