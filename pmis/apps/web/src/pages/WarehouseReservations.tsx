import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMe } from '@/api/hooks';
import { useSites } from '@/api/sites';
import { useStock } from '@/api/warehouse';
import { useCreateWhReservation, useReleaseWhReservation, useWhReservations, type WhReservation } from '@/api/warehouseReservations';
import { errText, FormDialog } from '@/components/FormDialog';
import { useToast } from '@/components/Toast';
import { hasGrant, isAdmin } from '@/lib/perm';

/** Warehouse > Reservations (contract 0.15.1542, WH-10): stock held for a site ahead of its delivery note. The tab shows only while the setting is on. */
export function WarehouseReservations() {
  const { t } = useTranslation();
  const toast = useToast();
  const me = useMe(true).data;
  const can = isAdmin(me) || hasGrant(me, 'create');
  const [status, setStatus] = useState('');
  const list = useWhReservations(status);
  const stock = useStock('');
  const create = useCreateWhReservation();
  const release = useReleaseWhReservation();
  const [add, setAdd] = useState(false);
  const [f, setF] = useState({ site_id: '', item_id: '', qty: '', needed_on: '', expires_on: '', note: '' });
  const [siteQ, setSiteQ] = useState('');
  const sites = useSites({ q: siteQ, region_id: '', scenario: '', overall_status: '', stage_code: '' }, add);
  const siteRows = (sites.data?.pages ?? []).flatMap((p) => p.items);
  const [rel, setRel] = useState<WhReservation | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const ok = f.site_id !== '' && f.item_id !== '' && Number(f.qty) > 0;
  return (
    <div data-testid="wh-res">
      <p className="mb-2 text-sm text-mute">{t('whr.note')}</p>
      <div className="mb-2 flex items-center gap-2">
        <select className="input w-auto" aria-label={t('whr.status')} data-testid="wh-res-filter" value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">{t('whr.all')}</option>
          {['active', 'expired', 'released', 'fulfilled'].map((s) => <option key={s} value={s}>{t(s === 'fulfilled' ? 'whr.fulfilled_s' : `whr.${s}`)}</option>)}
        </select>
        {can && <button className="btn btn-primary ms-auto" data-testid="wh-res-new" onClick={() => { setF({ site_id: '', item_id: '', qty: '', needed_on: '', expires_on: '', note: '' }); setSiteQ(''); setErr(null); setAdd(true); }}>{t('whr.new')}</button>}
      </div>
      <div className="card overflow-x-auto">
        <table className="w-full text-sm">
          <thead><tr className="border-b border-line bg-card2 text-mute">{['site', 'item', 'qty', 'fulfilled', 'needed_on', 'expires_on', 'status'].map((c) => <th key={c} className="px-3 py-2 text-start font-semibold">{t(`whr.${c}`)}</th>)}<th /></tr></thead>
          <tbody data-testid="wh-res-list">
            {(list.data?.items ?? []).map((r) => (
              <tr key={r.id} data-testid={`wh-res-${r.id}`} className="border-b border-line">
                <td className="mono px-3 py-2 font-bold">{r.site_code ?? r.site_id}</td><td className="px-3 py-2"><b className="mono">{r.item_code}</b> {r.item_name}</td>
                <td className="px-3 py-2">{r.qty}</td><td className="px-3 py-2">{r.qty_fulfilled}</td><td className="px-3 py-2">{r.needed_on ?? ''}</td><td className="px-3 py-2">{r.expires_on ?? ''}</td>
                <td className="px-3 py-2">{t(r.status === 'fulfilled' ? 'whr.fulfilled_s' : `whr.${r.status}`)}</td>
                <td className="px-3 py-2 text-end">{can && r.status === 'active' && <button className="btn" data-testid={`wh-res-release-${r.id}`} onClick={() => { setRel(r); setErr(null); }}>{t('whr.release')}</button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {list.isSuccess && !list.data?.items.length && <p className="p-6 text-center text-mute" data-testid="wh-res-empty">{t('whr.empty')}</p>}
      </div>
      {add && (
        <FormDialog open onClose={() => setAdd(false)} testid="wh-res-dialog" title={t('whr.new')} withReason={false} busy={create.isPending} error={err} disabled={!ok}
          onSubmit={() => create.mutate({ site_id: f.site_id, item_id: f.item_id, qty: Number(f.qty), needed_on: f.needed_on || null, expires_on: f.expires_on || null, note: f.note.trim() || null },
            { onSuccess: () => { toast(t('whr.saved'), 'ok'); setAdd(false); }, onError: (e) => setErr(errText(e, t)) })}>
          <label className="block text-sm font-semibold">{t('whr.site_search')}
            <input className="input mt-1 font-normal" data-testid="wh-res-site-q" value={siteQ} onChange={(e) => setSiteQ(e.target.value)} /></label>
          <label className="block text-sm font-semibold">{t('whr.site')}
            <select className="input mt-1 font-normal" data-testid="wh-res-site" value={f.site_id} onChange={(e) => setF({ ...f, site_id: e.target.value })}>
              <option value="" />{siteRows.map((s) => <option key={s.id} value={s.id}>{s.site_code} {s.name}</option>)}
            </select></label>
          <label className="block text-sm font-semibold">{t('whr.item')}
            <select className="input mt-1 font-normal" data-testid="wh-res-item" value={f.item_id} onChange={(e) => setF({ ...f, item_id: e.target.value })}>
              <option value="" />{(stock.data?.items ?? []).map((s) => <option key={s.item_id} value={s.item_id}>{s.item_code} ({s.available})</option>)}
            </select></label>
          <label className="block text-sm font-semibold">{t('whr.qty')}
            <input type="number" min={0} step="any" className="input mt-1 font-normal" data-testid="wh-res-qty" value={f.qty} onChange={(e) => setF({ ...f, qty: e.target.value })} /></label>
          <label className="block text-sm font-semibold">{t('whr.needed_on')}
            <input type="date" className="input mt-1 font-normal" data-testid="wh-res-needed" value={f.needed_on} onChange={(e) => setF({ ...f, needed_on: e.target.value })} /></label>
          <label className="block text-sm font-semibold" title={t('whr.expires_hint')}>{t('whr.expires_on')}
            <input type="date" className="input mt-1 font-normal" data-testid="wh-res-expires" value={f.expires_on} onChange={(e) => setF({ ...f, expires_on: e.target.value })} /></label>
          <label className="block text-sm font-semibold">{t('whr.note_label')}
            <input className="input mt-1 font-normal" maxLength={1000} data-testid="wh-res-note" value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></label>
        </FormDialog>
      )}
      {rel && (
        <FormDialog open onClose={() => setRel(null)} testid="wh-res-rel-dialog" title={t('whr.release_title')} busy={release.isPending} error={err}
          onSubmit={(reason) => release.mutate({ id: rel.id, reason }, { onSuccess: () => { toast(t('whr.released_toast'), 'ok'); setRel(null); }, onError: (e) => setErr(errText(e, t)) })}>
          <p className="text-sm"><b className="mono">{rel.site_code}</b> {rel.item_code} {rel.qty}</p>
        </FormDialog>
      )}
    </div>
  );
}
