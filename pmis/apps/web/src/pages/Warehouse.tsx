import { useWarehouseBins } from '@/api/warehouseBins';
import { ItemBinsButton } from '@/components/ItemBins';
import { EntityQrButton, entityLink, SerialLabelsButton } from '@/components/EntityQr';
import { Lock, Pencil, Plus, Printer } from 'lucide-react';
import { QueryFallback } from '@/components/States';
import { EntityRelatedButton } from '@/components/EntityRelated';
import { ScanButton } from '@/components/ScanButton';
import { ScreenSettingsLink } from '@/components/ScreenSettingsLink';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useSearchParams } from 'react-router-dom';
import { ApiError } from '@/api/client';
import { useMe } from '@/api/hooks';
import { useRegisterRecord, useUpdateRecord } from '@/api/registers';
import { useRegions } from '@/api/sites';
import type { StockLevel, StockMovement, WarehouseItem } from '@/api/types';
import { useItemColumns, type ItemColumn } from '@/api/warehouseColumns';
import { useListCatalogues } from '@/api/lists';
import { HistoryPanel } from '@/components/RecordTools';
import { useItemHistory } from '@/api/history';
import { useWarehouseLots } from '@/api/settings';
import { usePickList, useSaveStoreBin, useWhStores } from '@/api/warehouseStores';
import { useOrderLines, useWarehouseOrders } from '@/api/p4c';
import { useStockLots, useAddGateLog, useConfigGaps, useGateLog, useRegionVendors, useSaveRegionVendor, type RegionVendor, useDeleteItem, useDispatchList, useMovements, useQuarantineExit, useReverseMovement, useSaveItem, useStock, useValuation, useSetValuation, useReceive, useSerial, useWhDemand, useWhItems, type QuarantineExitBody } from '@/api/warehouse';
import {useStockLots, useAddGateLog, useConfigGaps, useGateLog, useRegionVendors, useSaveRegionVendor, type RegionVendor, useDeleteItem, useDispatchList, useMovements, useQuarantineExit, useReverseMovement, useSaveItem, useStock, useWhDemand, useWhItems, type QuarantineExitBody, useReceive } from '@/api/warehouse';
import { LoadingSkeleton } from '@/components/States';
import { EntityColumnLocks, EntityLockButton } from '@/components/EntityLocks';
import { NEED_TONE } from '@/components/SiteDispatch';
import { errText, FormDialog } from '@/components/FormDialog';
import { InlinePanel } from '@/components/InlinePanel';
import { SavedViews } from '@/components/SavedViews';
import { StandardTable, type StdCol } from '@/components/StandardTable';
import { UnifiedFilter } from '@/components/UnifiedFilter';
import { decodeFilter, encodeFilter, type FilterTree } from '@/api/views';
import { useToast } from '@/components/Toast';
import { hasGrant, isAdmin } from '@/lib/perm';
import { registerErrorMessage } from '@/lib/registerErrors';
import { DateInput } from '@/components/DateInput';
import { ReorderLimits, SupplierReturns } from './WarehouseLogistics';
import { WarehouseStores } from './WarehouseStores';
import { ItemSuppliersDialog } from './WarehouseItemSuppliers';
import { MaterialsFlowTab } from './WarehouseFlow';
import { NewMovement } from './WarehouseNewMovement';

type Tab = 'items' | 'movements' | 'stock' | 'flow' | 'reorder' | 'rma' | 'stores' | 'dispatch' | 'gate' | 'demand' | 'gaps';
type Dlg = { mode: 'new' } | { mode: 'edit' | 'off' | 'del'; item: WarehouseItem } | null;
type Rule = NonNullable<WarehouseItem['need_rules']>[number];
type Form = { code: string; name_en: string; name_ar: string; uom: string; category: string; serial_tracked: boolean; code_source: string; expiry_date: string; rules: Rule[] };
const EMPTY: Form = { code: '', name_en: '', name_ar: '', uom: '', category: '', serial_tracked: false, code_source: 'internal_provisional', expiry_date: '', rules: [] };
/** A need rule as the API takes it back (no id; Q107 status kept). */
const ruleBody = (r: Rule) => ({ need_unit: r.need_unit, quantity: r.quantity ?? null, status: r.status ?? 'pending_configuration', quantity_rule: r.quantity_rule ?? null, applies_when: r.applies_when ?? null });
const TONE: Record<string, string> = { pending: 'bg-lateBg text-lateInk', posted: 'bg-doneBg text-doneInk', cancelled: 'bg-lockBg text-lockInk' };
const useName = () => { const { i18n } = useTranslation(); return (x: { name_en?: string; name_ar?: string | null }) => (i18n.language === 'ar' && x.name_ar) || x.name_en || ''; };

function Items() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const name = useName();
  const admin = isAdmin(useMe(true).data);
  const [q, setQ] = useState('');
  const [inactive, setInactive] = useState(false);
  const list = useWhItems({ q, include_inactive: inactive });
  const save = useSaveItem<WarehouseItem>('/warehouse/items', 'wh-items');
  const del = useDeleteItem();
  const [hist, setHist] = useState<WarehouseItem | null>(null);
  const [sup, setSup] = useState<{ id: string; code: string } | null>(null);
  const histQ = useItemHistory(hist?.id ?? null);
  const [dlg, setDlg] = useState<Dlg>(null);
  const [f, setF] = useState<Form>(EMPTY);
  const cols = useItemColumns().data ?? [];
  /** P6: the values of the extra columns in the form, as text ('true'/'false' for yes/no); empty = no value. */
  const [cv, setCv] = useState<Record<string, string>>({});
  const [fe, setFe] = useState<Record<string, string>>({});
  const [err, setErr] = useState<string | null>(null);
  const items = list.data?.items ?? [];
  const close = () => { setDlg(null); setFe({}); setErr(null); };
  const open = (d: Dlg) => {
    setF(d && d.mode === 'edit' ? { code: d.item.code, name_en: d.item.name_en ?? '', name_ar: d.item.name_ar ?? '', uom: d.item.uom ?? '', category: d.item.category ?? '', serial_tracked: !!d.item.serial_tracked, code_source: d.item.code_source ?? 'internal_provisional', expiry_date: d.item.expiry_date ?? '', rules: d.item.need_rules ?? [] } : EMPTY);
    setCv(d && d.mode === 'edit' ? Object.fromEntries(Object.entries(d.item.custom ?? {}).map(([k, v]) => [k, v === null || v === undefined ? '' : String(v)])) : {});
    setFe({}); setErr(null); setDlg(d);
  };
  // item 10 (migration 1491): the bin per store, only while the setting is on
  const allBins = useWarehouseBins();
  const binsOn = allBins.data?.enabled === true;
  const binText = (id: string) => (allBins.data?.items ?? []).filter((b) => b.item_id === id).map((b) => `${b.site_code}: ${b.bin_location}`).join(', ');
  const colLabel = (c: ItemColumn) => (i18n.language === 'ar' && c.label_ar) || c.label_en;
  const showVal = (c: ItemColumn, v: unknown) => (v === null || v === undefined || v === '' ? '—' : c.data_type === 'bool' ? t(v ? 'wh.yes' : 'wh.no') : String(v));
  const set = (k: keyof Form) => (v: string | boolean) => setF((x) => ({ ...x, [k]: v }));
  const setRule = (i: number, patch: Partial<Rule>) => setF((x) => ({ ...x, rules: x.rules.map((r, j) => (j === i ? { ...r, ...patch } : r)) }));

  const submit = (reason: string) => {
    if (!dlg) return;
    const item = dlg.mode === 'new' ? undefined : dlg.item;
    let body: Record<string, unknown>;
    if (dlg.mode === 'del') {
      del.mutate({ item: dlg.item, reason }, { onSuccess: close, onError: (e) => { close(); toast(registerErrorMessage(t, e), 'err'); } });
      return;
    }
    if (dlg.mode === 'off') body = { is_active: false, reason };
    else {
      const all: Record<string, unknown> = { name_en: f.name_en.trim(), name_ar: f.name_ar.trim() || null, uom: f.uom.trim(), category: f.category.trim() || null, serial_tracked: f.serial_tracked, code_source: f.code_source, expiry_date: f.expiry_date || null };
      const cur = dlg.mode === 'edit' ? dlg.item : null;
      body = { ...(cur ? Object.fromEntries(Object.entries(all).filter(([k, v]) => v !== ((cur as Record<string, unknown>)[k] ?? null))) : { code: f.code.trim(), ...all }), reason };
      // need rules (Q107): sent only when the quantity or the status of one changed
      if (cur && JSON.stringify(f.rules.map(ruleBody)) !== JSON.stringify((cur.need_rules ?? []).map(ruleBody))) body.need_rules = f.rules.map(ruleBody);
      // P6: only the extra columns whose value changed
      const was = (cur?.custom ?? {}) as Record<string, unknown>;
      const custom: Record<string, string | number | boolean | null> = {};
      cols.forEach((c) => {
        const v = (cv[c.code] ?? '').trim();
        if (v === (was[c.code] === null || was[c.code] === undefined ? '' : String(was[c.code]))) return;
        custom[c.code] = v === '' ? null : c.data_type === 'number' ? Number(v) : c.data_type === 'bool' ? v === 'true' : v;
      });
      if (Object.keys(custom).length) body.custom = custom;
      if (cur && Object.keys(body).length === 1) return close();
    }
    save.mutate({ item, body }, {
      onSuccess: close,
      onError: (e) => {
        if (e instanceof ApiError && e.code === 'item_in_use' && dlg.mode === 'edit') {
          const bad = ['uom', 'serial_tracked'].filter((k) => k in body);
          if (bad.length) return setFe(Object.fromEntries(bad.map((k) => [k, registerErrorMessage(t, e)])));
        }
        if (dlg.mode === 'off') { close(); return toast(registerErrorMessage(t, e), 'err'); }
        if (e instanceof ApiError && e.status === 409 && dlg.mode === 'new') return setFe({ code: t('wh.code_taken') });
        setErr(e instanceof ApiError && ['item_in_use', 'insufficient_stock'].includes(e.code) ? registerErrorMessage(t, e) : errText(e, t));
      },
    });
  };
  const Fld = ({ k, label, dir, disabled }: { k: 'code' | 'name_en' | 'name_ar' | 'uom' | 'category'; label: string; dir?: string; disabled?: boolean }) => (
    <label className="block text-sm font-semibold">{label}
      <input className="input mt-1 font-normal" dir={dir} data-testid={`wh-f-${k}`} disabled={disabled} value={f[k]} onChange={(e) => set(k)(e.target.value)} />
      {fe[k] && <span role="alert" data-testid={`wh-error-${k}`} className="mt-1 block font-normal text-lateInk">{fe[k]}</span>}
    </label>
  );

  const stdCols: StdCol<WarehouseItem>[] = [
    { id: 'code', label: t('wh.code'), w: 170, pinned: true, text: (x) => x.code,
      cell: (x) => <span className="mono font-bold">{x.code}{x.code_source === 'internal_provisional' && <span className="chip ms-2 bg-waitBg font-normal text-waitInk" data-testid={`wh-provisional-${x.code}`} title={t('wh.code_source')}>{t('wh.cs_internal_provisional')}</span>}</span> },
    { id: 'name', label: t('wh.name'), w: 260, multi: true, text: (x) => name(x),
      cell: (x) => <>{name(x)}{(() => { const pend = (x.need_rules ?? []).filter((r) => r.status !== 'confirmed').length; return pend > 0 ? <span className="chip ms-2 bg-waitBg text-waitInk" data-testid={`wh-need-pending-${x.code}`}>{t('wh.need_pending_n', { count: pend })}</span> : null; })()}</> },
    { id: 'uom', label: t('wh.uom'), w: 90, text: (x) => x.uom ?? '', cell: (x) => x.uom },
    { id: 'category', label: t('wh.category'), w: 140, text: (x) => x.category ?? '', cell: (x) => x.category ?? '—' },
    ...(binsOn ? [{ id: 'bin', label: t('wh.bins_column'), w: 180, multi: true, text: (x: WarehouseItem) => binText(x.id), cell: (x: WarehouseItem) => <span data-testid={`wh-bin-${x.code}`}>{binText(x.id) || '—'}</span> } as StdCol<WarehouseItem>] : []),
    { id: 'serial', label: t('wh.serial'), w: 90, text: (x) => (x.serial_tracked ? t('wh.yes') : t('wh.no')), cell: (x) => (x.serial_tracked ? t('wh.yes') : t('wh.no')) },
    { id: 'expiry_date', label: t('wh.expiry_date'), w: 120, text: (x) => x.expiry_date ?? '', cell: (x) => <span data-testid={`wh-expiry-${x.code}`}>{x.expiry_date ?? '—'}</span> },
    ...cols.map((c): StdCol<WarehouseItem> => ({ id: `cv_${c.code}`, label: colLabel(c), w: 140, text: (x) => showVal(c, (x.custom ?? {})[c.code]), cell: (x) => <span data-testid={`wh-cv-${x.code}-${c.code}`}>{showVal(c, (x.custom ?? {})[c.code])}</span> })),
    { id: 'status', label: t('wh.status'), w: 110, text: (x) => t(x.is_active ? 'wh.active' : 'wh.inactive'), cell: (x) => <span className={`chip ${x.is_active ? 'bg-doneBg text-doneInk' : 'bg-lockBg text-lockInk'}`}>{t(x.is_active ? 'wh.active' : 'wh.inactive')}</span> },
    { id: 'qr', label: t('entity_qr.column'), w: 150, multi: true, action: true, text: () => '', cell: (x) => <span className="flex flex-wrap gap-1"><EntityQrButton testid={`wh-qr-${x.code}`} labels={[{ url: entityLink('warehouse_item', { code: x.code }), code: x.code, name: x.name_en, name_ar: x.name_ar, lines: [x.category ?? '', x.uom ?? '', ...(binsOn && binText(x.id) ? [`${t('wh.bins_column')}: ${binText(x.id)}`] : [])].filter(Boolean) }]} />{binsOn && <ItemBinsButton item={{ id: x.id, code: x.code }} admin={admin} />}{x.serial_tracked && <SerialLabelsButton item={{ id: x.id, code: x.code, name_en: x.name_en, name_ar: x.name_ar }} />}</span> },
    { id: 'related', label: t('related.title'), w: 100, action: true, text: () => '', cell: (x) => <EntityRelatedButton kind="warehouse_item" id={x.id} testid={`wh-related-${x.code}`} /> },
    { id: 'actions', label: '', w: 260, action: true, multi: true, text: () => '', cell: (x) => admin ? <span className="flex flex-wrap justify-end gap-1">
      <button className="btn" data-testid={`wh-sup-open-${x.code}`} title={t('wh.sup_open_hint')} onClick={() => setSup({ id: x.id, code: x.code })}>{t('wh.sup_open')}</button>
      <button className="btn" data-testid={`wh-history-${x.code}`} onClick={() => setHist(x)}>{t('history.open')}</button>
      {x.is_active && <>
      <button className="btn" data-testid={`wh-edit-${x.code}`} onClick={() => open({ mode: 'edit', item: x })}>{t('wh.edit')}</button>
      <button className="btn" data-testid={`wh-off-${x.code}`} onClick={() => open({ mode: 'off', item: x })}>{t('wh.deactivate')}</button>
      {x.deletable && <button className="btn" data-testid={`wh-del-${x.code}`} onClick={() => open({ mode: 'del', item: x })}>{t('wh.delete')}</button>}</>}
      <EntityLockButton kind="wh_item" id={x.id} testid={`wh-lock-${x.code}`} /></span> : null },
  ];
  return (
    <div data-testid="wh-items">
      {admin && <EntityColumnLocks kind="wh_item" testid="wh-column-locks" options={[
        ...(['name_en', 'name_ar', 'uom', 'category', 'serial_tracked', 'code_source', 'manufacturer', 'contract_qty', 'planned_delivery_date', 'expiry_date', 'progress_item_code'] as const).map((c) => ({ code: c, label: t(`wh.${c === 'serial_tracked' ? 'serial' : c}`, { defaultValue: c }) })),
        ...cols.map((c) => ({ code: c.code, label: colLabel(c) })),
      ]} />}
      <StandardTable<WarehouseItem> headTestId={(id) => (id.startsWith('cv_') ? `wh-colh-${id.slice(3)}` : undefined)} screen="warehouse-items" testid="wh-item-table" cols={stdCols} rows={items} rowId={(x) => x.id} rowTestId={(x) => `wh-item-${x.code}`}
        loading={list.isLoading} error={list.isError} onRetry={() => void list.refetch()} empty={t('wh.empty')} exportName="warehouse-items" noun="items"
        query={q} onQuery={setQ} searchTestId="wh-search"
        views={<SavedViews<Record<string, unknown>> screen="warehouse-items" value={{ q, inactive }} empty={{ q: '', inactive: false }} onApply={(v) => { setQ(String(v.q ?? '')); setInactive(v.inactive === true); }} />}
        extra={<><ScanButton testId="wh-scan" onScan={setQ} /><label className="flex items-center gap-2 text-sm"><input type="checkbox" data-testid="wh-show-inactive" checked={inactive} onChange={(e) => setInactive(e.target.checked)} />{t('wh.show_inactive')}</label></>}
        primary={admin ? <button className="btn btn-primary" data-testid="wh-new" onClick={() => open({ mode: 'new' })}><Plus size={16} />{t('wh.new_item')}</button> : undefined} />
      {sup && <ItemSuppliersDialog item={sup} onClose={() => setSup(null)} />}
      {hist && <HistoryPanel testid="wh-history-dialog" title={t('history.title_item', { code: hist.code })} entries={histQ.data} loading={histQ.isLoading} onClose={() => setHist(null)}
        onRestore={(e) => {
          // Restore = the old values through the normal writer (PATCH items/:id): rights, locks, reason and audit as for any edit
          // every field the item writer accepts; the code (identity), version and timestamps are not restorable
          const EDITABLE = ['name_en', 'name_ar', 'uom', 'category', 'serial_tracked', 'manufacturer', 'contract_qty', 'planned_delivery_date', 'expiry_date', 'progress_item_code', 'code_source', 'is_active'];
          const body: Record<string, unknown> = Object.fromEntries(e.changes.filter((c) => EDITABLE.includes(c.field)).map((c) => [c.field, c.from ?? null]));
          const cc = e.changes.find((c) => c.field === 'custom');
          if (cc) {
            // extra columns: the old values, and null for a column that had no value before
            const was = (cc.from ?? {}) as Record<string, unknown>; const now = (cc.to ?? {}) as Record<string, unknown>;
            const custom: Record<string, unknown> = {};
            Object.keys({ ...was, ...now }).forEach((k) => { if (JSON.stringify(was[k] ?? null) !== JSON.stringify(now[k] ?? null)) custom[k] = was[k] ?? null; });
            if (Object.keys(custom).length) body.custom = custom;
          }
          const nr = e.changes.find((c) => c.field === 'need_rules');
          if (nr && Array.isArray(nr.from)) body.need_rules = nr.from;
          if (!Object.keys(body).length) return;
          save.mutate({ item: hist, body: { ...body, reason: `Restore ${e.action} ${e.at.slice(0, 10)}` } }, { onSuccess: () => { setHist(null); toast(t('history.restored')); }, onError: (er) => toast(registerErrorMessage(t, er), 'err') });
        }} />}
      {dlg && (
        <FormDialog open onClose={close} testid="wh-dialog" busy={save.isPending || del.isPending} error={err} onSubmit={submit}
          title={t(dlg.mode === 'new' ? 'wh.new_title' : dlg.mode === 'edit' ? 'wh.edit_title' : dlg.mode === 'del' ? 'wh.delete_title' : 'wh.deactivate_title')}
          disabled={dlg.mode !== 'off' && dlg.mode !== 'del' && (!f.code.trim() || !f.name_en.trim() || !f.uom.trim())}>
          {dlg.mode === 'off' || dlg.mode === 'del' ? <p>{name(dlg.item)} ({dlg.item.code}){dlg.mode === 'del' && <span className="block text-mute" data-testid="wh-del-note">{t('wh.delete_note')}</span>}</p> : <>
            {Fld({ k: 'code', label: t('wh.code'), disabled: dlg.mode === 'edit' })}
            {Fld({ k: 'name_en', label: t('wh.name_en') })}
            {Fld({ k: 'name_ar', label: t('wh.name_ar'), dir: 'rtl' })}
            {Fld({ k: 'uom', label: t('wh.uom') })}
            {Fld({ k: 'category', label: t('wh.category') })}
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" data-testid="wh-f-serial" checked={f.serial_tracked} onChange={(e) => set('serial_tracked')(e.target.checked)} />{t('wh.serial')}</label>
            {fe.serial_tracked && <p role="alert" data-testid="wh-error-serial_tracked" className="text-lateInk">{fe.serial_tracked}</p>}
            <label className="block text-sm font-semibold">{t('wh.code_source')}
              <select className="input mt-1 font-normal" data-testid="wh-f-code_source" value={f.code_source} onChange={(e) => set('code_source')(e.target.value)}>
                {['master', 'internal_provisional'].map((c) => <option key={c} value={c}>{t(`wh.cs_${c}`)}</option>)}
              </select>
            </label>
            <label className="block text-sm font-semibold">{t('wh.expiry_date')}
              <DateInput className="input mt-1 font-normal" data-testid="wh-f-expiry_date" value={f.expiry_date} onChange={(e) => set('expiry_date')(e.target.value)} />
              <span className="block text-mute font-normal" data-testid="wh-expiry-hint">{t('wh.expiry_hint')}</span>
            </label>
            {cols.map((c) => (
              <label key={c.code} className="block text-sm font-semibold">{colLabel(c)}
                {c.data_type === 'bool' ? (
                  <select className="input mt-1 font-normal" data-testid={`wh-f-cv-${c.code}`} value={cv[c.code] ?? ''} onChange={(e) => setCv((x) => ({ ...x, [c.code]: e.target.value }))}>
                    <option value="" />{['true', 'false'].map((b) => <option key={b} value={b}>{t(b === 'true' ? 'wh.yes' : 'wh.no')}</option>)}
                  </select>
                ) : (
                  c.data_type === 'date'
                    ? <DateInput className="input mt-1 font-normal" data-testid={`wh-f-cv-${c.code}`} value={cv[c.code] ?? ''} onChange={(e) => setCv((x) => ({ ...x, [c.code]: e.target.value }))} />
                    : <input className="input mt-1 font-normal" type={c.data_type === 'number' ? 'number' : 'text'} step="any" data-testid={`wh-f-cv-${c.code}`} value={cv[c.code] ?? ''} onChange={(e) => setCv((x) => ({ ...x, [c.code]: e.target.value }))} />
                )}
              </label>
            ))}
            {dlg.mode === 'edit' && f.rules.length > 0 && (
              <fieldset className="space-y-2" data-testid="wh-f-rules"><legend className="text-sm font-semibold">{t('wh.need')}</legend>
                {f.rules.map((r, i) => (
                  <div key={i} className="flex flex-wrap items-center gap-2 text-sm" data-testid={`wh-f-rule-${i}`}>
                    <span className="min-w-28">{r.need_unit}</span>
                    <input type="number" min={0} step="any" className="input w-24" aria-label={`${t('wh.need')} ${r.need_unit}`} data-testid={`wh-f-rule-qty-${i}`} value={r.quantity ?? ''}
                      onChange={(e) => setRule(i, { quantity: e.target.value === '' ? null : Number(e.target.value) })} />
                    <select className="input w-auto" aria-label={t('wh.status')} data-testid={`wh-f-rule-status-${i}`} value={r.status ?? 'pending_configuration'}
                      onChange={(e) => setRule(i, { status: e.target.value as Rule['status'] })}>
                      {['confirmed', 'pending_configuration'].map((c) => <option key={c} value={c}>{t(`wh.rs_${c}`)}</option>)}
                    </select>
                  </div>
                ))}
                {fe.need_rules && <p role="alert" data-testid="wh-error-need_rules" className="text-lateInk">{fe.need_rules}</p>}
              </fieldset>
            )}
          </>}
        </FormDialog>
      )}
    </div>
  );
}

function Movements({ movementId }: { movementId?: string | null }) {
  const { t } = useTranslation();
  const [status, setStatus] = useState('');
  const [adv, setAdv] = useState('');
  const list = useMovements(status, adv);
  const [editing, setEditing] = useState<string | null>(null);
  const [reversing, setReversing] = useState<string | null>(null);
  const [picking, setPicking] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  // DN and RN, and the quarantine exits (Q270); the other documents (PL, OPEN, ADJ) have no site and are kept in the register.
  const items = (list.data?.items ?? []).filter((m) => m.kind === 'issue' || m.kind === 'return' || m.kind === 'quarantine_exit');
  // A-08: a ?movement= link opens the movement: expand its edit form when it is editable, and bring its row into view.
  /* eslint-disable react-hooks/set-state-in-effect -- opening a linked movement is a one-shot external trigger (the URL), not derived state */
  useEffect(() => {
    if (!movementId || !list.isSuccess) return;
    const m = (list.data?.items ?? []).find((x) => x.id === movementId);
    if (!m) return;
    if (m.status === 'pending' && m.register_record_id) setEditing(m.id);
    document.querySelector(`[data-testid="wh-mv-${m.doc_no ?? m.id}"]`)?.scrollIntoView?.({ block: 'nearest' });
  }, [movementId, list.isSuccess, list.data]);
  /* eslint-enable react-hooks/set-state-in-effect */
  const stdCols: StdCol<StockMovement>[] = [
    { id: 'doc_no', label: t('wh.doc_no'), w: 150, pinned: true, text: (m) => m.doc_no ?? '', cell: (m) => <span className="mono font-bold">{m.register_record_id ? <Link className="underline" to={`/registers/warehouse?record=${m.register_record_id}`}>{m.doc_no ?? '—'}</Link> : (m.doc_no ?? '—')}</span> },
    { id: 'type', label: t('wh.type'), w: 220, multi: true, text: (m) => (m.record_type ?? m.kind).toUpperCase(),
      cell: (m) => <>{(m.record_type ?? m.kind).toUpperCase()}{m.exit_kind && <span className="chip ms-2 bg-waitBg font-normal text-waitInk" data-testid={`wh-mv-exit-${m.doc_no ?? m.id}`} title={m.exit_reason ?? undefined}>{t(`wh.qx_${m.exit_kind}`)}</span>}{m.doc_no_locked && <Lock size={12} className="ms-1 inline text-mute" aria-label={t('wh.locked_hint')} data-testid={`wh-mv-locked-${m.doc_no ?? m.id}`} />}</> },
    { id: 'site', label: t('wh.site'), w: 120, text: (m) => m.site_code ?? '', cell: (m) => m.site_code ?? '—' },
    { id: 'qty', label: t('wh.qty'), w: 90, text: (m) => String(m.lines.reduce((a, l) => a + l.qty, 0)), cell: (m) => m.lines.reduce((a, l) => a + l.qty, 0) },
    { id: 'status', label: t('wh.status'), w: 120, multi: true, text: (m) => t(`wh.st_${m.status}`), cell: (m) => <span className={`chip ${TONE[m.status]}`} data-testid={`wh-mv-status-${m.doc_no ?? m.id}`}>{t(`wh.st_${m.status}`)}</span> },
    { id: 'actions', label: '', w: 280, action: true, multi: true, text: () => '', cell: (m) => <span className="flex flex-wrap justify-end gap-1">{m.register_record_id && (m.status === 'pending'
        ? <button className="btn" data-testid={`wh-mv-edit-open-${m.doc_no ?? m.id}`} onClick={() => setEditing(m.id)}><Pencil size={14} />{t('wh.mv_edit')}</button>
        : <span className="inline-flex items-center gap-1 text-xs text-mute" data-testid={`wh-mv-lock-${m.doc_no ?? m.id}`} title={t(`wh.mv_locked_${m.status}`, { defaultValue: '' })}><Lock size={12} />{t(m.status === 'posted' ? 'wh.mv_locked_posted' : 'wh.mv_locked_cancelled')}</span>)}
        {m.kind === 'issue' && <button className="btn" title={t('wh.pk_hint')} data-testid={`wh-mv-pick-open-${m.doc_no ?? m.id}`} onClick={() => setPicking(m.id)}>{t('wh.mv_pick')}</button>}
        {m.status === 'posted' && m.site_id && COUNTERPART[m.record_type ?? ''] && <button className="btn" data-testid={`wh-mv-reverse-open-${m.doc_no ?? m.id}`} onClick={() => setReversing(m.id)}>{t('wh.mv_reverse')}</button>}</span> },
  ];
  return (
    <div data-testid="wh-movements">
      {creating && <NewMovement onClose={() => setCreating(false)} />}
      <StandardTable<StockMovement> screen="warehouse-movements" testid="wh-movement-table" cols={stdCols} rows={items} rowId={(m) => m.id} rowTestId={(m) => `wh-mv-${m.doc_no ?? m.id}`} rowAttrs={(m) => ({ 'data-status': m.status })} activeId={movementId ?? null}
        loading={list.isLoading} error={list.isError} onRetry={() => void list.refetch()} empty={t('wh.empty')} exportName="warehouse-movements" noun="documents"
        views={<SavedViews<Record<string, unknown>> screen="warehouse-movements" value={{ status, ...(decodeFilter(adv) ? { advanced: decodeFilter(adv) } : {}) }} empty={{ status: '' }}
          onApply={(v) => { setStatus(String(v.status ?? '')); setAdv(encodeFilter((v as { advanced?: FilterTree }).advanced)); }} />}
        filter={<UnifiedFilter screen="warehouse-movements" value={decodeFilter(adv)} onChange={(tree) => setAdv(encodeFilter(tree))} onClearAll={() => setAdv('')} />}
        extra={<><button type="button" className="btn" data-testid="wh-nm-open" onClick={() => setCreating(true)}><Plus size={14} />{t('wh.nm_open')}</button><select className="input w-auto" aria-label={t('wh.status')} data-testid="wh-filter-status" value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">{t('wh.all_statuses')}</option>{['pending', 'posted', 'cancelled'].map((x) => <option key={x} value={x}>{t(`wh.st_${x}`)}</option>)}
        </select></>}
        rowExpand={(m) => editing === m.id && m.register_record_id ? <div role="row" className="border-b border-line p-2"><MovementEdit recordId={m.register_record_id} doc={m.doc_no ?? ''} onClose={() => setEditing(null)} /></div>
          : picking === m.id ? <div role="row" className="border-b border-line p-2"><PickListPanel m={m} onClose={() => setPicking(null)} /></div>
          : reversing === m.id ? <div role="row" className="border-b border-line p-2"><ReverseMovement m={m} onClose={() => setReversing(null)} /></div> : null} />
    </div>
  );
}

/**
 * Pending document: edit in place through the existing register record edit path (PATCH /registers/warehouse/records/:id, same permissions, If-Match
 * version and audit, no new write path; the register edit has no reason field, so none is asked; the server decides who may edit and when). Lines are not edited: stock is computed from the movements only.
 */
function MovementEdit({ recordId, doc, onClose }: { recordId: string; doc: string; onClose: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const rec = useRegisterRecord('warehouse', recordId);
  const upd = useUpdateRecord('warehouse');
  const cur = rec.data;
  const [f, setF] = useState<{ doc_date?: string; remark?: string }>({});
  const val = (k: 'doc_date' | 'remark') => f[k] ?? (typeof cur?.data?.[k] === 'string' ? (cur.data[k] as string) : '');
  return (
    <InlinePanel onClose={onClose} testid="wh-mv-edit" title={t('wh.mv_edit_title', { doc })} busy={upd.isPending || !cur} disabled={!cur || !Object.keys(f).length}
      error={upd.isError ? registerErrorMessage(t, upd.error) : null}
      withReason={false} onSubmit={() => cur && upd.mutate({ record: cur, patch: { data: f } }, { onSuccess: () => { toast(t('wh.mv_saved'), 'ok'); onClose(); } })}>
      <label className="block text-sm font-semibold">{t('wh.mv_doc_date')}
        <DateInput className="input mt-1 font-normal" data-testid="wh-mv-edit-date" value={val('doc_date')} onChange={(e) => setF({ ...f, doc_date: e.target.value })} /></label>
      <label className="block text-sm font-semibold">{t('wh.mv_remark')}
        <input className="input mt-1 font-normal" data-testid="wh-mv-edit-remark" value={val('remark')} onChange={(e) => setF({ ...f, remark: e.target.value })} /></label>
      <p className="text-xs text-mute">{t('wh.mv_lines_note')}</p>
    </InlinePanel>
  );
}

/** Contract 0.15.1595: read-only pick list of a delivery document, in walking order by bin; prints from the browser. */
function PickListPanel({ m, onClose }: { m: StockMovement; onClose: () => void }) {
  const { t } = useTranslation();
  const q = usePickList(m.id);
  const d = q.data;
  const saveBin = useSaveStoreBin();
  const [reason, setReason] = useState('');
  const [edits, setEdits] = useState<Record<string, string>>({});
  const canEdit = !!d?.store_id && !!d?.bins_enabled;
  return (
    <div data-testid="wh-pick" className="space-y-2 print:text-black">
      <div className="flex items-center justify-between gap-2">
        <b>{t('wh.pk_title', { doc: m.doc_no ?? '' })}</b>
        <span className="flex gap-1 print:hidden">
          <button className="btn" data-testid="wh-pick-print" onClick={() => window.print()}><Printer size={14} />{t('wh.pk_print')}</button>
          <button className="btn" data-testid="wh-pick-close" onClick={onClose}>{t('wh.pk_close')}</button>
        </span>
      </div>
      {q.isLoading && <p className="text-sm text-mute">…</p>}
      {q.isError && <p className="text-sm text-bad" role="alert">{errText(q.error, t)}</p>}
      {d && (<>
        <p className="text-sm text-mute">{d.store_code && <>{t('wh.pk_store')}: <b className="mono" data-testid="wh-pick-store">{d.store_code}</b> · </>}{d.site_code && <>{t('wh.pk_site')}: <b className="mono">{d.site_code}</b> · </>}{t('wh.pk_walk')}</p>
        {canEdit && d.lines.length > 0 && <label className="block text-sm print:hidden">{t('wh.pk_reason')}<input className="input ms-2 w-64" data-testid="wh-pick-reason" value={reason} onChange={(e) => setReason(e.target.value)} /></label>}
        {saveBin.isError && <p className="text-sm text-bad" role="alert" data-testid="wh-pick-bin-error">{errText(saveBin.error, t)}</p>}
        {d.lines.length === 0 ? <p className="text-sm" data-testid="wh-pick-none">{t('wh.pk_none')}</p> : (
          <table className="w-full text-sm" data-testid="wh-pick-table">
            <thead><tr className="text-start"><th className="text-start">{t('wh.pk_bin')}</th><th className="text-start">{t('wh.pk_item')}</th><th className="text-start">{t('wh.pk_qty')}</th></tr></thead>
            <tbody>{d.lines.map((l) => (
              <tr key={l.item_id} data-testid={`wh-pick-line-${l.item_code}`}>
                <td className="mono">{l.bins.length ? l.bins.map((b) => `${b.bin_location} (${b.site_code})`).join(', ') : '—'}</td>
                <td><b className="mono">{l.item_code}</b> {l.description}</td>
                <td>{l.qty}{l.uom ? ` ${l.uom}` : ''}</td>
                {canEdit && <td className="print:hidden"><input className="input w-28" aria-label={t('wh.pk_set_bin')} title={t('wh.pk_set_bin_hint')} data-testid={`wh-pick-bin-${l.item_code}`} maxLength={60} value={edits[l.item_id] ?? ''} onChange={(e) => setEdits({ ...edits, [l.item_id]: e.target.value })} />
                  <button className="btn ms-1" data-testid={`wh-pick-bin-save-${l.item_code}`} disabled={saveBin.isPending || reason.trim().length < 3 || edits[l.item_id] === undefined} onClick={() => d?.store_id && saveBin.mutate({ item_id: l.item_id, store_id: d.store_id, bin_location: edits[l.item_id] ?? '', reason: reason.trim() }, { onSuccess: () => setEdits((x) => { const n = { ...x }; delete n[l.item_id]; return n; }) })}>{t('wh.pk_save_bin')}</button></td>}
              </tr>))}</tbody>
          </table>)}
      </>)}
    </div>
  );
}

const COUNTERPART: Record<string, 'te_dn' | 'cw_dn' | 'te_rn' | 'cw_rn'> = { te_dn: 'te_rn', cw_dn: 'cw_rn', te_rn: 'te_dn', cw_rn: 'cw_dn' };

/**
 * Posted document: no direct edit. The correction is a reversal movement (the counterpart document with the same lines) that goes through the normal
 * creation and approval. Serial numbers are not copied: a serial-tracked item is refused by the server with its own message and is corrected by a new document.
 */
function ReverseMovement({ m, onClose }: { m: StockMovement; onClose: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const rev = useReverseMovement();
  const rt = COUNTERPART[m.record_type ?? ''];
  return (
    <InlinePanel onClose={onClose} testid="wh-mv-reverse" title={t('wh.mv_reverse_title', { doc: m.doc_no ?? '' })} busy={rev.isPending} disabled={!rt || !m.site_id}
      error={rev.isError ? registerErrorMessage(t, rev.error) : null}
      onSubmit={(reason) => rt && m.site_id && rev.mutate({ record_type: rt, site_id: m.site_id, ...(m.store_id ? { store_id: m.store_id } : {}), reason, remark: t('wh.mv_reverse_remark', { doc: m.doc_no ?? '' }), lines: m.lines.map((l) => ({ item_id: l.item_id, qty: l.qty })) }, { onSuccess: (r) => { toast(t('wh.mv_reverse_done', { doc: r.doc_no ?? '' }), 'ok'); onClose(); } })}>
      <p className="text-sm text-mute">{t('wh.mv_reverse_note', { type: (rt ?? '').toUpperCase() })}</p>
      <ul className="list-disc ps-5 text-sm" data-testid="wh-mv-reverse-lines">{m.lines.map((l) => <li key={l.item_id}><b className="mono">{l.item_code}</b> {l.qty}</li>)}</ul>
    </InlinePanel>
  );
}

type ExitKind = QuarantineExitBody['exit_kind'];
const EXIT_KINDS: ExitKind[] = ['repaired', 'written_off', 'returned_to_supplier'];

/** Q270 (contract 0.13.1): one Warehouse document that takes quarantined stock out again, with a reason; L2 approves it in the register. */
function ExitDialog({ row, onClose }: { row: StockLevel; onClose: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const save = useQuarantineExit();
  const free = (row.quarantine ?? 0) - (row.quarantine_pending ?? 0);
  const [kind, setKind] = useState<ExitKind>('repaired');
  const [qty, setQty] = useState(String(free));
  const [serials, setSerials] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const n = Number(qty);
  const submit = (reason: string) => {
    const list = serials.split('\n').map((x) => x.trim()).filter(Boolean);
    save.mutate({ exit_kind: kind, reason, lines: [{ item_id: row.item_id, qty: n, ...(list.length ? { serials: list } : {}) }] }, {
      onSuccess: (m) => { toast(t('wh.qx_done', { doc_no: m.doc_no ?? '' }), 'ok'); onClose(); },
      onError: (e) => {
        if (e instanceof ApiError) {
          if (e.code === 'insufficient_stock') return setErr(t('wh.qx_err_too_many'));
          const code = (e.problem.errors ?? []).map((x) => x.code).find((c) => t(`wh.qx_err_${c}`) !== `wh.qx_err_${c}`);
          if (code) return setErr(t(`wh.qx_err_${code}`));
        }
        setErr(errText(e, t));
      },
    });
  };
  return (
    <FormDialog open onClose={onClose} testid="wh-qx" busy={save.isPending} error={err} onSubmit={submit} title={t('wh.qx_title')} submitLabel={t('wh.qx_submit')} disabled={!(n > 0) || n > free}>
      <p className="text-sm"><b className="mono">{row.item_code}</b> {row.item_name}</p>
      <p className="text-sm text-mute" data-testid="wh-qx-free">{t('wh.qx_available', { count: free })}</p>
      <label className="block text-sm font-semibold">{t('wh.qx_kind')}
        <select className="input mt-1 font-normal" data-testid="wh-qx-kind" value={kind} onChange={(e) => setKind(e.target.value as ExitKind)}>
          {EXIT_KINDS.map((k) => <option key={k} value={k}>{t(`wh.qx_${k}`)}</option>)}
        </select>
      </label>
      <label className="block text-sm font-semibold">{t('wh.qx_qty')}
        <input type="number" min={0} step="any" className="input mt-1 font-normal" data-testid="wh-qx-qty" value={qty} onChange={(e) => setQty(e.target.value)} />
      </label>
      <label className="block text-sm font-semibold">{t('wh.qx_serials')}
        <textarea className="input mt-1 min-h-16 font-normal" dir="ltr" data-testid="wh-qx-serials" value={serials} onChange={(e) => setSerials(e.target.value)} />
      </label>
      <ScanButton testId="wh-qx-scan" onScan={(v) => setSerials((x) => (x.split('\n').map((l) => l.trim()).includes(v) ? x : `${x.trimEnd()}${x.trim() ? '\n' : ''}${v}\n`))} />
    </FormDialog>
  );
}

/**
 * Serial lookup (1497, item 8): one serial with its state (in stock, issued, faulty, scrapped), its history from the documents that name it, and the
 * Tools & Equipment record with the same Serial No. (stock and custody in one scan). Reads GET /warehouse/serials/{serial}; no second record is kept.
 */
function SerialPanel() {
  const { t, i18n } = useTranslation();
  const [text, setText] = useState('');
  const [serial, setSerial] = useState('');
  const r = useSerial(serial);
  const d = r.data;
  return (
    <section className="card mb-3 space-y-2 p-3" data-testid="wh-serial">
      <h2 className="font-semibold" title={t('wh.serial_hint')}>{t('wh.serial_lookup')}</h2>
      <form className="flex flex-wrap items-center gap-2" onSubmit={(e) => { e.preventDefault(); setSerial(text.trim()); }}>
        <input className="input w-64" dir="ltr" aria-label={t('wh.serial_no')} title={t('wh.serial_hint')} data-testid="wh-serial-input" value={text} onChange={(e) => setText(e.target.value)} />
        <ScanButton testId="wh-serial-scan" onScan={(v) => { setText(v); setSerial(v.trim()); }} />
        <button className="btn" type="submit" data-testid="wh-serial-go" disabled={!text.trim()}>{t('wh.serial_find')}</button>
      </form>
      {r.isError && serial && <p role="alert" className="text-sm text-lateInk" data-testid="wh-serial-none">{t('wh.serial_none')}</p>}
      {d && (
        <div className="space-y-2 text-sm" data-testid="wh-serial-result">
          <p>
            <b className="mono">{d.serial_no}</b> <span className="chip border border-line" data-testid="wh-serial-state" title={t(`wh.serial_state_hint_${d.state}`)}>{t(`wh.serial_state_${d.state}`)}</span>
            {' '}<span className="mono">{d.item.code}</span> {d.item.name}{d.site_code ? <> · {t('wh.site')} <b>{d.site_code}</b></> : null}
          </p>
          {d.equipment ? (
            <p data-testid="wh-serial-equipment">
              {t('wh.serial_equipment')}: <Link className="underline" to={`/registers/tools_equipment?record=${d.equipment.record_id}`}>{d.equipment.equipment_no ?? d.equipment.record_id}</Link>
              {d.equipment.custodian ? <> · {t('wh.serial_custodian')} {d.equipment.custodian.display_name}</> : null}
              {d.equipment.next_due_date ? <> · {t('wh.serial_due')} {d.equipment.next_due_date}</> : null}
            </p>
          ) : <p className="text-mute" data-testid="wh-serial-no-equipment">{t('wh.serial_no_equipment')}</p>}
          <ol className="list-decimal ps-5" data-testid="wh-serial-history">
            {d.history.map((h) => (
              <li key={`${h.movement_id}`}>{new Date(h.at).toLocaleDateString(i18n.language)} · <span className="mono">{h.doc_no ?? (h.record_type ?? h.kind).toUpperCase()}</span> · {t(`wh.st_${h.status}`)}{h.site_code ? ` · ${h.site_code}` : ''}{h.condition ? ` · ${h.condition}` : ''}</li>
            ))}
          </ol>
        </div>
      )}
    </section>
  );
}

/** The valuation switch (1497, item 9): off by default; a System Admin turns it on with a reason. */
function ValuationSwitch({ enabled, version }: { enabled: boolean; version: number }) {
  const { t } = useTranslation();
  const toast = useToast();
  const set = useSetValuation();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button className="btn" data-testid="wh-val-toggle" title={t('wh.val_hint')} onClick={() => setOpen(true)}>{t(enabled ? 'wh.val_turn_off' : 'wh.val_turn_on')}</button>
      <FormDialog open={open} onClose={() => setOpen(false)} testid="wh-val" title={t('wh.val_title')} submitLabel={t('wh.val_save')} busy={set.isPending} error={set.isError ? errText(set.error, t) : null}
        onSubmit={(reason) => set.mutate({ enabled: !enabled, reason, version }, { onSuccess: () => { toast(t('wh.val_saved'), 'ok'); setOpen(false); } })}>
        <p className="text-sm text-mute">{t('wh.val_hint')}</p>
      </FormDialog>
    </>
  );
}

/** One line of a receipt. Extra per-line fields (for example a lot) are added as keys of the line and one input each here. */
type RLine = { item_id: string; qty: string; unit_cost: string; serials: string; lot_no: string; lot_expiry: string };
const NEW_LINE: RLine = { item_id: '', qty: '', unit_cost: '', serials: '', lot_no: '', lot_expiry: '' };
function ReceiptLineFields({ line, items, costOn, lotsOn, onChange, idx }: { line: RLine; items: StockLevel[]; costOn: boolean; lotsOn: boolean; onChange: (p: Partial<RLine>) => void; idx: number }) {
  const { t } = useTranslation();
  return (
    <div className="grid grid-cols-1 gap-2 rounded border border-line p-2 sm:grid-cols-4" data-testid={`wh-rc-line-${idx}`}>
      <select className="input" aria-label={t('wh.code')} data-testid={`wh-rc-item-${idx}`} value={line.item_id} onChange={(e) => onChange({ item_id: e.target.value })}>
        <option value="">{t('wh.rc_pick_item')}</option>
        {items.map((i) => <option key={i.item_id} value={i.item_id}>{i.item_code} {i.item_name}</option>)}
      </select>
      <input className="input" type="number" min="0" step="any" aria-label={t('wh.qty')} data-testid={`wh-rc-qty-${idx}`} value={line.qty} onChange={(e) => onChange({ qty: e.target.value })} />
      {costOn && <input className="input" type="number" min="0" step="any" aria-label={t('wh.unit_cost')} title={t('wh.unit_cost_hint')} placeholder={t('wh.unit_cost')} data-testid={`wh-rc-cost-${idx}`} value={line.unit_cost} onChange={(e) => onChange({ unit_cost: e.target.value })} />}
      <textarea className="input min-h-10" dir="ltr" aria-label={t('wh.qx_serials')} placeholder={t('wh.qx_serials')} data-testid={`wh-rc-serials-${idx}`} value={line.serials} onChange={(e) => onChange({ serials: e.target.value })} />
      {lotsOn && (
        <div className="flex flex-wrap items-center gap-2 sm:col-span-4" title={t('whlots.rc_hint')} data-testid={`wh-rc-lot-${idx}`}>
          <input className="input w-48" dir="ltr" aria-label={t('whlots.lot')} placeholder={t('whlots.lot')} data-testid={`wh-rc-lotno-${idx}`} maxLength={60} value={line.lot_no} onChange={(e) => onChange({ lot_no: e.target.value })} />
          <label className="flex items-center gap-1 text-sm">{t('whlots.expiry')}
            <input className="input" type="date" data-testid={`wh-rc-lotexp-${idx}`} value={line.lot_expiry} onChange={(e) => onChange({ lot_expiry: e.target.value })} /></label>
          <span className="text-xs text-mute">{t('whlots.rc_hint')}</span>
        </div>
      )}
    </div>
  );
}

/** Receive stock (1497): a packing list (PL) or opening balance (OPEN) through the existing POST /warehouse/movements, with an optional unit cost per line while the valuation is on. */
function ReceiveDialog({ items, costOn, onClose }: { items: StockLevel[]; costOn: boolean; onClose: () => void }) {
  const { t } = useTranslation();
  const lotsOn = useWarehouseLots().data?.enabled === true;
  const toast = useToast();
  const save = useReceive();
  const [type, setType] = useState<'pl' | 'open'>('pl');
  const [docNo, setDocNo] = useState('');
  const [storeId, setStoreId] = useState('');
  const stores = useWhStores().data?.items ?? [];
  const [orderId, setOrderId] = useState('');
  const [lines, setLines] = useState<RLine[]>([{ ...NEW_LINE }]);
  const [err, setErr] = useState<string | null>(null);
  const orders = useWarehouseOrders(null, true);
  const orderLines = useOrderLines(orderId || null, !!orderId);
  // RULE-59: a line whose item is on the named order starts with the order's unit cost (editable).
  const patchLine = (i: number, p: Partial<RLine>) => setLines((ls) => ls.map((x, j) => {
    if (j !== i) return x;
    const n = { ...x, ...p };
    if (p.item_id && orderLines.data) {
      const ol = orderLines.data.find((o) => o.item_id === p.item_id);
      if (ol && ol.unit_cost != null && n.unit_cost === '') n.unit_cost = String(ol.unit_cost);
    }
    return n;
  }));
  // Lines arriving after the user picked the items still prefill an untouched cost (adjust during render, once per load).
  const [prefilled, setPrefilled] = useState<typeof orderLines.data>(undefined);
  if (orderLines.data && orderLines.data !== prefilled) {
    setPrefilled(orderLines.data);
    setLines((ls) => ls.map((l) => {
      if (l.unit_cost !== '') return l;
      const ol = orderLines.data.find((o) => o.item_id === l.item_id);
      return ol && ol.unit_cost != null ? { ...l, unit_cost: String(ol.unit_cost) } : l;
    }));
  }
  const ok = lines.every((l) => l.item_id && Number(l.qty) > 0 && (l.unit_cost === '' || Number(l.unit_cost) >= 0) && (!lotsOn || l.lot_expiry === '' || l.lot_no.trim() !== ''));
  const submit = () => save.mutate({
    record_type: type, ...(storeId ? { store_id: storeId } : {}), ...(docNo.trim() ? { doc_no: docNo.trim() } : {}), ...(orderId ? { procurement_order_id: orderId } : {}),
    lines: lines.map((l) => {
      const sers = l.serials.split('\n').map((x) => x.trim()).filter(Boolean);
      return { item_id: l.item_id, qty: Number(l.qty), ...(costOn && l.unit_cost !== '' ? { unit_cost: Number(l.unit_cost) } : {}), ...(sers.length ? { serials: sers } : {}), ...(lotsOn && l.lot_no.trim() ? { lots: [{ lot_no: l.lot_no.trim(), expiry_date: l.lot_expiry || null, qty: Number(l.qty) }] } : {}) };
    }),
  }, {
    onSuccess: (m) => { toast(t('wh.rc_done', { doc_no: m.doc_no ?? '' }), 'ok'); onClose(); },
/** One receipt line (3822): item, quantity and, while the lots option is on, the lots of the line (lot number, optional expiry date, quantity). The lots add up to at most the line quantity; the rest stays unlotted. */
type RLot = { lot_no: string; expiry_date: string; qty: string };
type RLine = { item_id: string; qty: string; lots: RLot[] };
const NEW_LINE: RLine = { item_id: '', qty: '', lots: [] };
/** Receive stock (3822): a packing list (PL) or opening balance (OPEN) through the existing POST /warehouse/movements; while the lots option is on, a line can name its lots with their expiry dates. */
function ReceiveDialog({ items, lotsOn, onClose }: { items: StockLevel[]; lotsOn: boolean; onClose: () => void }) {
  const setLine = (i: number, p: Partial<RLine>) => setLines((ls) => ls.map((x, j) => (j === i ? { ...x, ...p } : x)));
  const setLot = (i: number, k: number, p: Partial<RLot>) => setLine(i, { lots: lines[i]!.lots.map((y, j) => (j === k ? { ...y, ...p } : y)) });
  const ok = lines.every((l) => l.item_id && Number(l.qty) > 0 && l.lots.every((x) => x.lot_no.trim() !== '' && Number(x.qty) > 0) && l.lots.reduce((a2, x) => a2 + Number(x.qty || 0), 0) <= Number(l.qty));
    record_type: type, ...(docNo.trim() ? { doc_no: docNo.trim() } : {}),
    lines: lines.map((l) => ({ item_id: l.item_id, qty: Number(l.qty), ...(lotsOn && l.lots.length ? { lots: l.lots.map((x) => ({ lot_no: x.lot_no.trim(), ...(x.expiry_date ? { expiry_date: x.expiry_date } : {}), qty: Number(x.qty) })) } : {}) })),
    onSuccess: (mv) => { toast(t('wh.rc_done', { doc_no: mv.doc_no ?? '' }), 'ok'); onClose(); },
    onError: (e) => setErr(errText(e, t)),
  });
  return (
    <FormDialog open onClose={onClose} testid="wh-rc" wide withReason={false} busy={save.isPending} error={err} onSubmit={submit} title={t('wh.rc_title')} submitLabel={t('wh.rc_submit')} disabled={!ok}>
      <p className="text-sm text-mute">{t('wh.rc_note')}</p>
      <div className="grid grid-cols-2 gap-2">
        <label className="block text-sm font-semibold">{t('wh.type')}
          <select className="input mt-1 font-normal" data-testid="wh-rc-type" value={type} onChange={(e) => setType(e.target.value as 'pl' | 'open')}><option value="pl">PL</option><option value="open">OPEN</option></select></label>
        <label className="block text-sm font-semibold">{t('wh.doc_no')}
          <input className="input mt-1 font-normal" data-testid="wh-rc-docno" value={docNo} onChange={(e) => setDocNo(e.target.value)} /></label>
      </div>
      {stores.length > 0 && (
        <label className="block text-sm font-semibold" title={t('wh.rc_store_hint')}>{t('wh.rc_store')}
          <select className="input mt-1 font-normal" data-testid="wh-rc-store" value={storeId} onChange={(e) => setStoreId(e.target.value)}>
            <option value="">{t('wh.rc_store_none')}</option>
            {stores.map((x) => <option key={x.id} value={x.id}>{x.code} {x.name_en}</option>)}
          </select></label>
      )}
      <label className="block text-sm font-semibold">{t('wh.rc_order')}
        <select className="input mt-1 font-normal" data-testid="wh-rc-order" value={orderId} onChange={(e) => setOrderId(e.target.value)}>
          <option value="">{t('wh.rc_order_none')}</option>
          {(orders.data ?? []).map((o) => <option key={o.entity_id} value={o.entity_id}>{o.po_wo_no ?? o.pr_no ?? o.entity_id}{o.external_party ? ` — ${o.external_party.name}` : ''}</option>)}
        </select></label>
      {lines.map((l, i) => <ReceiptLineFields key={i} idx={i} line={l} items={items} costOn={costOn} lotsOn={lotsOn} onChange={(p) => patchLine(i, p)} />)}
      <button type="button" className="btn" data-testid="wh-rc-add" onClick={() => setLines([...lines, { ...NEW_LINE }])}><Plus size={14} />{t('wh.rc_add_line')}</button>
      {lines.map((l, i) => (
        <div key={i} className="space-y-2 rounded border border-line p-2" data-testid={`wh-rc-line-${i}`}>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <select className="input" aria-label={t('wh.code')} data-testid={`wh-rc-item-${i}`} value={l.item_id} onChange={(e) => setLine(i, { item_id: e.target.value })}>
              <option value="">{t('wh.rc_pick_item')}</option>
              {items.map((x) => <option key={x.item_id} value={x.item_id}>{x.item_code} {x.item_name}</option>)}
            </select>
            <input className="input" type="number" min="0" step="any" aria-label={t('wh.qty')} placeholder={t('wh.qty')} data-testid={`wh-rc-qty-${i}`} value={l.qty} onChange={(e) => setLine(i, { qty: e.target.value })} />
          </div>
          {lotsOn && (
            <div className="space-y-2">
              {l.lots.map((x, k) => (
                <div key={k} className="grid grid-cols-1 gap-2 sm:grid-cols-3" data-testid={`wh-rc-lot-${i}-${k}`}>
                  <input className="input" dir="ltr" aria-label={t('whlots.lot')} placeholder={t('whlots.lot')} data-testid={`wh-rc-lot-no-${i}-${k}`} value={x.lot_no} onChange={(e) => setLot(i, k, { lot_no: e.target.value })} />
                  <DateInput className="input" aria-label={t('whlots.expiry')} data-testid={`wh-rc-lot-expiry-${i}-${k}`} value={x.expiry_date} onChange={(e) => setLot(i, k, { expiry_date: e.target.value })} />
                  <input className="input" type="number" min="0" step="any" aria-label={t('wh.qty')} placeholder={t('wh.qty')} data-testid={`wh-rc-lot-qty-${i}-${k}`} value={x.qty} onChange={(e) => setLot(i, k, { qty: e.target.value })} />
                </div>
              ))}
              <button type="button" className="btn" data-testid={`wh-rc-lot-add-${i}`} onClick={() => setLine(i, { lots: [...l.lots, { lot_no: '', expiry_date: '', qty: '' }] })}><Plus size={14} />{t('wh.rc_add_lot')}</button>
            </div>
          )}
        </div>
      ))}
      <button type="button" className="btn" data-testid="wh-rc-add" onClick={() => setLines([...lines, { ...NEW_LINE, lots: [] }])}><Plus size={14} />{t('wh.rc_add_line')}</button>
    </FormDialog>
  );
}

function Stock() {
  const { t, i18n } = useTranslation();
  const me = useMe(true).data;
  const canExit = isAdmin(me) || hasGrant(me, 'create');
  const [q, setQ] = useState('');
  const [exit, setExit] = useState<StockLevel | null>(null);
  const [receiving, setReceiving] = useState(false);
  const lotsOn = !!useWarehouseLots().data?.enabled;
  const list = useStock(q);
  const val = useValuation().data;
  const on = !!val?.enabled;
  const items = list.data?.items ?? [];
  const money = (n: number | null | undefined) => (n === null || n === undefined ? '—' : n.toLocaleString(i18n.language, { maximumFractionDigits: 2 }));
  const cols = ['on_hand', 'reserved', 'pending_issue', 'pending_return', 'available', 'quarantine'] as const;
  const stdCols: StdCol<StockLevel>[] = [
    { id: 'code', label: t('wh.code'), w: 260, pinned: true, text: (s) => `${s.item_code} ${s.item_name}`, cell: (s) => <><b className="mono">{s.item_code}</b> {s.item_name}</> },
    { id: 'uom', label: t('wh.uom'), w: 90, text: (s) => s.uom ?? '', cell: (s) => s.uom },
    ...cols.map((c): StdCol<StockLevel> => ({ id: c, label: t(`wh.${c}`), w: 120, multi: c === 'quarantine', text: (s) => String(s[c] ?? 0),
      cell: (s) => <span data-testid={`wh-stock-${s.item_code}-${c}`} className={c === 'quarantine' && (s[c] ?? 0) > 0 ? 'text-lateInk' : ''} title={c === 'quarantine' ? t('wh.quarantine_hint') : undefined}>
        {(s[c] ?? 0).toLocaleString(i18n.language)}
        {c === 'quarantine' && (s.quarantine_pending ?? 0) > 0 && <span className="chip ms-2 bg-waitBg font-normal text-waitInk" data-testid={`wh-stock-${s.item_code}-qx-pending`}>{t('wh.qx_pending_n', { count: s.quarantine_pending })}</span>}
      </span> })),
    ...(on ? [
      { id: 'avg_unit_cost', label: t('wh.avg_unit_cost'), w: 130, text: (s: StockLevel) => String(s.avg_unit_cost ?? ''), cell: (s: StockLevel) => <span data-testid={`wh-stock-${s.item_code}-avg_unit_cost`} title={t('wh.avg_unit_cost_hint')}>{money(s.avg_unit_cost)}</span> },
      { id: 'stock_value', label: t('wh.stock_value'), w: 130, text: (s: StockLevel) => String(s.stock_value ?? ''), cell: (s: StockLevel) => <span data-testid={`wh-stock-${s.item_code}-stock_value`} title={t('wh.stock_value_hint')}>{money(s.stock_value)}</span> },
    ] satisfies StdCol<StockLevel>[] : []),
    { id: 'actions', label: '', w: 150, action: true, multi: true, text: () => '', cell: (s) => canExit && (s.quarantine ?? 0) - (s.quarantine_pending ?? 0) > 0 ? <button className="btn" data-testid={`wh-qx-open-${s.item_code}`} onClick={() => setExit(s)}>{t('wh.qx_action')}</button> : null },
  ];
  return (
    <div data-testid="wh-stock">
      <SerialPanel />
      <div className="mb-2 flex flex-wrap items-center gap-2">
        {on && <span className="chip border border-line" data-testid="wh-stock-total-value" title={t('wh.stock_value_hint')}>{t('wh.stock_value_total')} <b className="ms-1 tnum">{money(list.data?.valuation?.total_value)}</b></span>}
        {val?.can_edit && <ValuationSwitch enabled={on} version={val.version} />}
        {canExit && <button className="btn" data-testid="wh-rc-open" onClick={() => setReceiving(true)}><Plus size={14} />{t('wh.rc_open')}</button>}
      </div>
      {canExit && <div className="mb-2"><button className="btn" data-testid="wh-rc-open" onClick={() => setReceiving(true)}><Plus size={14} />{t('wh.rc_open')}</button></div>}
      <StandardTable<StockLevel> screen="warehouse-stock" testid="wh-stock-table" cols={stdCols} rows={items} rowId={(s) => s.item_id} rowTestId={(s) => `wh-stock-${s.item_code}`}
        loading={list.isLoading} error={list.isError} onRetry={() => void list.refetch()} empty={t('wh.empty')} exportName="warehouse-stock" noun="items"
        query={q} onQuery={setQ} searchTestId="wh-stock-search"
        views={<SavedViews<Record<string, unknown>> screen="warehouse-stock" value={{ q }} empty={{ q: '' }} onApply={(v) => setQ(String(v.q ?? ''))} />}
        extra={<ScanButton testId="wh-stock-scan" onScan={setQ} />} />
      <StockLots />
      {exit && <ExitDialog row={exit} onClose={() => setExit(null)} />}
      {receiving && <ReceiveDialog items={items} costOn={on} onClose={() => setReceiving(false)} />}
      {receiving && <ReceiveDialog items={items} lotsOn={lotsOn} onClose={() => setReceiving(false)} />}
    </div>
  );
}

/** 1510: the stock per lot, oldest expiry first. Shown only while the lots option is on and a lot exists; otherwise nothing about lots appears. */
function StockLots() {
/** 3822: the stock per lot, oldest expiry first. Shown only while the lots option is on and a lot exists; otherwise nothing about lots appears. */
  const [cutoffs] = useState(() => {
    const now = Date.now();
    return { today: new Date(now).toISOString().slice(0, 10), soon: new Date(now + 30 * 86400000).toISOString().slice(0, 10) };
  });
  const { t, i18n } = useTranslation();
  const q = useStockLots();
  const d = q.data;
  if (!d || !d.enabled || d.items.length === 0) return null;
  const soon = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10);
  const today = new Date().toISOString().slice(0, 10);
  const soon = cutoffs.soon;
  const today = cutoffs.today;
  return (
    <section className="card mt-3 p-3" data-testid="wh-lots">
      <h2 className="mb-1 font-semibold" title={t('whlots.stock_hint')}>{t('whlots.stock_title')}</h2>
      <p className="mb-2 text-xs text-mute">{t('whlots.stock_note')}</p>
      <div className="overflow-x-auto"><table className="w-full text-sm">
        <thead><tr className="text-start text-mute"><th className="text-start">{t('wh.code')}</th><th className="text-start">{t('whlots.lot')}</th><th className="text-start">{t('whlots.expiry')}</th><th className="text-end">{t('wh.on_hand')}</th><th className="text-end">{t('wh.reserved')}</th><th className="text-end">{t('wh.available')}</th></tr></thead>
        <tbody>{d.items.map((l) => (
          <tr key={`${l.item_id}|${l.lot_no}|${l.expiry_date ?? ''}`} data-testid={`wh-lot-${l.item_code}-${l.lot_no}`}>
            <td><b className="mono">{l.item_code}</b> {l.item_name}</td><td className="mono">{l.lot_no}</td>
            <td className="mono" data-testid={`wh-lot-${l.item_code}-${l.lot_no}-expiry`}>{l.expiry_date ?? t('whlots.no_expiry')}{l.expiry_date && l.expiry_date < today && <span className="chip ms-2 bg-lateBg text-lateInk">{t('whlots.expired')}</span>}{l.expiry_date && l.expiry_date >= today && l.expiry_date <= soon && <span className="chip ms-2 bg-waitBg text-waitInk">{t('whlots.soon')}</span>}</td>
            <td className="text-end">{l.on_hand.toLocaleString(i18n.language)}</td><td className="text-end">{l.reserved.toLocaleString(i18n.language)}</td><td className="text-end">{l.available.toLocaleString(i18n.language)}</td>
          </tr>))}</tbody>
      </table></div>
    </section>
  );
}

/** D6: per TE site, the Q65 date (latest approved TE DN) and Sham PMIS need status, side by side. */
/** D6: per TE site, the Q65 date (latest approved TE DN) and Sham PMIS need status, side by side. */
function Dispatch() {
  const { t } = useTranslation();
  const [status, setStatus] = useState('');
  const list = useDispatchList(status);
  const items = list.data?.items ?? [];
  const stdCols: StdCol<(typeof items)[number]>[] = [
    { id: 'site', label: t('wh.site'), w: 220, pinned: true, multi: true, text: (d) => d.site_code, cell: (d) => <span className="mono font-bold"><Link className="underline" to={`/sites/${d.site_id}?tab=warehouse`}>{d.site_code}</Link>{d.router_only && <span className="chip ms-2 bg-lockBg font-normal text-lockInk">{t('wh.router_only')}</span>}</span> },
    { id: 'dispatch_date', label: t('wh.dispatch_date'), w: 160, text: (d) => d.te_dispatch_complete_date ?? '', cell: (d) => <span className="mono" data-testid={`wh-dispatch-date-${d.site_code}`}>{d.te_dispatch_complete_date ?? '—'}</span> },
    { id: 'need_status', label: t('wh.need_status'), w: 180, multi: true, text: (d) => t(`wh.ns_${d.need_status}`), cell: (d) => <span className={`chip ${NEED_TONE[d.need_status]}`} data-testid={`wh-dispatch-status-${d.site_code}`}>{t(`wh.ns_${d.need_status}`)}</span> },
  ];
  return (
    <div data-testid="wh-dispatch">
      <StandardTable<(typeof items)[number]> screen="warehouse-dispatch" testid="wh-dispatch-table" cols={stdCols} rows={items} rowId={(d) => d.site_id} rowTestId={(d) => `wh-dispatch-${d.site_code}`}
        loading={list.isLoading} error={list.isError} onRetry={() => void list.refetch()} empty={t('wh.empty')} exportName="warehouse-dispatch" noun="items"
        views={<SavedViews<Record<string, unknown>> screen="warehouse-dispatch" value={{ status }} empty={{ status: '' }} onApply={(v) => setStatus(String(v.status ?? ''))} />}
        extra={<select className="input w-auto" aria-label={t('wh.need_status')} data-testid="wh-dispatch-filter" value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">{t('wh.all_statuses')}</option>{['complete', 'short', 'pending_configuration'].map((x) => <option key={x} value={x}>{t(`wh.ns_${x}`)}</option>)}
        </select>} />
    </div>
  );
}

function GapBox({ k, rows }: { k: string; rows: string[] }) {
  const { t } = useTranslation();
  return (
    <section className="card p-3" data-testid={`wh-gaps-${k}`}>
      <h2 className="mb-2 font-semibold">{t(`wh.gaps_${k}`)} <span className="text-mute">({rows.length})</span></h2>
      {rows.length ? <ul className="list-disc ps-5 text-sm">{rows.map((r) => <li key={r}>{r}</li>)}</ul> : <p className="text-sm text-mute">{t('wh.gaps_none')}</p>}
    </section>
  );
}

/** D58: the WL vendor of each region (Cambium or Intracom), set here by the System Admin or a delegate: the server decides who may (admin right on the item master), with a reason, version and audit. */
function RegionVendors({ rn }: { rn: (id: number) => string }) {
  const { t } = useTranslation();
  const q = useRegionVendors();
  const save = useSaveRegionVendor();
  // B1: the vendor options are the active values of the WLVendor list (Settings > Registers > Lists), not a fixed pair
  const vendors = (useListCatalogues(false).data ?? []).find((c) => c.code === 'WLVendor')?.values.filter((x) => x.is_active) ?? [];
  const [edit, setEdit] = useState<RegionVendor | null>(null);
  const [v, setV] = useState('');
  const rows = q.data?.items ?? [];
  const missing = rows.filter((r) => !r.wl_vendor).length;
  return (
    <section className="card p-3 md:col-span-2" data-testid="wh-gaps-vendor">
      <h2 className="mb-2 font-semibold">{t('wh.gaps_vendor')} <span className="text-mute">({missing})</span></h2>
      <table className="w-full text-sm"><tbody>
        {rows.map((r) => (
          <tr key={r.region_id} className="border-b border-line last:border-0" data-testid={`wh-vendor-row-${r.region_id}`}>
            <td className="px-2 py-1">{rn(r.region_id)}</td>
            <td className="px-2 py-1">{r.wl_vendor ?? <span className="text-mute">{t('wh.vendor_unset')}</span>}</td>
            <td className="px-2 py-1 text-end"><button className="btn" data-testid={`wh-vendor-edit-${r.region_id}`} onClick={() => { setEdit(r); setV(r.wl_vendor ?? ''); }}>{t('common.edit')}</button></td>
          </tr>
        ))}
      </tbody></table>
      {edit && (
        <div className="mt-3">
          <InlinePanel testid="wh-vendor-panel" title={t('wh.vendor_edit', { region: rn(edit.region_id) })} onClose={() => setEdit(null)} busy={save.isPending}
            error={save.isError ? registerErrorMessage(t, save.error) : null}
            onSubmit={(reason) => save.mutate({ region_id: edit.region_id, version: edit.version, wl_vendor: v === '' ? null : v, reason }, { onSuccess: () => setEdit(null) })}>
            <select className="input w-auto" aria-label={t('wh.vendor_pick')} data-testid="wh-vendor-select" value={v} onChange={(e) => setV(e.target.value)}>
              <option value="">{t('wh.vendor_unset')}</option>
              {edit.wl_vendor && !vendors.some((x) => x.code === edit.wl_vendor) && <option value={edit.wl_vendor}>{edit.wl_vendor}</option>}
              {vendors.map((x) => <option key={x.code} value={x.code}>{x.label_en}</option>)}
            </select>
          </InlinePanel>
        </div>
      )}
    </section>
  );
}

/** Q107: the owner data that is still missing (need quantities, manufacturer codes, region WL vendor, numbering of the other regions). */
function Gaps() {
  const { t, i18n } = useTranslation();
  const q = useConfigGaps();
  const regs = useRegions().data ?? [];
  const admin = isAdmin(useMe(true).data);
  if (q.isLoading) return <QueryFallback queries={[q]} />;
  if (q.isError || !q.data) return <p role="alert" className="text-lateInk">{t('errors.generic')}</p>;
  const g = q.data;
  const rn = (id: number) => { const r = regs.find((x) => x.id === id); return (i18n.language === 'ar' && r?.name_ar) || r?.name_en || String(id); };
  return (
    <div className="grid gap-3 md:grid-cols-2" data-testid="wh-gaps">
      <GapBox k="pending" rows={g.pending_need_rules.map((r) => `${r.item_code} · ${r.need_unit}`)} />
      <GapBox k="codes" rows={g.provisional_codes.map((r) => `${r.item_code} · ${r.item_name}`)} />
      {admin ? <RegionVendors rn={rn} /> : <GapBox k="vendor" rows={g.regions_without_wl_vendor.map(rn)} />}
      <GapBox k="sequence" rows={g.regions_without_sequence.map((r) => `${rn(r.region_id ?? 0)}: ${(r.record_types ?? []).map((x) => x.toUpperCase()).join(', ')}`)} />
    </div>
  );
}

/** N-101 (0.15.851): the material gate log: one row each time a posted delivery or return note passes the gate of its site. */
function GateLog() {
  const { t } = useTranslation();
  const list = useGateLog('');
  const posted = useMovements('posted');
  const add = useAddGateLog();
  const [open, setOpen] = useState(false);
  const [mv, setMv] = useState('');
  const [dir, setDir] = useState<'in' | 'out'>('in');
  const [vehicle, setVehicle] = useState('');
  const [driver, setDriver] = useState('');
  const siteDocs = (posted.data?.items ?? []).filter((m) => !!m.site_id);
  return (
    <div className="space-y-3" data-testid="wh-gate">
      <div className="flex items-center gap-2">
        <p className="text-sm text-mute">{t('wh.gate_note')}</p>
        <button type="button" className="btn btn-accent ms-auto" data-testid="wh-gate-add" onClick={() => setOpen(true)}><Plus size={14} />{t('wh.gate_add')}</button>
      </div>
      {list.isLoading ? <LoadingSkeleton rows={3} /> : list.isError ? <p role="alert" className="card p-4 text-lateInk">{errText(list.error, t)}</p> : (
        <table className="w-full text-sm" data-testid="wh-gate-table">
          <thead><tr className="border-b border-line text-start text-xs text-mute"><th className="py-1 text-start">{t('wh.gate_when')}</th><th className="text-start">{t('wh.doc_no')}</th><th className="text-start">{t('wh.site')}</th><th className="text-start">{t('wh.gate_direction')}</th><th className="text-start">{t('wh.gate_vehicle')}</th><th className="text-start">{t('wh.gate_driver')}</th></tr></thead>
          <tbody>
            {(list.data?.items ?? []).map((g) => (
              <tr key={g.id} className="border-b border-line" data-testid={`wh-gate-${g.id}`}>
                <td className="py-1">{new Date(g.passed_at).toLocaleString()}</td>
                <td className="mono">{g.doc_no ?? '—'}</td>
                <td>{g.site_code ?? '—'}</td>
                <td><span className={`chip ${g.direction === 'in' ? 'bg-doneBg text-doneInk' : 'bg-waitBg text-waitInk'}`}>{t(`wh.gate_${g.direction}`)}</span></td>
                <td>{g.vehicle ?? '—'}</td>
                <td>{g.driver ?? '—'}</td>
              </tr>
            ))}
            {(list.data?.items ?? []).length === 0 && <tr><td colSpan={6} className="py-3 text-center text-mute" data-testid="wh-gate-empty">{t('wh.gate_empty')}</td></tr>}
          </tbody>
        </table>
      )}
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="wh-gate-dialog" title={t('wh.gate_add')} busy={add.isPending} disabled={!mv} error={add.isError ? errText(add.error, t) : null}
          onSubmit={() => add.mutate({ movement_id: mv, direction: dir, ...(vehicle.trim() ? { vehicle: vehicle.trim() } : {}), ...(driver.trim() ? { driver: driver.trim() } : {}) }, { onSuccess: () => { setOpen(false); setMv(''); setVehicle(''); setDriver(''); } })}>
          <label className="block text-sm font-semibold">{t('wh.gate_movement')}
            <select className="input mt-1 w-full font-normal" data-testid="wh-gate-movement" value={mv} onChange={(e) => setMv(e.target.value)}>
              <option value="">{t('wh.gate_pick')}</option>
              {siteDocs.map((m) => <option key={m.id} value={m.id}>{m.doc_no ?? m.id.slice(0, 8)} · {m.site_code ?? ''} · {(m.record_type ?? m.kind).toUpperCase()}</option>)}
            </select>
          </label>
          <div className="flex gap-1" role="radiogroup" aria-label={t('wh.gate_direction')}>
            {(['in', 'out'] as const).map((x) => <button key={x} type="button" role="radio" aria-checked={dir === x} data-testid={`wh-gate-dir-${x}`} onClick={() => setDir(x)} className={`btn px-2 py-1 text-xs ${dir === x ? 'btn-accent' : ''}`}>{t(`wh.gate_${x}`)}</button>)}
          </div>
          <label className="block text-sm font-semibold">{t('wh.gate_vehicle')}<input className="input mt-1 w-full font-normal" data-testid="wh-gate-vehicle" value={vehicle} onChange={(e) => setVehicle(e.target.value)} /></label>
          <label className="block text-sm font-semibold">{t('wh.gate_driver')}<input className="input mt-1 w-full font-normal" data-testid="wh-gate-driver" value={driver} onChange={(e) => setDriver(e.target.value)} /></label>
        </FormDialog>
      )}
    </div>
  );
}

/** N-101 (0.15.851): the material demand of the plan: the confirmed need of the sites with open planned tasks in the window. */
function Demand() {
  const { t } = useTranslation();
  const [days, setDays] = useState(90);
  const q = useWhDemand(days);
  return (
    <div className="space-y-3" data-testid="wh-demand">
      <div className="flex flex-wrap items-center gap-2">
        <p className="text-sm text-mute">{t('wh.demand_note')}</p>
        <label className="ms-auto flex items-center gap-2 text-sm">{t('wh.demand_days')}
          <select className="input w-auto py-1" data-testid="wh-demand-days" value={days} onChange={(e) => setDays(Number(e.target.value))}>
            {[30, 60, 90, 180, 365].map((d) => <option key={d} value={d}>{d}</option>)}
          </select>
        </label>
      </div>
      {q.isLoading ? <LoadingSkeleton rows={3} /> : q.isError ? <p role="alert" className="card p-4 text-lateInk">{errText(q.error, t)}</p> : (
        <>
          <p className="text-sm" data-testid="wh-demand-sites">{t('wh.demand_sites', { count: q.data!.planned_sites })}</p>
          <table className="w-full text-sm" data-testid="wh-demand-table">
            <thead><tr className="border-b border-line text-xs text-mute"><th className="py-1 text-start">{t('wh.demand_unit')}</th><th className="text-start">{t('wh.demand_item')}</th><th className="text-end">{t('wh.demand_needed')}</th><th className="text-end">{t('wh.demand_short')}</th><th className="text-end">{t('wh.demand_sites_col')}</th></tr></thead>
            <tbody>
              {q.data!.items.map((g) => (
                <tr key={`${g.need_unit}|${g.need_group}`} className="border-b border-line" data-testid={`wh-demand-${g.need_group}`}>
                  <td className="py-1">{g.need_unit}{g.pending && <span className="chip ms-1 bg-waitBg text-waitInk" data-testid={`wh-demand-pending-${g.need_group}`}>{t('wh.demand_pending')}</span>}</td>
                  <td>{g.item ? `${g.item.item_code} - ${g.item.item_name}` : g.need_group}</td>
                  <td className="text-end font-semibold">{g.needed}</td>
                  <td className={`text-end ${g.short > 0 ? 'font-semibold text-lateInk' : ''}`}>{g.short}</td>
                  <td className="text-end">{g.sites}</td>
                </tr>
              ))}
              {q.data!.items.length === 0 && <tr><td colSpan={5} className="py-3 text-center text-mute" data-testid="wh-demand-empty">{t('wh.demand_empty')}</td></tr>}
            </tbody>
          </table>
        </>
      )}
    </div>
  );
}

export function Warehouse() {
  const { t } = useTranslation();
  const [sp] = useSearchParams();
  const wanted = sp.get('tab');
  // A-08: a related-records link may name one movement (?movement=) without a tab; open the movements tab.
  const movementId = sp.get('movement');
  const [tab, setTab] = useState<Tab>((['items', 'movements', 'stock', 'flow', 'reorder', 'rma', 'stores', 'dispatch', 'gate', 'demand', 'gaps'] as const).find((x) => x === wanted) ?? (movementId ? 'movements' : 'items'));
  return (
    <div data-testid="page-warehouse">
      <div className="mb-3 flex items-center gap-3">
        <h1 className="text-2xl font-bold">{t('wh.title')}</h1>
        <span className="ms-auto flex items-center gap-2"><ScreenSettingsLink screen="warehouse" /><Link className="btn" data-testid="wh-register-link" to="/registers/warehouse">{t('wh.open_register')}</Link></span>
      </div>
      <div role="tablist" className="mb-3 flex gap-1 border-b border-line overflow-x-auto [&>*]:shrink-0 [&>*]:whitespace-nowrap">
        {(['items', 'movements', 'stock', 'flow', 'reorder', 'rma', 'stores', 'dispatch', 'gate', 'demand', 'gaps'] as const).map((k) => (
          <button key={k} role="tab" aria-selected={tab === k} data-testid={`wh-tab-${k}`} onClick={() => setTab(k)}
            className={`px-3 py-2 text-sm ${tab === k ? 'border-b-2 border-accent font-semibold' : 'text-mute'}`}>{t(`wh.tab_${k}`)}</button>
        ))}
      </div>
      {tab === 'items' && <Items />}{tab === 'movements' && <Movements movementId={movementId} />}{tab === 'stock' && <Stock />}{tab === 'flow' && <MaterialsFlowTab />}{tab === 'reorder' && <ReorderLimits />}{tab === 'rma' && <SupplierReturns />}{tab === 'stores' && <WarehouseStores />}{tab === 'dispatch' && <Dispatch />}{tab === 'gate' && <GateLog />}{tab === 'demand' && <Demand />}{tab === 'gaps' && <Gaps />}
    </div>
  );
}
