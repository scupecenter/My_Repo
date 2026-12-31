import { Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ADJUST_REASONS, RETURN_REASONS, useCreateMovement, useWhItems, type AdjustReason, type MovementType, type NewMovementBody } from '@/api/warehouse';
import { DateInput } from '@/components/DateInput';
import { errText, FormDialog } from '@/components/FormDialog';
import { SitePicker } from '@/components/RegisterFields';
import { useToast } from '@/components/Toast';
import { registerErrorMessage } from '@/lib/registerErrors';
import { Select } from '@/components/ui/Select';

const MOVEMENT_TYPES: MovementType[] = ['te_dn', 'cw_dn', 'te_rn', 'cw_rn', 'pl', 'open', 'adj'];
const SITE_TYPES: MovementType[] = ['te_dn', 'cw_dn', 'te_rn', 'cw_rn'];
type Cond = '' | 'Good' | 'Faulty' | 'Damaged';
type Line = { key: number; item_id: string; qty: string; approved: string; condition: Cond; serials: string };
const blank = (key: number): Line => ({ key, item_id: '', qty: '', approved: '', condition: '', serials: '' });

/** The lines the screen would send: a line without an item and quantity is left out; the server checks the rest (zero quantity, stock, serials, who may create). */
export function buildMovementBody(type: MovementType, site: string | null, f: { doc_no: string; doc_date: string; condition: Cond; remark: string; po: string; reason: string }, lines: Line[]): NewMovementBody {
  return {
    record_type: type,
    ...(SITE_TYPES.includes(type) && site ? { site_id: site } : {}),
    ...(f.doc_no.trim() ? { doc_no: f.doc_no.trim() } : {}),
    ...(f.doc_date ? { doc_date: f.doc_date } : {}),
    ...(f.condition ? { condition: f.condition } : {}),
    ...(f.remark.trim() ? { remark: f.remark.trim() } : {}),
    ...(f.po.trim() ? { procurement_order_id: f.po.trim() } : {}),
    // DOM-22: adj/open carry adjust_reason (AdjustmentReason list); return
    // documents carry reason (ReturnReason list). Never the wrong list.
    ...(f.reason.trim() && (type === 'adj' || type === 'open')
      ? { adjust_reason: f.reason.trim() as AdjustReason } : {}),
    ...(f.reason.trim() && (type === 'te_rn' || type === 'cw_rn') ? { reason: f.reason.trim() } : {}),
    lines: lines.filter((l) => l.item_id && l.qty.trim() !== '').map((l) => {
      const serials = l.serials.split('\n').map((x) => x.trim()).filter(Boolean);
      return { item_id: l.item_id, qty: Number(l.qty), ...(l.approved.trim() ? { qty_approved: Number(l.approved) } : {}), ...(l.condition ? { condition: l.condition } : {}), ...(serials.length ? { serials } : {}) };
    }),
  };
}

/** A new Warehouse document by hand: DN and RN of a site (TE or CW), packing list, opening balance or adjustment. It is created pending and waits for the normal approval; stock changes when it is posted. */
export function NewMovement({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const create = useCreateMovement();
  const [type, setType] = useState<MovementType>('te_dn');
  const [site, setSite] = useState<{ id: string; code: string } | null>(null);
  const [f, setF] = useState({ doc_no: '', doc_date: '', condition: '' as Cond, remark: '', po: '', reason: '' });
  const [lines, setLines] = useState<Line[]>([blank(1)]);
  const [q, setQ] = useState('');
  const items = useWhItems({ q, include_inactive: false });
  const needSite = SITE_TYPES.includes(type);
  const body = buildMovementBody(type, site?.id ?? null, f, lines);
  const bad = !body.lines.length || body.lines.some((l) => !Number.isFinite(l.qty) || l.qty === 0 || (l.qty_approved !== undefined && !(l.qty_approved > 0))) || (needSite && !site);
  const set = (key: number, patch: Partial<Line>) => setLines((p) => p.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  return (
    <FormDialog open onClose={onClose} testid="wh-nm" wide withReason={false} title={t('wh.nm_title')} submitLabel={t('wh.nm_submit')} busy={create.isPending} disabled={bad}
      error={create.isError ? registerErrorMessage(t, create.error) || errText(create.error, t) : null}
      onSubmit={() => create.mutate(body, { onSuccess: (m) => { toast(t('wh.nm_done', { doc_no: m.doc_no ?? '' }), 'ok'); onClose(); } })}>
      <p className="text-sm text-mute">{t('wh.nm_note')}</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block text-sm font-semibold">{t('wh.type')}
          <Select className="input mt-1 w-full font-normal" data-testid="wh-nm-type" value={type} onChange={(e) => { setType(e.target.value as MovementType); setSite(null); }}>
            {MOVEMENT_TYPES.map((x) => <option key={x} value={x}>{t(`wh.nm_type_${x}`)}</option>)}
          </Select>
        </label>
        {needSite
          ? <div className="text-sm font-semibold">{t('wh.site')}<div className="mt-1 font-normal" data-testid="wh-nm-site"><SitePicker value={site} onChange={setSite} /></div></div>
          : <p className="self-end text-sm text-mute" data-testid="wh-nm-nosite">{t('wh.nm_nosite')}</p>}
        <label className="block text-sm font-semibold">{t('wh.doc_no')}
          <input className="input mt-1 w-full font-normal" data-testid="wh-nm-docno" value={f.doc_no} maxLength={80} placeholder={t('wh.nm_docno_hint')} onChange={(e) => setF({ ...f, doc_no: e.target.value })} />
        </label>
        <label className="block text-sm font-semibold">{t('wh.nm_date')}
          <DateInput className="input mt-1 w-full font-normal" data-testid="wh-nm-date" value={f.doc_date} onChange={(e) => setF({ ...f, doc_date: e.target.value })} />
        </label>
        <label className="block text-sm font-semibold">{t('wh.nm_po')}
          <input className="input mt-1 w-full font-normal" data-testid="wh-nm-po" value={f.po} maxLength={64} onChange={(e) => setF({ ...f, po: e.target.value })} />
        </label>
        {(type === 'adj' || type === 'open') && (
          <label className="block text-sm font-semibold">{t('wh.adjust_reason')}
            <Select className="input mt-1 w-full font-normal" data-testid="wh-nm-adjust-reason" value={f.reason}
              onChange={(e) => setF({ ...f, reason: e.target.value })}>
              <option value="">{t('wh.pick_reason')}</option>
              {ADJUST_REASONS.map((r) => <option key={r} value={r}>{t(`wh.adjust_reason_${r.replace(/ /g, '_')}`)}</option>)}
            </Select>
          </label>
        )}
        {(type === 'te_rn' || type === 'cw_rn') && (
          <label className="block text-sm font-semibold">{t('wh.return_reason')}
            <Select className="input mt-1 w-full font-normal" data-testid="wh-nm-return-reason" value={f.reason}
              onChange={(e) => setF({ ...f, reason: e.target.value })}>
              <option value="">{t('wh.pick_reason')}</option>
              {RETURN_REASONS.map((r) => <option key={r} value={r}>{t(`wh.return_reason_${r.replace(/ /g, '_')}`)}</option>)}
            </Select>
          </label>
        )}
      </div>
      <label className="block text-sm font-semibold">{t('wh.nm_remark')}
        <textarea className="input mt-1 min-h-14 w-full font-normal" data-testid="wh-nm-remark" maxLength={2000} value={f.remark} onChange={(e) => setF({ ...f, remark: e.target.value })} />
      </label>
      <div className="space-y-2" data-testid="wh-nm-lines">
        <div className="flex items-center gap-2">
          <h3 className="text-sm font-semibold">{t('wh.nm_lines')}</h3>
          <input className="input w-auto" aria-label={t('wh.nm_find')} placeholder={t('wh.nm_find')} data-testid="wh-nm-find" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        {lines.map((l, i) => (
          <div key={l.key} className="grid items-end gap-2 sm:grid-cols-[2fr_1fr_1fr_1fr_auto]" data-testid={`wh-nm-line-${i}`}>
            <Select className="input" aria-label={t('wh.nm_item')} data-testid={`wh-nm-item-${i}`} value={l.item_id} onChange={(e) => set(l.key, { item_id: e.target.value })}>
              <option value="">{t('wh.nm_pick_item')}</option>
              {(items.data?.items ?? []).map((it) => <option key={it.id} value={it.id}>{it.code} {it.name_en}</option>)}
            </Select>
            <input className="input" inputMode="decimal" aria-label={t('wh.qty')} placeholder={t('wh.qty')} data-testid={`wh-nm-qty-${i}`} value={l.qty} onChange={(e) => set(l.key, { qty: e.target.value })} />
            <input className="input" inputMode="decimal" aria-label={t('wh.nm_approved')} placeholder={t('wh.nm_approved')} data-testid={`wh-nm-approved-${i}`} value={l.approved} onChange={(e) => set(l.key, { approved: e.target.value })} />
            <Select className="input" aria-label={t('wh.nm_condition')} data-testid={`wh-nm-cond-${i}`} value={l.condition} onChange={(e) => set(l.key, { condition: e.target.value as Cond })}>
              <option value="">{t('wh.nm_condition')}</option>{['Good', 'Faulty', 'Damaged'].map((c) => <option key={c} value={c}>{t(`wh.nm_cond_${c}`)}</option>)}
            </Select>
            <button type="button" className="btn px-2" aria-label={t('wh.nm_delete')} data-testid={`wh-nm-del-${i}`} disabled={lines.length === 1} onClick={() => setLines((p) => p.filter((x) => x.key !== l.key))}><Trash2 size={14} /></button>
            <textarea className="input min-h-10 sm:col-span-5" aria-label={t('wh.nm_serials')} placeholder={t('wh.nm_serials')} data-testid={`wh-nm-serials-${i}`} value={l.serials} onChange={(e) => set(l.key, { serials: e.target.value })} />
          </div>
        ))}
        <button type="button" className="btn" data-testid="wh-nm-add-line" onClick={() => setLines((p) => [...p, blank(Math.max(...p.map((x) => x.key)) + 1)])}><Plus size={14} />{t('wh.nm_add_line')}</button>
      </div>
    </FormDialog>
  );
}
