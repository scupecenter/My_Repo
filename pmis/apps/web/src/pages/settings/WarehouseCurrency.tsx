import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useWarehouseCurrency, useSetWarehouseCurrency } from '@/api/settings';
import { errText, FormDialog } from '@/components/FormDialog';
import { useToast } from '@/components/Toast';
import { fieldErrors } from '@/lib/fields';
import { FieldErr } from './Calendar';

/** The common ISO 4217 choices. The setting accepts any well-formed three-letter code; this list is a shortcut, not a limit. */
const CODES = ['LYD', 'USD', 'EUR', 'GBP', 'TND', 'DZD', 'EGP', 'SAR', 'AED', 'TRY'];

/**
 * Settings > Registers > Warehouse currency (0.15.3823, migration 3823): the currency labelling the warehouse unit costs and stock values.
 * It converts nothing: every stored amount keeps its number and takes this label, in the whole history. A System Admin changes it with a
 * reason, If-Match and an audit row like the other settings.
 */
export function WarehouseCurrency() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useWarehouseCurrency(), save = useSetWarehouseCurrency();
  const [code, setCode] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const can = !!q.data?.can_edit;
  const errs = fieldErrors(save.error);
  if (q.isError) return <p role="alert" className="card p-4 text-lateInk" data-testid="whc-error">{errText(q.error, t)}</p>;
  if (!q.data) return <p className="text-mute">{t('common.loading')}</p>;
  const v = code ?? q.data.code;
  const options = CODES.includes(v) ? CODES : [v, ...CODES];
  return (
    <section className="card space-y-3 p-4" data-testid="page-whc">
      <div><h2 className="font-bold">{t('wh.cur_title')}</h2><p className="text-sm text-mute">{t('wh.cur_hint')}</p></div>
      <label className="flex items-center gap-2 text-sm">
        {t('wh.cur_code')}
        <select className="input" disabled={!can} data-testid="whc-code" value={v} onChange={(e) => setCode(e.target.value)}>
          {options.map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
      </label>
      <FieldErr errs={errs} path="/code" />
      {can ? (
        <div className="flex gap-2">
          <button type="button" className="btn btn-accent" data-testid="whc-save" disabled={code === null || code === q.data.code} onClick={() => setOpen(true)}>{t('common.save')}</button>
          <button type="button" className="btn" data-testid="whc-discard" disabled={code === null} onClick={() => setCode(null)}>{t('common.cancel')}</button>
        </div>
      ) : <p className="text-sm text-mute" data-testid="whc-read-only">{t('tstd.settings_read_only')}</p>}
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="whc-dialog" title={t('wh.cur_title')} busy={save.isPending} error={save.isError && !Object.keys(errs).length ? errText(save.error, t) : null}
          onSubmit={(reason) => save.mutate({ code: v, reason, version: q.data.version }, { onSuccess: () => { toast(t('wh.cur_saved')); setOpen(false); setCode(null); } })} />
      )}
    </section>
  );
}
