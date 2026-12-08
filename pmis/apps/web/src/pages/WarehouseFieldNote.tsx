import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useRegisterRecords } from '@/api/registers';
import { useSites } from '@/api/sites';
import { useCreateFieldNote, useMovements, useWhItems } from '@/api/warehouse';
import { errText, FormDialog } from '@/components/FormDialog';
import { useToast } from '@/components/Toast';

/** The order number of a Procurement record: its `po_wo_no` field (as the other order pickers show it), the id when it has none. */
const orderNo = (o: { id: string; data?: Record<string, unknown> }) => (typeof o.data?.po_wo_no === 'string' && o.data.po_wo_no) || o.id;

/** 10c field note: a quick goods receipt (RN) or issue (DN) from the Warehouse movements tab, through the existing POST /warehouse/movements; it waits for the normal approval. The order picker fills the site and the remark from an approved procurement order; the item picker fills the unit and the last quantity; the task/snag link stays out until a relation write endpoint exists. */
export function FieldNoteDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const save = useCreateFieldNote();
  const items = useWhItems({ q: '', include_inactive: false });
  const mvts = useMovements('', '');
  const orders = useRegisterRecords('procurement', { q: '', region_id: '', state: 'approved', record_type: 'po' });
  const sites = useSites({ q: '', region_id: '', scenario: '', overall_status: '', stage_code: '' });
  const [kind, setKind] = useState<'receipt' | 'issue'>('receipt');
  const [orderId, setOrderId] = useState('');
  const [itemId, setItemId] = useState('');
  const [qty, setQty] = useState('');
  const [siteId, setSiteId] = useState('');
  const [remark, setRemark] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const orderList = useMemo(() => (orders.data?.pages ?? []).flatMap((p) => p.items), [orders.data]);
  const siteList = useMemo(() => (sites.data?.pages ?? []).flatMap((p) => p.items), [sites.data]);
  const itemList = items.data?.items ?? [];
  const item = itemList.find((x) => x.id === itemId);
  const lastQty = useMemo(() => {
    const list = (mvts.data?.items ?? []).filter((m) => m.lines.some((l) => l.item_id === itemId));
    return list[list.length - 1]?.lines.find((l) => l.item_id === itemId)?.qty;
  }, [mvts.data, itemId]);
  const pickOrder = (id: string) => {
    setOrderId(id);
    const o = orderList.find((r) => r.id === id);
    if (o) {
      if (o.site_id) setSiteId(o.site_id);
      setRemark(t('wh.fn_order_remark', { order: String(o.data.po_wo_no ?? o.id) }));
    }
  };
  const pickItem = (id: string) => {
    setItemId(id);
    const list = (mvts.data?.items ?? []).filter((m) => m.lines.some((l) => l.item_id === id));
    const last = list[list.length - 1];
    const q = last?.lines.find((l) => l.item_id === id)?.qty;
    if (q) setQty(String(q));
    if (!siteId && last?.site_code) { const s = siteList.find((x) => x.site_code === last.site_code); if (s) setSiteId(s.id); }
  };
  const n = Number(qty);
  const submit = (reason: string) => {
    save.mutate({ record_type: kind === 'receipt' ? 'te_rn' : 'te_dn', site_id: siteId, reason, remark, lines: [{ item_id: itemId, qty: n }] }, {
      onSuccess: (m) => { toast(t('wh.fn_done', { doc: m.doc_no ?? '' }), 'ok'); onClose(); },
      onError: (e) => setErr(errText(e, t)),
    });
  };
  return (
    <FormDialog open onClose={onClose} testid="wh-fn" busy={save.isPending} error={err} onSubmit={submit} title={t('wh.fn_title')} submitLabel={t('wh.fn_submit')} disabled={!itemId || !siteId || !(n > 0)}>
      <label className="block text-sm">{t('wh.fn_kind')}
        <select className="input mt-1 w-full" data-testid="wh-fn-kind" value={kind} onChange={(e) => setKind(e.target.value as 'receipt' | 'issue')}>
          <option value="receipt">{t('wh.fn_receipt')}</option><option value="issue">{t('wh.fn_issue')}</option>
        </select></label>
      <label className="block text-sm">{t('wh.fn_order')}
        <select className="input mt-1 w-full" data-testid="wh-fn-order" value={orderId} onChange={(e) => pickOrder(e.target.value)}>
          <option value="">{t('wh.fn_no_order')}</option>
          {orderList.map((o) => <option key={o.id} value={o.id}>{String(o.data.po_wo_no ?? o.id)}</option>)}
        </select></label>
      <label className="block text-sm">{t('wh.fn_item')}
        <select className="input mt-1 w-full" data-testid="wh-fn-item" value={itemId} onChange={(e) => pickItem(e.target.value)}>
          <option value="">{t('wh.fn_pick_item')}</option>
          {itemList.map((x) => <option key={x.id} value={x.id}>{x.code} · {x.name_en}</option>)}
        </select></label>
      {item && <p className="text-xs text-mute" data-testid="wh-fn-unit">{t('wh.fn_unit')}: {item.uom}{lastQty ? ` · ${t('wh.fn_last_qty', { qty: lastQty })}` : ''}</p>}
      <label className="block text-sm">{t('wh.fn_qty')}
        <input className="input mt-1 w-full" data-testid="wh-fn-qty" type="number" min="0" step="any" value={qty} onChange={(e) => setQty(e.target.value)} /></label>
      <label className="block text-sm">{t('wh.fn_site')}
        <select className="input mt-1 w-full" data-testid="wh-fn-site" value={siteId} onChange={(e) => setSiteId(e.target.value)}>
          <option value="">{t('wh.fn_pick_site')}</option>
          {siteList.map((s) => <option key={s.id} value={s.id}>{s.site_code} · {s.name}</option>)}
        </select></label>
      <label className="block text-sm">{t('wh.fn_remark')}
        <input className="input mt-1 w-full" data-testid="wh-fn-remark" value={remark} onChange={(e) => setRemark(e.target.value)} /></label>
    </FormDialog>
  );
}
