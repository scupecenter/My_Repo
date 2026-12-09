import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSites } from '@/api/sites';
import { useSaveWarehouseBin, useWarehouseBins } from '@/api/warehouseBins';
import { errText, FormDialog } from '@/components/FormDialog';
import { useToast } from '@/components/Toast';

const NO_FILTER = { q: '', region_id: '', scenario: '', overall_status: '', stage_code: '' };

/** The bin or shelf of an item per store (migration 7271). Shows only while the setting is on; admins set or clear one store at a time. */
export function ItemBinsButton({ item, admin }: { item: { id: string; code: string }; admin: boolean }) {
  const { t } = useTranslation();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [site, setSite] = useState('');
  const [bin, setBin] = useState('');
  const [sq, setSq] = useState('');
  const bins = useWarehouseBins(item.id, open);
  const sites = useSites({ ...NO_FILTER, q: sq }, open && admin);
  const save = useSaveWarehouseBin();
  const options = (sites.data?.pages ?? []).flatMap((p) => p.items);
  return (
    <>
      <button type="button" className="btn" data-testid={`wh-bins-${item.code}`} onClick={() => setOpen(true)}>{t('wh.bins_button')}</button>
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="wh-bins-edit-dialog" title={t('wh.bins_for', { code: item.code })} busy={save.isPending} disabled={!admin || !site} error={save.isError ? errText(save.error, t) : null}
          onSubmit={(reason) => save.mutate({ item_id: item.id, site_id: site, bin_location: bin, reason }, { onSuccess: () => { toast(t('settings.audited')); setBin(''); } })}>
          <ul className="space-y-1 text-sm" data-testid="wh-bins-list">
            {(bins.data?.items ?? []).map((b) => (
              <li key={b.site_id} className="flex items-center gap-2"><span className="mono">{b.site_code}</span><span className="flex-1">{b.bin_location}</span>
                {admin && <button type="button" className="btn px-2 py-0.5" onClick={() => { setSite(b.site_id); setBin(b.bin_location); }}>{t('wh.edit')}</button>}</li>))}
            {bins.data && bins.data.items.length === 0 && <li className="text-mute">{t('wh.bins_none')}</li>}
          </ul>
          {admin && (
            <div className="mt-2 space-y-2">
              <input className="input" aria-label={t('wh.bins_find_site')} placeholder={t('wh.bins_find_site')} data-testid="wh-bins-site-q" value={sq} onChange={(e) => setSq(e.target.value)} />
              <select className="input" aria-label={t('wh.bins_store')} data-testid="wh-bins-site" value={site} onChange={(e) => setSite(e.target.value)}>
                <option value="">{t('wh.bins_store')}</option>
                {options.map((s) => <option key={s.id} value={s.id}>{s.site_code} {s.name}</option>)}
              </select>
              <input className="input" dir="ltr" maxLength={60} aria-label={t('wh.bins_bin')} placeholder={t('wh.bins_bin')} data-testid="wh-bins-bin" value={bin} onChange={(e) => setBin(e.target.value)} />
              <p className="text-xs text-mute">{t('wh.bins_clear_hint')}</p>
            </div>
          )}
        </FormDialog>
      )}
    </>
  );
}
