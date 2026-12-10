import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useAssetLookup } from '@/api/warehouse';
import { ApiError } from '@/api/client';
import { AssetQrButton, assetLabelLinks } from '@/components/AssetQr';
import { ScanButton } from '@/components/ScanButton';
import { LoadingSkeleton } from '@/components/States';

/**
 * N-128 (migration 2450, contract 0.15.2450): the address a serial label carries. Scanned on any phone it opens here
 * (sign-in first when needed, then back through ?next=): an item code goes to the item, a serial shows its unit card.
 * While the Asset QR labels module is OFF the lookup is 404 and this page says the module is off.
 */
export function WarehouseScan() {
  const { t } = useTranslation();
  const nav = useNavigate();
  const { code = '' } = useParams();
  const q = useAssetLookup(code);
  const [manual, setManual] = useState('');

  const again = (
    <form className="mt-3 flex flex-wrap items-center gap-2" onSubmit={(e) => { e.preventDefault(); const c = manual.trim(); if (c) nav(`/warehouse/scan/${encodeURIComponent(c)}`); }}>
      <input className="input w-64" dir="ltr" data-testid="whs-manual" aria-label={t('whs.manual_placeholder')} placeholder={t('whs.manual_placeholder')} value={manual} onChange={(e) => setManual(e.target.value)} />
      <button className="btn" data-testid="whs-go" type="submit">{t('whs.open')}</button>
      <ScanButton testId="whs-scan" onScan={(v) => nav(`/warehouse/scan/${encodeURIComponent(v)}`)} />
    </form>
  );

  if (q.isLoading) return <div data-testid="page-warehouse-scan" className="p-4"><LoadingSkeleton /></div>;
  if (q.isError) {
    const off = q.error instanceof ApiError && q.error.status === 404;
    return (
      <div data-testid="page-warehouse-scan" className="card mx-auto mt-6 max-w-xl space-y-2 p-5" role="alert">
        <h1 className="text-lg font-bold">{t('whs.title')}</h1>
        <p className="text-sm text-lateInk" data-testid="whs-not-found">{off ? t('whs.not_found', { code }) : t('whs.error')}</p>
        {again}
      </div>
    );
  }
  const r = q.data;
  if (r?.kind === 'item') {
    return (
      <div data-testid="page-warehouse-scan" className="card mx-auto mt-6 max-w-xl space-y-3 p-5">
        <h1 className="text-lg font-bold"><b className="mono">{r.item.code}</b> {r.item.name_en}</h1>
        {r.item.name_ar && <p dir="rtl" lang="ar">{r.item.name_ar}</p>}
        <div className="flex flex-wrap gap-2">
          <Link className="btn btn-accent" data-testid="whs-open-item" to={`/warehouse?tab=stock&q=${encodeURIComponent(r.item.code)}`}>{t('whs.open_stock')}</Link>
          <Link className="btn" data-testid="whs-open-items" to={`/warehouse?tab=items&q=${encodeURIComponent(r.item.code)}`}>{t('whs.open_item')}</Link>
          <AssetQrButton testId="whs-qr" label={{ code: r.item.code, name: r.item.name_en ?? '', nameAr: r.item.name_ar, url: assetLabelLinks.item(r.item.code) }} />
        </div>
        {again}
      </div>
    );
  }
  if (r?.kind === 'serial') {
    const s = r.serial;
    return (
      <div data-testid="page-warehouse-scan" className="card mx-auto mt-6 max-w-xl space-y-3 p-5">
        <h1 className="text-lg font-bold"><b className="mono" data-testid="whs-serial">{s.serial_no}</b></h1>
        <p><Link className="underline" data-testid="whs-serial-item" to={`/warehouse?tab=stock&q=${encodeURIComponent(s.item_code)}`}><b className="mono">{s.item_code}</b> {s.name_en}</Link>{s.name_ar ? <span dir="rtl" lang="ar"> — {s.name_ar}</span> : null}</p>
        <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm" data-testid="whs-serial-facts">
          <dt className="text-mute">{t('wh.status')}</dt><dd data-testid="whs-serial-status">{t(`whs.st_${s.status}`, { defaultValue: s.status })}</dd>
          {s.site_code && <><dt className="text-mute">{t('wh.site')}</dt><dd className="mono font-bold">{s.site_code}</dd></>}
          {s.dn_no && <><dt className="text-mute">{t('whs.dn')}</dt><dd className="mono">{s.dn_no}</dd></>}
          {s.rn_no && <><dt className="text-mute">{t('whs.rn')}</dt><dd className="mono">{s.rn_no}</dd></>}
          {s.return_condition && <><dt className="text-mute">{t('whs.condition')}</dt><dd>{s.return_condition}</dd></>}
        </dl>
        <div className="flex flex-wrap gap-2">
          <AssetQrButton testId="whs-qr" label={{ code: s.serial_no, name: s.name_en ?? '', nameAr: s.name_ar, url: assetLabelLinks.serial(s.serial_no) }} />
        </div>
        {again}
      </div>
    );
  }
  return null;
}
