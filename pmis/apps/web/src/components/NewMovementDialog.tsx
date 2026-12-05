import { Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError } from '@/api/client';
import { SITE_DOC_TYPES, useCreateMovement, type SiteDocType } from '@/api/warehouseMovements';
import { useWhItems } from '@/api/warehouse';
import { DateInput } from './DateInput';
import { errText, FormDialog } from './FormDialog';
import { SitePicker } from './RegisterFields';
import { useToast } from './Toast';

type Line = { key: number; item_id: string; qty: string };

/**
 * Warehouse step 9: create a delivery note (DN) or a return note (RN) for a site from the Warehouse screen. It uses the existing POST /warehouse/movements, so the
 * same grants, document numbering and L2 approval apply; the new document is pending and stock moves only when it is posted. No new write path.
 */
export function NewMovementDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const save = useCreateMovement();
  const items = useWhItems({ q: '', include_inactive: false });
  const [type, setType] = useState<SiteDocType>('te_dn');
  const [site, setSite] = useState<{ id: string; code: string } | null>(null);
  const [date, setDate] = useState('');
  const [remark, setRemark] = useState('');
  const [lines, setLines] = useState<Line[]>([{ key: 1, item_id: '', qty: '' }]);
  const [err, setErr] = useState<string | null>(null);
  const [next, setNext] = useState(2);
  const set = (key: number, p: Partial<Line>) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...p } : l)));
  const used = new Set(lines.map((l) => l.item_id).filter(Boolean));
  const valid = lines.length > 0 && lines.every((l) => l.item_id && Number(l.qty) > 0);
  const submit = () => {
    if (!site || !valid) return;
    setErr(null);
    save.mutate({ record_type: type, site_id: site.id, ...(date ? { doc_date: date } : {}), ...(remark.trim() ? { remark: remark.trim() } : {}), lines: lines.map((l) => ({ item_id: l.item_id, qty: Number(l.qty) })) }, {
      onSuccess: (m) => { toast(t('wh.mv_new_done', { doc: m.doc_no ?? '' }), 'ok'); onClose(); },
      onError: (e) => {
        if (e instanceof ApiError && e.code === 'insufficient_stock') return setErr(t('wh.mv_new_err_stock'));
        setErr(errText(e, t));
      },
    });
  };
  return (
    <FormDialog open onClose={onClose} testid="wh-newmv" wide withReason={false} busy={save.isPending} error={err} onSubmit={submit} title={t('wh.mv_new_title')} submitLabel={t('wh.mv_new_submit')} disabled={!site || !valid}>
      <p className="text-sm text-mute">{t('wh.mv_new_note')}</p>
      <label className="block text-sm font-semibold">{t('wh.type')}
        <select className="input mt-1 font-normal" data-testid="wh-newmv-type" value={type} onChange={(e) => setType(e.target.value as SiteDocType)}>
          {SITE_DOC_TYPES.map((x) => <option key={x} value={x}>{t(`wh.mv_type_${x}`)}</option>)}
        </select>
      </label>
      <div className="text-sm font-semibold">{t('wh.site')}
        <div className="mt-1 font-normal"><SitePicker value={site} onChange={(s) => setSite(s ? { id: s.id, code: s.code } : null)} /></div>
      </div>
      <label className="block text-sm font-semibold">{t('wh.mv_doc_date')}
        <DateInput className="input mt-1 font-normal" data-testid="wh-newmv-date" value={date} onChange={(e) => setDate(e.target.value)} />
      </label>
      <fieldset className="space-y-2" data-testid="wh-newmv-lines">
        <legend className="text-sm font-semibold">{t('wh.mv_new_lines')}</legend>
        {lines.map((l, i) => (
          <div key={l.key} className="flex flex-wrap items-center gap-2" data-testid={`wh-newmv-line-${i}`}>
            <select className="input min-w-0 flex-1" aria-label={t('wh.mv_new_item')} data-testid={`wh-newmv-item-${i}`} value={l.item_id} onChange={(e) => set(l.key, { item_id: e.target.value })}>
              <option value="">{t('wh.mv_new_pick_item')}</option>
              {(items.data?.items ?? []).map((it) => <option key={it.id} value={it.id} disabled={used.has(it.id) && it.id !== l.item_id}>{it.code} {it.name_en}</option>)}
            </select>
            <input type="number" min={0} step="any" className="input w-28" aria-label={t('wh.qty')} data-testid={`wh-newmv-qty-${i}`} value={l.qty} onChange={(e) => set(l.key, { qty: e.target.value })} />
            <button type="button" className="btn px-2" aria-label={t('wh.mv_new_remove')} data-testid={`wh-newmv-remove-${i}`} disabled={lines.length === 1} onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}><Trash2 size={14} /></button>
          </div>
        ))}
        <button type="button" className="btn" data-testid="wh-newmv-add" onClick={() => { setLines((ls) => [...ls, { key: next, item_id: '', qty: '' }]); setNext((n) => n + 1); }}><Plus size={14} />{t('wh.mv_new_add_line')}</button>
      </fieldset>
      <label className="block text-sm font-semibold">{t('wh.mv_remark')}
        <textarea className="input mt-1 min-h-16 font-normal" data-testid="wh-newmv-remark" value={remark} onChange={(e) => setRemark(e.target.value)} />
      </label>
    </FormDialog>
  );
}
