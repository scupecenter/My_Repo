import { Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError } from '@/api/client';
import { buildMovementBody, isSiteDoc, MOVEMENT_TYPES, useCreateMovement, type Cond, type MovementLine, type MovementType } from '@/api/warehouseMovements';
import { useWhItems } from '@/api/warehouse';
import { DateInput } from './DateInput';
import { errText, FormDialog } from './FormDialog';
import { SitePicker } from './RegisterFields';
import { useToast } from './Toast';

const blank = (key: number): MovementLine => ({ key, item_id: '', qty: '', approved: '', condition: '', serials: '' });

/**
 * Warehouse step 9: create a Warehouse document by hand from the Warehouse screen: a delivery note (DN) or return note (RN) of a site for CW or TE, a packing list, an opening balance or an adjustment. It uses the existing POST /warehouse/movements, so the
 * same grants, document numbering and L2 approval apply; the new document is pending and stock moves only when it is posted. No new write path.
 */
export function NewMovementDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const save = useCreateMovement();
  const items = useWhItems({ q: '', include_inactive: false });
  const [type, setType] = useState<MovementType>('te_dn');
  const [site, setSite] = useState<{ id: string; code: string } | null>(null);
  const [f, setF] = useState({ doc_no: '', doc_date: '', condition: '' as Cond, remark: '', po: '', reason: '' });
  const [lines, setLines] = useState<MovementLine[]>([blank(1)]);
  const [err, setErr] = useState<string | null>(null);
  const [next, setNext] = useState(2);
  const needSite = isSiteDoc(type);
  const set = (key: number, p: Partial<MovementLine>) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...p } : l)));
  const used = new Set(lines.map((l) => l.item_id).filter(Boolean));
  const body = buildMovementBody(type, site?.id ?? null, f, lines);
  // an adjustment may be negative; every other quantity is positive. A line with only half filled in stays open and blocks the submit.
  const valid = lines.every((l) => l.item_id && l.qty.trim() !== '' && Number.isFinite(Number(l.qty)) && (type === 'adj' ? Number(l.qty) !== 0 : Number(l.qty) > 0) && (l.approved.trim() === '' || Number(l.approved) > 0));
  const submit = () => {
    if ((needSite && !site) || !valid) return;
    setErr(null);
    save.mutate(body, {
      onSuccess: (m) => { toast(t('wh.mv_new_done', { doc: m.doc_no ?? '' }), 'ok'); onClose(); },
      onError: (e) => {
        if (e instanceof ApiError && e.code === 'insufficient_stock') return setErr(t('wh.mv_new_err_stock'));
        setErr(errText(e, t));
      },
    });
  };
  return (
    <FormDialog open onClose={onClose} testid="wh-newmv" wide withReason={false} busy={save.isPending} error={err} onSubmit={submit} title={t('wh.mv_new_title')} submitLabel={t('wh.mv_new_submit')} disabled={(needSite && !site) || !valid}>
      <p className="text-sm text-mute">{t('wh.mv_new_note')}</p>
      <label className="block text-sm font-semibold">{t('wh.type')}
        <select className="input mt-1 font-normal" data-testid="wh-newmv-type" value={type} onChange={(e) => { setType(e.target.value as MovementType); setSite(null); }}>
          {MOVEMENT_TYPES.map((x) => <option key={x} value={x}>{t(`wh.mv_type_${x}`)}</option>)}
        </select>
      </label>
      {needSite
        ? <div className="text-sm font-semibold">{t('wh.site')}
          <div className="mt-1 font-normal"><SitePicker value={site} onChange={(s) => setSite(s ? { id: s.id, code: s.code } : null)} /></div>
        </div>
        : <p className="text-sm text-mute" data-testid="wh-newmv-nosite">{t('wh.mv_nosite')}</p>}
      <label className="block text-sm font-semibold">{t('wh.doc_no')}
        <input className="input mt-1 font-normal" data-testid="wh-newmv-docno" value={f.doc_no} maxLength={80} placeholder={t('wh.mv_docno_hint')} onChange={(e) => setF({ ...f, doc_no: e.target.value })} />
      </label>
      <label className="block text-sm font-semibold">{t('wh.mv_doc_date')}
        <DateInput className="input mt-1 font-normal" data-testid="wh-newmv-date" value={f.doc_date} onChange={(e) => setF({ ...f, doc_date: e.target.value })} />
      </label>
      <label className="block text-sm font-semibold">{t('wh.mv_po')}
        <input className="input mt-1 font-normal" data-testid="wh-newmv-po" value={f.po} maxLength={64} onChange={(e) => setF({ ...f, po: e.target.value })} />
      </label>
      <label className="block text-sm font-semibold">{t('wh.mv_condition')}
        <select className="input mt-1 font-normal" data-testid="wh-newmv-cond" value={f.condition} onChange={(e) => setF({ ...f, condition: e.target.value as Cond })}>
          <option value="">{t('wh.mv_condition_none')}</option>{['Good', 'Faulty', 'Damaged'].map((c) => <option key={c} value={c}>{t(`wh.mv_cond_${c}`)}</option>)}
        </select>
      </label>
      {(type === 'adj' || type === 'open') && (
        <label className="block text-sm font-semibold">{t('wh.mv_reason')}
          <input className="input mt-1 font-normal" data-testid="wh-newmv-reason" value={f.reason} maxLength={200} onChange={(e) => setF({ ...f, reason: e.target.value })} />
        </label>
      )}
      <fieldset className="space-y-2" data-testid="wh-newmv-lines">
        <legend className="text-sm font-semibold">{t('wh.mv_new_lines')}</legend>
        {lines.map((l, i) => (
          <div key={l.key} className="flex flex-wrap items-center gap-2" data-testid={`wh-newmv-line-${i}`}>
            <select className="input min-w-0 flex-1" aria-label={t('wh.mv_new_item')} data-testid={`wh-newmv-item-${i}`} value={l.item_id} onChange={(e) => set(l.key, { item_id: e.target.value })}>
              <option value="">{t('wh.mv_new_pick_item')}</option>
              {(items.data?.items ?? []).map((it) => <option key={it.id} value={it.id} disabled={used.has(it.id) && it.id !== l.item_id}>{it.code} {it.name_en}</option>)}
            </select>
            <input type="number" min={type === 'adj' ? undefined : 0} step="any" className="input w-28" aria-label={t('wh.qty')} data-testid={`wh-newmv-qty-${i}`} value={l.qty} onChange={(e) => set(l.key, { qty: e.target.value })} />
            <input type="number" min={0} step="any" className="input w-28" aria-label={t('wh.mv_approved')} placeholder={t('wh.mv_approved')} data-testid={`wh-newmv-approved-${i}`} value={l.approved} onChange={(e) => set(l.key, { approved: e.target.value })} />
            <select className="input w-auto" aria-label={t('wh.mv_condition')} data-testid={`wh-newmv-linecond-${i}`} value={l.condition} onChange={(e) => set(l.key, { condition: e.target.value as Cond })}>
              <option value="">{t('wh.mv_condition_none')}</option>{['Good', 'Faulty', 'Damaged'].map((c) => <option key={c} value={c}>{t(`wh.mv_cond_${c}`)}</option>)}
            </select>
            <button type="button" className="btn px-2" aria-label={t('wh.mv_new_remove')} data-testid={`wh-newmv-remove-${i}`} disabled={lines.length === 1} onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}><Trash2 size={14} /></button>
            <textarea className="input min-h-10 w-full" aria-label={t('wh.mv_serials')} placeholder={t('wh.mv_serials')} data-testid={`wh-newmv-serials-${i}`} value={l.serials} onChange={(e) => set(l.key, { serials: e.target.value })} />
          </div>
        ))}
        <button type="button" className="btn" data-testid="wh-newmv-add" onClick={() => { setLines((ls) => [...ls, blank(next)]); setNext((n) => n + 1); }}><Plus size={14} />{t('wh.mv_new_add_line')}</button>
      </fieldset>
      <label className="block text-sm font-semibold">{t('wh.mv_remark')}
        <textarea className="input mt-1 min-h-16 font-normal" data-testid="wh-newmv-remark" maxLength={2000} value={f.remark} onChange={(e) => setF({ ...f, remark: e.target.value })} />
      </label>
    </FormDialog>
  );
}
