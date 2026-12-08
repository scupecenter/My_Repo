import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMe } from '@/api/hooks';
import { useRegions } from '@/api/sites';
import { useSaveStore, useStoreStock, useWhStores, type WhStore } from '@/api/warehouseStores';
import { errText, FormDialog } from '@/components/FormDialog';
import { useToast } from '@/components/Toast';
import { isAdmin } from '@/lib/perm';

/** Warehouse > Stores (WH-10, contract 0.15.1540): the stores of each region. Admins add, edit and switch off; everyone with the Warehouse view reads. Configuration only. */
export function WarehouseStores() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const admin = isAdmin(useMe(true).data);
  const [all, setAll] = useState(false);
  const list = useWhStores(all);
  const regions = useRegions();
  const save = useSaveStore();
  const [stockStore, setStockStore] = useState('');
  const stock = useStoreStock(stockStore);
  const [dlg, setDlg] = useState<{ cur?: WhStore } | null>(null);
  const [f, setF] = useState({ code: '', name_en: '', name_ar: '', region_id: '' });
  const [err, setErr] = useState<string | null>(null);
  const regionName = (id: number) => { const r = (regions.data ?? []).find((x) => x.id === id); return r ? ((i18n.language === 'ar' && r.name_ar) || r.name_en) : String(id); };
  const open = (cur?: WhStore) => { setDlg({ cur }); setF({ code: cur?.code ?? '', name_en: cur?.name_en ?? '', name_ar: cur?.name_ar ?? '', region_id: cur ? String(cur.region_id) : '' }); setErr(null); };
  const bad = !f.code.trim() || !f.name_en.trim() || !f.region_id;
  const submit = (reason: string, active?: boolean) => {
    if (!dlg) return;
    save.mutate({ id: dlg.cur?.id, version: dlg.cur?.version, body: { code: f.code.trim(), name_en: f.name_en.trim(), name_ar: f.name_ar.trim() || null, region_id: Number(f.region_id), ...(active === undefined ? {} : { is_active: active }), reason } }, {
      onSuccess: () => { toast(t('wh.st_saved'), 'ok'); setDlg(null); }, onError: (e) => setErr(errText(e, t)),
    });
  };
  return (
    <div data-testid="wh-stores">
      <p className="mb-3 text-sm text-mute">{t('wh.st_note')}</p>
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" data-testid="wh-st-inactive" checked={all} onChange={(e) => setAll(e.target.checked)} />{t('wh.st_show_off')}</label>
        {admin && <button className="btn btn-accent ms-auto" data-testid="wh-st-new" onClick={() => open()}>{t('wh.st_new')}</button>}
      </div>
      <div className="card overflow-x-auto">
        <table className="w-full text-sm">
          <thead><tr className="border-b border-line bg-card2 text-mute">{['code', 'st_name', 'st_region', 'status'].map((c) => <th key={c} className="px-3 py-2 text-start font-semibold">{t(c === 'code' ? 'wh.code' : c === 'status' ? 'wh.status' : `wh.${c}`)}</th>)}<th /></tr></thead>
          <tbody data-testid="wh-st-list">
            {(list.data?.items ?? []).map((s) => (
              <tr key={s.id} data-testid={`wh-st-${s.code}`} className="border-b border-line">
                <td className="px-3 py-2"><b className="mono">{s.code}</b></td>
                <td className="px-3 py-2">{(i18n.language === 'ar' && s.name_ar) || s.name_en}</td>
                <td className="px-3 py-2">{regionName(s.region_id)}</td>
                <td className="px-3 py-2">{t(s.is_active ? 'wh.active' : 'wh.inactive')}</td>
                <td className="px-3 py-2 text-end">{admin && <button className="btn" data-testid={`wh-st-edit-${s.code}`} onClick={() => open(s)}>{t('common.edit')}</button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {list.isSuccess && !list.data.items.length && <p className="p-6 text-center text-mute" data-testid="wh-st-empty">{t('wh.st_empty')}</p>}
        {list.isError && <p role="alert" className="p-6 text-center text-lateInk">{t('errors.generic')}</p>}
      </div>
      <section className="mt-6" data-testid="wh-ss">
        <h3 className="mb-1 font-semibold">{t('wh.ss_title')}</h3>
        <p className="mb-2 text-sm text-mute">{t('wh.ss_note')}</p>
        <label className="mb-2 block text-sm font-semibold">{t('wh.ss_store')}
          <select className="input ms-2 w-56 font-normal" data-testid="wh-ss-store" value={stockStore} onChange={(e) => setStockStore(e.target.value)}>
            <option value="">{t('wh.ss_all')}</option>
            {(list.data?.items ?? []).map((x) => <option key={x.id} value={x.id}>{x.code}</option>)}
          </select></label>
        <div className="card overflow-x-auto">
          <table className="w-full text-sm">
            <thead><tr className="border-b border-line bg-card2 text-mute">{['code', 'ss_store', 'on_hand', 'reserved', 'available'].map((c) => <th key={c} className="px-3 py-2 text-start font-semibold">{t(c === 'ss_store' ? 'wh.ss_store' : `wh.${c}`)}</th>)}</tr></thead>
            <tbody data-testid="wh-ss-list">
              {(stock.data?.items ?? []).map((r) => (
                <tr key={`${r.item_id}|${r.store_id ?? ''}`} data-testid={`wh-ss-${r.item_code}-${r.store_code ?? 'none'}`} className="border-b border-line">
                  <td className="px-3 py-2"><b className="mono">{r.item_code}</b> {r.item_name}</td>
                  <td className="px-3 py-2">{r.store_code ?? t('wh.ss_no_store')}</td>
                  <td className="px-3 py-2 tnum">{r.on_hand.toLocaleString(i18n.language)}</td>
                  <td className="px-3 py-2 tnum">{r.reserved.toLocaleString(i18n.language)}</td>
                  <td className="px-3 py-2 tnum">{r.available.toLocaleString(i18n.language)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {stock.isSuccess && !stock.data.items.length && <p className="p-6 text-center text-mute" data-testid="wh-ss-empty">{t('wh.ss_empty')}</p>}
        </div>
      </section>
      {dlg && (
        <FormDialog open onClose={() => setDlg(null)} testid="wh-st-dialog" title={t(dlg.cur ? 'wh.st_edit' : 'wh.st_new')} busy={save.isPending} error={err} disabled={bad} onSubmit={(r) => submit(r)}>
          <label className="block text-sm font-semibold">{t('wh.code')}<input className="input mt-1 font-normal" dir="ltr" data-testid="wh-st-code" value={f.code} onChange={(e) => setF({ ...f, code: e.target.value })} /></label>
          <label className="block text-sm font-semibold">{t('wh.name_en')}<input className="input mt-1 font-normal" data-testid="wh-st-name-en" value={f.name_en} onChange={(e) => setF({ ...f, name_en: e.target.value })} /></label>
          <label className="block text-sm font-semibold">{t('wh.name_ar')}<input className="input mt-1 font-normal" dir="rtl" data-testid="wh-st-name-ar" value={f.name_ar} onChange={(e) => setF({ ...f, name_ar: e.target.value })} /></label>
          <label className="block text-sm font-semibold" title={t('wh.st_region_hint')}>{t('wh.st_region')}
            <select className="input mt-1 font-normal" data-testid="wh-st-region" value={f.region_id} onChange={(e) => setF({ ...f, region_id: e.target.value })}>
              <option value="" />{(regions.data ?? []).map((r) => <option key={r.id} value={r.id}>{regionName(r.id)}</option>)}
            </select></label>
          {dlg.cur && <button type="button" className="btn" data-testid="wh-st-toggle" title={t('wh.st_off_hint')} onClick={() => submit(t(dlg.cur?.is_active ? 'wh.st_off_reason' : 'wh.st_on_reason'), !dlg.cur?.is_active)}>{t(dlg.cur.is_active ? 'wh.deactivate' : 'wh.st_reactivate')}</button>}
        </FormDialog>
      )}
    </div>
  );
}
