import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { useSites } from '@/api/sites';
import { useWhItems } from '@/api/warehouse';
import {
  REASON_CODES, useAddCountItem, useCancelCount, useCloseCount, useEnterCounts, useOpenCount, useWarehouseCount, useWarehouseCounts, type CountLine,
} from '@/api/warehouseCounts';
import { useWarehouseLocations } from '@/api/warehouseLocations';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { ScanButton } from '@/components/ScanButton';
import { useToast } from '@/components/Toast';

const NO_FILTER = { q: '', region_id: '', scenario: '', overall_status: '', stage_code: '' };
const num = (v: number | null | undefined) => (v === null || v === undefined ? '—' : String(v));

/** Warehouse > Counts (migration 3520, WH-CNT): count sheets of the central stock. Phone friendly: one card per item, scan to find the item. */
export function WarehouseCounts() {
  const { t } = useTranslation();
  const list = useWarehouseCounts();
  const [sel, setSel] = useState<string | null>(null);
  const [opening, setOpening] = useState(false);
  if (!list.data) return <QueryFallback queries={[list]} testid="wh-counts-loading" />;
  return (
    <div className="space-y-3" data-testid="wh-counts">
      <div className="flex items-center gap-2">
        <h2 className="font-bold">{t('wh.cnt_list_title')}</h2>
        <button className="btn ms-auto" data-testid="wh-count-new" onClick={() => setOpening(true)}>{t('wh.cnt_new')}</button>
      </div>
      {list.data.items.length === 0 && <p className="text-sm text-mute" data-testid="wh-counts-none">{t('wh.cnt_none')}</p>}
      <ul className="space-y-1">
        {list.data.items.map((c) => (
          <li key={c.id}>
            <button className="card flex w-full flex-wrap items-center gap-2 p-2 text-start" data-testid={`wh-count-${c.doc_no}`} onClick={() => setSel(c.id)}>
              <span className="mono font-bold">{c.doc_no}</span>
              <span className="text-sm">{t(`wh.cnt_status_${c.status}`)}</span>
              <span className="text-sm text-mute">{c.site_code ?? t('wh.cnt_central')}{c.location_path ? ` / ${c.location_path}` : ''}</span>
              <span className="text-sm text-mute">{t('wh.cnt_progress', { done: c.counted, total: c.lines })}</span>
              {c.freeze && c.status === 'open' && <span className="chip bg-lockBg text-lockInk">{t('wh.cnt_frozen')}</span>}
            </button>
          </li>
        ))}
      </ul>
      {opening && <OpenDialog onClose={() => setOpening(false)} onOpened={(id) => { setOpening(false); setSel(id); }} />}
      {sel && <Sheet id={sel} onClose={() => setSel(null)} />}
    </div>
  );
}

function OpenDialog({ onClose, onOpened }: { onClose: () => void; onOpened: (id: string) => void }) {
  const { t } = useTranslation();
  const open = useOpenCount();
  const [scope, setScope] = useState<'store' | 'all' | 'items'>('store');
  const [sq, setSq] = useState('');
  const [site, setSite] = useState('');
  const [loc, setLoc] = useState('');
  const [note, setNote] = useState('');
  const [iq, setIq] = useState('');
  const [picked, setPicked] = useState<{ id: string; code: string }[]>([]);
  const sites = useSites({ ...NO_FILTER, q: sq }, scope === 'store');
  const locs = useWarehouseLocations(site || undefined, !!site);
  const items = useWhItems({ q: iq, include_inactive: false }, scope === 'items' && iq.trim().length > 0);
  const siteOptions = (sites.data?.pages ?? []).flatMap((p) => p.items);
  const itemOptions = (items.data?.items ?? []).slice(0, 20);
  const ready = scope === 'all' || (scope === 'store' && !!site) || (scope === 'items' && picked.length > 0);
  return (
    <FormDialog open onClose={onClose} testid="wh-count-open-dialog" title={t('wh.cnt_new')} busy={open.isPending} disabled={!ready} error={open.isError ? errText(open.error, t) : null}
      onSubmit={(reason) => open.mutate({ reason, note: note.trim() || null, ...(scope === 'store' ? { site_id: site, location_id: loc || null } : scope === 'all' ? { all_with_stock: true } : { item_ids: picked.map((p) => p.id) }) }, { onSuccess: (r) => onOpened(r.id) })}>
      <div className="space-y-2">
        <select className="input" aria-label={t('wh.cnt_scope')} data-testid="wh-count-scope" value={scope} onChange={(e) => setScope(e.target.value as typeof scope)}>
          <option value="store">{t('wh.cnt_scope_store')}</option>
          <option value="items">{t('wh.cnt_scope_items')}</option>
          <option value="all">{t('wh.cnt_scope_all')}</option>
        </select>
        {scope === 'store' && (<>
          <input className="input" aria-label={t('wh.bins_find_site')} placeholder={t('wh.bins_find_site')} value={sq} onChange={(e) => setSq(e.target.value)} />
          <select className="input" aria-label={t('wh.bins_store')} data-testid="wh-count-site" value={site} onChange={(e) => { setSite(e.target.value); setLoc(''); }}>
            <option value="">{t('wh.bins_store')}</option>
            {siteOptions.map((x) => <option key={x.id} value={x.id}>{x.site_code} {x.name}</option>)}
          </select>
          {site && locs.data?.enabled && (
            <select className="input" aria-label={t('wh.loc_pick')} data-testid="wh-count-loc" value={loc} onChange={(e) => setLoc(e.target.value)}>
              <option value="">{t('wh.cnt_whole_store')}</option>
              {locs.data.items.filter((l) => l.active).map((l) => <option key={l.id} value={l.id}>{l.path}</option>)}
            </select>)}
        </>)}
        {scope === 'items' && (<>
          <div className="flex gap-1">
            <input className="input flex-1" aria-label={t('wh.cnt_find_item')} placeholder={t('wh.cnt_find_item')} data-testid="wh-count-item-q" value={iq} onChange={(e) => setIq(e.target.value)} />
            <ScanButton testId="wh-count-open-scan" onScan={setIq} />
          </div>
          <ul className="text-sm">{itemOptions.map((o) => <li key={o.id}><button type="button" className="underline" onClick={() => setPicked((p) => (p.some((x) => x.id === o.id) ? p : [...p, { id: o.id, code: o.code }]))}>{o.code} {o.name_en}</button></li>)}</ul>
          <p className="mono text-xs" dir="ltr">{picked.map((p) => p.code).join(', ')}</p>
        </>)}
        <input className="input" maxLength={1000} aria-label={t('wh.cnt_note_label')} placeholder={t('wh.cnt_note_label')} value={note} onChange={(e) => setNote(e.target.value)} />
      </div>
    </FormDialog>
  );
}

type Draft = { counted: string; reason_code: string; note: string };

function Sheet({ id, onClose }: { id: string; onClose: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useWarehouseCount(id);
  const enter = useEnterCounts();
  const close = useCloseCount();
  const cancel = useCancelCount();
  const add = useAddCountItem();
  const [draft, setDraft] = useState<Record<string, Draft>>({});
  const [find, setFind] = useState('');
  const [dlg, setDlg] = useState<'save' | 'close' | 'cancel' | null>(null);
  if (!q.data) return <QueryFallback queries={[q]} testid="wh-count-loading" />;
  const s = q.data;
  const isOpen = s.status === 'open';
  const val = (l: CountLine): Draft => draft[l.item_id] ?? { counted: l.counted_qty === null || l.counted_qty === undefined ? '' : String(l.counted_qty), reason_code: l.reason_code ?? '', note: l.note ?? '' };
  const set = (l: CountLine, p: Partial<Draft>) => setDraft((d) => ({ ...d, [l.item_id]: { ...val(l), ...p } }));
  const lines = s.lines.filter((l) => !find.trim() || `${l.item_code} ${l.item_name ?? ''}`.toLowerCase().includes(find.trim().toLowerCase()));
  const body = () => Object.entries(draft).map(([item_id, d]) => ({ item_id, counted_qty: d.counted.trim() === '' ? null : Number(d.counted), reason_code: d.reason_code || null, note: d.note.trim() || null }));
  const bad = Object.values(draft).some((d) => d.counted.trim() !== '' && !/^\d+(\.\d{1,3})?$/.test(d.counted.trim()));
  const err = enter.isError ? enter.error : close.isError ? close.error : cancel.isError ? cancel.error : add.isError ? add.error : null;
  const done = () => { toast(t('settings.audited')); setDlg(null); setDraft({}); };
  const liveVar = (l: CountLine) => { const d = val(l); return d.counted.trim() === '' || bad ? null : Number(d.counted) - (l.book_qty ?? l.snapshot_qty); };
  return (
    <section className="card space-y-2 p-3" data-testid="wh-count-sheet">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="mono font-bold">{s.doc_no}</h3>
        <span className="text-sm">{t(`wh.cnt_status_${s.status}`)}</span>
        <span className="text-sm text-mute">{s.site_code ?? t('wh.cnt_central')}{s.location_path ? ` / ${s.location_path}` : ''}</span>
        {s.freeze && isOpen && <span className="chip bg-lockBg text-lockInk">{t('wh.cnt_frozen')}</span>}
        {s.adjustment_record_id && <Link className="underline" data-testid="wh-count-adj" to={`/registers/warehouse?record=${s.adjustment_record_id}`}>{t('wh.cnt_adjustment')}</Link>}
        <button className="btn ms-auto px-2 py-0.5" onClick={onClose}>{t('common.close')}</button>
      </div>
      {s.note && <p className="text-sm text-mute">{s.note}</p>}
      <div className="flex gap-1">
        <input className="input flex-1" aria-label={t('wh.cnt_find_item')} placeholder={t('wh.cnt_find_item')} data-testid="wh-count-find" value={find} onChange={(e) => setFind(e.target.value)} />
        <ScanButton testId="wh-count-scan" onScan={setFind} />
      </div>
      <ul className="space-y-2">
        {lines.map((l) => {
          const d = val(l); const v = isOpen ? liveVar(l) : (l.variance ?? null);
          return (
            <li key={l.item_id} className="rounded border border-line p-2 text-sm" data-testid={`wh-count-line-${l.item_code}`}>
              <div className="flex flex-wrap items-center gap-2">
                <span className="mono font-bold">{l.item_code}</span><span className="flex-1">{l.item_name}</span>
                {l.location_path && <span className="mono text-xs" dir="ltr">{l.location_path}</span>}
                <span className="text-mute">{t('wh.cnt_book')}: {num(l.book_qty ?? l.snapshot_qty)} {l.unit ?? ''}</span>
              </div>
              <div className="mt-1 flex flex-wrap items-center gap-2">
                <input className="input w-28" inputMode="decimal" dir="ltr" disabled={!isOpen} aria-label={t('wh.cnt_counted')} placeholder={t('wh.cnt_counted')} data-testid={`wh-count-qty-${l.item_code}`} value={d.counted} onChange={(e) => set(l, { counted: e.target.value })} />
                <span data-testid={`wh-count-var-${l.item_code}`} className={v ? 'font-bold' : 'text-mute'}>{t('wh.cnt_variance')}: {v === null ? '—' : (v > 0 ? `+${v}` : String(v))}</span>
                <select className="input" disabled={!isOpen} aria-label={t('wh.cnt_reason_code')} data-testid={`wh-count-code-${l.item_code}`} value={d.reason_code} onChange={(e) => set(l, { reason_code: e.target.value })}>
                  <option value="">{t('wh.cnt_reason_code')}</option>
                  {REASON_CODES.map((c) => <option key={c} value={c}>{t(`wh.cnt_code_${c}`)}</option>)}
                </select>
                <input className="input flex-1" disabled={!isOpen} maxLength={500} aria-label={t('wh.cnt_note_label')} placeholder={t('wh.cnt_note_label')} value={d.note} onChange={(e) => set(l, { note: e.target.value })} />
              </div>
            </li>
          );
        })}
      </ul>
      {isOpen && (
        <div className="flex flex-wrap items-center gap-2">
          <button className="btn" data-testid="wh-count-save" disabled={Object.keys(draft).length === 0 || bad} onClick={() => setDlg('save')}>{t('wh.cnt_save')}</button>
          <button className="btn btn-accent" data-testid="wh-count-close" onClick={() => setDlg('close')}>{t('wh.cnt_close')}</button>
          <button className="btn btn-danger" data-testid="wh-count-cancel" onClick={() => setDlg('cancel')}>{t('wh.cnt_cancel')}</button>
          <AddItem onAdd={(item_id) => add.mutate({ id: s.id, item_id, reason: t('wh.cnt_add_reason') })} />
        </div>
      )}
      {dlg === 'save' && <FormDialog open onClose={() => setDlg(null)} testid="wh-count-save-dialog" title={t('wh.cnt_save')} busy={enter.isPending} error={err ? errText(err, t) : null} onSubmit={(reason) => enter.mutate({ id: s.id, version: s.version, reason, lines: body() }, { onSuccess: done })} />}
      {dlg === 'close' && <FormDialog open onClose={() => setDlg(null)} testid="wh-count-close-dialog" title={t('wh.cnt_close')} description={t('wh.cnt_close_note')} busy={close.isPending} error={err ? errText(err, t) : null} onSubmit={(reason) => close.mutate({ id: s.id, version: s.version, reason }, { onSuccess: done })} />}
      {dlg === 'cancel' && <FormDialog open danger onClose={() => setDlg(null)} testid="wh-count-cancel-dialog" title={t('wh.cnt_cancel')} busy={cancel.isPending} error={err ? errText(err, t) : null} onSubmit={(reason) => cancel.mutate({ id: s.id, version: s.version, reason }, { onSuccess: done })} />}
    </section>
  );
}

function AddItem({ onAdd }: { onAdd: (itemId: string) => void }) {
  const { t } = useTranslation();
  const [q, setQ] = useState('');
  const items = useWhItems({ q, include_inactive: false }, q.trim().length > 1);
  const opts = (items.data?.items ?? []).slice(0, 8);
  return (
    <span className="flex flex-wrap items-center gap-1">
      <input className="input w-40" aria-label={t('wh.cnt_add_item')} placeholder={t('wh.cnt_add_item')} data-testid="wh-count-add-q" value={q} onChange={(e) => setQ(e.target.value)} />
      {opts.map((o) => <button key={o.id} type="button" className="btn px-2 py-0.5" onClick={() => { onAdd(o.id); setQ(''); }}>{o.code}</button>)}
    </span>
  );
}
