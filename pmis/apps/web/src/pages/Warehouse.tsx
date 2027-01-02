import { AskAboutRecordButton } from '@/components/AskAboutRecord';
import { Lock, Pencil, Plus } from 'lucide-react';
import { Lock, Navigation, Pencil, Plus, X } from 'lucide-react';
import { QueryFallback } from '@/components/States';
import { MoreRowsNote } from '@/components/MoreRowsNote';
import { LabelPicker } from '@/components/LabelPicker';
import { EntityRelatedButton } from '@/components/EntityRelated';
import { ScanButton } from '@/components/ScanButton';
import { ScreenSettingsLink } from '@/components/ScreenSettingsLink';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useSearchParams } from 'react-router-dom';
import { api, ApiError } from '@/api/client';
import { useWarehouseOrders } from '@/api/p4c';
import type { Snag } from '@/api/qc';
import { Tip } from '@/components/Tip';
import { nearestFirst, type LatLon } from '@/lib/geoDistance';
import { useQuery } from '@tanstack/react-query';
import { useMe } from '@/api/hooks';
import { useRegisterRecord, useUpdateRecord } from '@/api/registers';
import { useRegions, useSites, useSiteTasks, type SiteFilters } from '@/api/sites';
import type { StockLevel, StockMovement, WarehouseItem } from '@/api/types';
import { useItemColumns, type ItemColumn } from '@/api/warehouseColumns';
import { useListCatalogues } from '@/api/lists';
import { HistoryPanel } from '@/components/RecordTools';
import { useItemHistory } from '@/api/history';
import { useAddGateLog, useConfigGaps, useCreateMovement, fetchMovementLastLine, useGateLog, useRegionVendors, useSaveRegionVendor, type RegionVendor, type CreateMovementBody, useDeleteItem, useDispatchList, useMovements, useQuarantineExit, useReverseMovement, useSaveItem, useStock, useWhDemand, useWhItems, type QuarantineExitBody, useStockLots, useReceive } from '@/api/warehouse';
import { useWarehouseLots } from '@/api/settings';
import { LoadingSkeleton } from '@/components/States';
import { EntityColumnLocks, EntityLockButton } from '@/components/EntityLocks';
import { NEED_TONE } from '@/components/SiteDispatch';
import { errText, FormDialog } from '@/components/FormDialog';
import { RequiredMark } from '@/components/RequiredMark';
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
import { ItemSuppliersDialog } from './WarehouseItemSuppliers';
import { MaterialsFlowTab } from './WarehouseFlow';
import { Stocktake } from './WarehouseStocktake';
import { NewMovement } from './WarehouseNewMovement';
import { Select } from '@/components/ui/Select';

type Tab = 'items' | 'movements' | 'stock' | 'flow' | 'reorder' | 'rma' | 'dispatch' | 'gate' | 'demand' | 'stocktake' | 'gaps';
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
    <label className="block text-sm font-semibold">{label}{(k === 'code' || k === 'name_en' || k === 'uom') && <RequiredMark />}
      <input className="input mt-1 font-normal" dir={dir} data-testid={`wh-f-${k}`} disabled={disabled} value={f[k]} onChange={(e) => set(k)(e.target.value)} />
      {fe[k] && <span role="alert" data-testid={`wh-error-${k}`} className="mt-1 block font-normal text-lateInk">{fe[k]}</span>}
    </label>
  );

  const stdCols: StdCol<WarehouseItem>[] = [
    { id: 'code', label: t('wh.code'), w: 170, pinned: true, text: (x) => x.code,
      cell: (x) => <span className="mono font-bold">{x.code}{x.code_source === 'internal_provisional' && <span className="chip ms-2 bg-waitBg font-normal text-waitInk" data-testid={`wh-provisional-${x.code}`} title={t('wh.code_source')}>{t('wh.cs_internal_provisional')}</span>}</span> },
    { id: 'name', label: t('wh.name'), w: 260, multi: true, text: (x) => name(x),
      cell: (x) => <>{name(x)}{(() => { const pend = (x.need_rules ?? []).filter((r) => r.status !== 'confirmed').length; return pend > 0 ? <span className="chip ms-2 bg-waitBg text-waitInk" data-testid={`wh-need-pending-${x.code}`}>{t('wh.need_pending_n', { count: pend })}</span> : null; })()}</> },
    { id: 'labels', label: t('labels.button'), w: 200, text: () => '', cell: (x) => <LabelPicker kind="warehouse_item" refId={x.id} /> },
    { id: 'uom', label: t('wh.uom'), w: 90, text: (x) => x.uom ?? '', cell: (x) => x.uom },
    { id: 'category', label: t('wh.category'), w: 140, text: (x) => x.category ?? '', cell: (x) => x.category ?? '—' },
    { id: 'serial', label: t('wh.serial'), w: 90, text: (x) => (x.serial_tracked ? t('wh.yes') : t('wh.no')), cell: (x) => (x.serial_tracked ? t('wh.yes') : t('wh.no')) },
    { id: 'expiry_date', label: t('wh.expiry_date'), w: 120, text: (x) => x.expiry_date ?? '', cell: (x) => <span data-testid={`wh-expiry-${x.code}`}>{x.expiry_date ?? '—'}</span> },
    ...cols.map((c): StdCol<WarehouseItem> => ({ id: `cv_${c.code}`, label: colLabel(c), w: 140, text: (x) => showVal(c, (x.custom ?? {})[c.code]), cell: (x) => <span data-testid={`wh-cv-${x.code}-${c.code}`}>{showVal(c, (x.custom ?? {})[c.code])}</span> })),
    { id: 'status', label: t('wh.status'), w: 110, text: (x) => t(x.is_active ? 'wh.active' : 'wh.inactive'), cell: (x) => <span className={`chip ${x.is_active ? 'bg-doneBg text-doneInk' : 'bg-lockBg text-lockInk'}`}>{t(x.is_active ? 'wh.active' : 'wh.inactive')}</span> },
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
      <MoreRowsNote more={!!list.data?.page?.next_cursor} shown={list.data?.items.length ?? 0} testid="wh-items-more" />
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
            {dlg.mode === 'edit' && <AskAboutRecordButton kind="warehouse-item" id={dlg.item.id} />}
            {Fld({ k: 'code', label: t('wh.code'), disabled: dlg.mode === 'edit' })}
            {Fld({ k: 'name_en', label: t('wh.name_en') })}
            {Fld({ k: 'name_ar', label: t('wh.name_ar'), dir: 'rtl' })}
            {Fld({ k: 'uom', label: t('wh.uom') })}
            {Fld({ k: 'category', label: t('wh.category') })}
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" data-testid="wh-f-serial" checked={f.serial_tracked} onChange={(e) => set('serial_tracked')(e.target.checked)} />{t('wh.serial')}</label>
            {fe.serial_tracked && <p role="alert" data-testid="wh-error-serial_tracked" className="text-lateInk">{fe.serial_tracked}</p>}
            <label className="block text-sm font-semibold">{t('wh.code_source')}
              <Select className="input mt-1 font-normal" data-testid="wh-f-code_source" value={f.code_source} onChange={(e) => set('code_source')(e.target.value)}>
                {['master', 'internal_provisional'].map((c) => <option key={c} value={c}>{t(`wh.cs_${c}`)}</option>)}
              </Select>
            </label>
            <label className="block text-sm font-semibold">{t('wh.expiry_date')}
              <DateInput className="input mt-1 font-normal" data-testid="wh-f-expiry_date" value={f.expiry_date} onChange={(e) => set('expiry_date')(e.target.value)} />
              <span className="block text-mute font-normal" data-testid="wh-expiry-hint">{t('wh.expiry_hint')}</span>
            </label>
            {cols.map((c) => (
              <label key={c.code} className="block text-sm font-semibold">{colLabel(c)}
                {c.data_type === 'bool' ? (
                  <Select className="input mt-1 font-normal" data-testid={`wh-f-cv-${c.code}`} value={cv[c.code] ?? ''} onChange={(e) => setCv((x) => ({ ...x, [c.code]: e.target.value }))}>
                    <option value="" />{['true', 'false'].map((b) => <option key={b} value={b}>{t(b === 'true' ? 'wh.yes' : 'wh.no')}</option>)}
                  </Select>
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
                    <Select className="input w-auto" aria-label={t('wh.status')} data-testid={`wh-f-rule-status-${i}`} value={r.status ?? 'pending_configuration'}
                      onChange={(e) => setRule(i, { status: e.target.value as Rule['status'] })}>
                      {['confirmed', 'pending_configuration'].map((c) => <option key={c} value={c}>{t(`wh.rs_${c}`)}</option>)}
                    </Select>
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
  const me = useMe(true).data;
  const canDoc = isAdmin(me) || hasGrant(me, 'create');
  const [newDoc, setNewDoc] = useState(false);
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
        {m.status === 'posted' && m.site_id && COUNTERPART[m.record_type ?? ''] && <button className="btn" data-testid={`wh-mv-reverse-open-${m.doc_no ?? m.id}`} onClick={() => setReversing(m.id)}>{t('wh.mv_reverse')}</button>}</span> },
  ];
  return (
    <div data-testid="wh-movements">
      <MoreRowsNote more={!!list.data?.page?.next_cursor} shown={list.data?.items.length ?? 0} testid="wh-movements-more" />
      {newDoc && <NewSiteDocument onClose={() => setNewDoc(false)} />}
      {creating && <NewMovement onClose={() => setCreating(false)} />}
      <StandardTable<StockMovement> screen="warehouse-movements" testid="wh-movement-table" cols={stdCols} rows={items} rowId={(m) => m.id} rowTestId={(m) => `wh-mv-${m.doc_no ?? m.id}`} rowAttrs={(m) => ({ 'data-status': m.status })} activeId={movementId ?? null}
        primary={canDoc ? <button type="button" className="btn btn-primary" data-testid="wh-mv-new" onClick={() => setNewDoc(true)}><Plus size={16} aria-hidden />{t('wh.new_doc')}</button> : undefined}
        loading={list.isLoading} error={list.isError} onRetry={() => void list.refetch()} empty={t('wh.empty')} exportName="warehouse-movements" noun="documents"
        views={<SavedViews<Record<string, unknown>> screen="warehouse-movements" value={{ status, ...(decodeFilter(adv) ? { advanced: decodeFilter(adv) } : {}) }} empty={{ status: '' }}
          onApply={(v) => { setStatus(String(v.status ?? '')); setAdv(encodeFilter((v as { advanced?: FilterTree }).advanced)); }} />}
        filter={<UnifiedFilter screen="warehouse-movements" value={decodeFilter(adv)} onChange={(tree) => setAdv(encodeFilter(tree))} onClearAll={() => setAdv('')} />}
        extra={<><button type="button" className="btn" data-testid="wh-nm-open" onClick={() => setCreating(true)}><Plus size={14} />{t('wh.nm_open')}</button><Select className="input w-auto" aria-label={t('wh.status')} data-testid="wh-filter-status" value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">{t('wh.all_statuses')}</option>{['pending', 'posted', 'cancelled'].map((x) => <option key={x} value={x}>{t(`wh.st_${x}`)}</option>)}
        </Select></>}
        rowExpand={(m) => editing === m.id && m.register_record_id ? <div role="row" className="border-b border-line p-2"><MovementEdit recordId={m.register_record_id} doc={m.doc_no ?? ''} onClose={() => setEditing(null)} /></div>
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
      onSubmit={(reason) => rt && m.site_id && rev.mutate({ record_type: rt, site_id: m.site_id, reason, remark: t('wh.mv_reverse_remark', { doc: m.doc_no ?? '' }), lines: m.lines.map((l) => ({ item_id: l.item_id, qty: l.qty })) }, { onSuccess: (r) => { toast(t('wh.mv_reverse_done', { doc: r.doc_no ?? '' }), 'ok'); onClose(); } })}>
      <p className="text-sm text-mute">{t('wh.mv_reverse_note', { type: (rt ?? '').toUpperCase() })}</p>
      <ul className="list-disc ps-5 text-sm" data-testid="wh-mv-reverse-lines">{m.lines.map((l) => <li key={l.item_id}><b className="mono">{l.item_code}</b> {l.qty}</li>)}</ul>
    </InlinePanel>
  );
}

const geoPos = (): Promise<LatLon | null> => new Promise((res) => {
  if (typeof navigator === 'undefined' || !navigator.geolocation) return res(null);
  navigator.geolocation.getCurrentPosition((p) => res({ lat: p.coords.latitude, lon: p.coords.longitude }), () => res(null), { timeout: 5000, maximumAge: 60_000 });
});

/**
 * WH-10 (contract 0.15.1592, migration 1592): a new site document (a delivery or return note, the "field note" of the master list), drafted from the
 * Movements tab through the existing POST /warehouse/movements; it waits for the normal approval and L2 approves it in the register. The assists are
 * suggestions the person can change: the order picker of 0181/0320 (GET /registers/warehouse/order-options), an optional task or snag link (the data
 * fields of 1592, shown by entity-relations; not the workflow link of 0019), the unit and last quantity of a picked item (GET /warehouse/movements/last-line),
 * the document type suggested from the linked task (CW stream -> cw_*, a dismantle task -> return note, else delivery note) and the site from the
 * nearest-site helper. Nothing here is a permission: the server checks the warehouse entry right, the stock rules and every link.
 */
function NewSiteDocument({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const create = useCreateMovement();
  const [rt, setRt] = useState<CreateMovementBody['record_type']>('te_dn');
  const [rtTouched, setRtTouched] = useState(false);
  const [siteId, setSiteId] = useState('');
  const [order, setOrder] = useState('');
  const [taskId, setTaskId] = useState('');
  const [snagId, setSnagId] = useState('');
  const [reason, setReason] = useState('');
  const [docDate, setDocDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [remark, setRemark] = useState('');
  const [lines, setLines] = useState<{ item_id: string; qty: string }[]>([{ item_id: '', qty: '' }]);
  const [err, setErr] = useState<string | null>(null);
  const [locating, setLocating] = useState(false);
  const sitesQ = useSites({} as SiteFilters, true);
  const sites = useMemo(() => (sitesQ.data?.pages ?? []).flatMap((p) => p.items).map((s) => ({ id: s.id, code: s.site_code })).sort((a, b) => a.code.localeCompare(b.code)), [sitesQ.data]);
  const orders = useWarehouseOrders(siteId || undefined, !!siteId).data ?? [];
  const tasksQ = useSiteTasks(siteId, null, !!siteId);
  const tasks = useMemo(() => (tasksQ.data?.stages ?? []).flatMap((st) => st.tasks).filter((x) => !['approved', 'skipped', 'retired'].includes(x.state)), [tasksQ.data]);
  const snagsQ = useQuery({ queryKey: ['site-snags', siteId], enabled: !!siteId, queryFn: () => api.get<{ items: Snag[] }>(`/sites/${siteId}/snags`, { query: { limit: 200 } }) });
  const snags = snagsQ.data?.items ?? [];
  const items = useWhItems({ q: '', include_inactive: false }, true).data?.items ?? [];
  const isRn = rt === 'te_rn' || rt === 'cw_rn';

  const findNearest = async () => {
    if (!sites.length) return;
    setLocating(true);
    const p = await geoPos();
    if (!p) { setLocating(false); toast(t('wh.nd_nearest_denied'), 'err'); return; }
    const coords: Record<string, LatLon | null> = {};
    await Promise.all(sites.map(async (x) => {
      try { const d = await api.get<{ latitude?: number | null; longitude?: number | null }>(`/sites/${x.id}`); coords[x.id] = typeof d.latitude === 'number' && typeof d.longitude === 'number' ? { lat: d.latitude, lon: d.longitude } : null; } catch { coords[x.id] = null; }
    }));
    setLocating(false);
    const first = nearestFirst(sites, coords, p)[0];
    if (first && first.km !== null) setSiteId(first.id); else toast(t('wh.nd_nearest_none'), 'err');
  };

  // The task suggests the document type: a CW task takes the CW document, a dismantle task a return note, anything else a delivery note.
  const pickTask = (id: string) => {
    setTaskId(id);
    const task = tasks.find((x) => x.id === id);
    if (task && !rtTouched) setRt(`${(task.stream_code ?? '').toUpperCase() === 'CW' ? 'cw' : 'te'}_${/dismantl/i.test(`${task.task_code} ${task.name_en}`) ? 'rn' : 'dn'}` as CreateMovementBody['record_type']);
  };

  // The picked item fills the line's empty quantity with its last quantity on a document of this type and site (the unit is shown next to it).
  const pickItem = (i: number, item_id: string) => {
    setLines((ls) => ls.map((l, j) => (j === i ? { ...l, item_id } : l)));
    if (item_id) void fetchMovementLastLine({ item_id, record_type: rt, site_id: siteId || undefined }).then((d) => setLines((ls) => ls.map((l, j) => (j === i && l.item_id === item_id && l.qty === '' && d.qty !== null ? { ...l, qty: String(d.qty) } : l)))).catch((err) => { console.warn('Warehouse.tsx: operation failed, using fallback', err instanceof Error ? err.name : 'error'); return undefined; });
  };

  const ok = siteId !== '' && lines.every((l) => l.item_id !== '' && Number(l.qty) > 0) && (!isRn || reason !== '');
  return (
    <FormDialog open onClose={onClose} testid="wh-nd-dialog" title={t('wh.new_doc')} busy={create.isPending} error={err} disabled={!ok} withReason={false} wide
      onSubmit={() => create.mutate({ record_type: rt, site_id: siteId, doc_date: docDate || undefined, remark: remark.trim() || undefined, procurement_order_id: order || undefined, task_id: taskId || undefined, snag_id: snagId || undefined, ...(isRn ? { reason } : {}), lines: lines.map((l) => ({ item_id: l.item_id, qty: Number(l.qty) })) },
        { onSuccess: () => { toast(t('wh.nd_saved'), 'ok'); onClose(); }, onError: (e) => setErr(errText(e, t)) })}>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block text-sm font-semibold">{t('wh.doc_type')}
          <select className="input mt-1 font-normal" data-testid="wh-nd-type" value={rt} onChange={(e) => { setRtTouched(true); setRt(e.target.value as CreateMovementBody['record_type']); }}>
            {(['te_dn', 'cw_dn', 'te_rn', 'cw_rn'] as const).map((x) => <option key={x} value={x}>{t(`wh.rt_${x}`)}</option>)}
          </select></label>
        <label className="block text-sm font-semibold">{t('wh.site')}
          <span className="mt-1 flex items-center gap-1">
            <select className="input font-normal" data-testid="wh-nd-site" value={siteId} onChange={(e) => { setSiteId(e.target.value); setOrder(''); setTaskId(''); setSnagId(''); }}>
              <option value="" />{sites.map((s) => <option key={s.id} value={s.id}>{s.code}</option>)}
            </select>
            <Tip text={t('wh.nd_nearest_hint')}><button type="button" className="btn shrink-0 px-2" data-testid="wh-nd-nearest" aria-label={t('wh.nd_nearest')} disabled={locating || sites.length < 1} onClick={() => void findNearest()}><Navigation size={14} aria-hidden /></button></Tip>
          </span></label>
        <label className="block text-sm font-semibold">{t('wh.nd_order')}
          <select className="input mt-1 font-normal" data-testid="wh-nd-order" value={order} onChange={(e) => setOrder(e.target.value)} disabled={!siteId}>
            <option value="" />{orders.map((o) => <option key={o.entity_id} value={o.entity_id}>{[o.po_wo_no ?? o.pr_no, o.external_party?.name].filter(Boolean).join(' · ')}</option>)}
          </select></label>
        <label className="block text-sm font-semibold">{t('wh.nd_task')}
          <select className="input mt-1 font-normal" data-testid="wh-nd-task" value={taskId} onChange={(e) => pickTask(e.target.value)} disabled={!siteId}>
            <option value="" />{tasks.map((x) => <option key={x.id} value={x.id}>{x.task_code} {x.name_en}</option>)}
          </select></label>
        <label className="block text-sm font-semibold">{t('wh.nd_snag')}
          <select className="input mt-1 font-normal" data-testid="wh-nd-snag" value={snagId} onChange={(e) => setSnagId(e.target.value)} disabled={!siteId}>
            <option value="" />{snags.map((s) => <option key={s.id} value={s.id}>{s.title ?? s.id.slice(0, 8)}</option>)}
          </select></label>
        {isRn && (
          <label className="block text-sm font-semibold">{t('wh.nd_reason')}
            <select className="input mt-1 font-normal" data-testid="wh-nd-reason" value={reason} onChange={(e) => setReason(e.target.value)}>
              <option value="" />{['Faulty or Damaged', 'Relocation', 'Cancellation', 'Other', 'Dismantle'].map((x) => <option key={x} value={x}>{t(`wh.rn_reason_${x.replace(/ /g, '_')}`, { defaultValue: x })}</option>)}
            </select></label>
        )}
        <label className="block text-sm font-semibold">{t('wh.mv_doc_date')}
          <DateInput className="input mt-1 font-normal" data-testid="wh-nd-date" value={docDate} onChange={(e) => setDocDate(e.target.value)} /></label>
        <label className="block text-sm font-semibold sm:col-span-2">{t('wh.mv_remark')}
          <input className="input mt-1 font-normal" data-testid="wh-nd-remark" maxLength={2000} value={remark} onChange={(e) => setRemark(e.target.value)} /></label>
      </div>
      <div className="mt-3 space-y-2">
        <div className="flex items-center justify-between">
          <span className="text-sm font-semibold">{t('wh.nd_lines')}</span>
          <Tip text={t('wh.nd_add_hint')}><button type="button" className="btn px-2" data-testid="wh-nd-add" aria-label={t('wh.nd_add')} disabled={lines.length >= 500} onClick={() => setLines((ls) => [...ls, { item_id: '', qty: '' }])}><Plus size={14} aria-hidden /></button></Tip>
        </div>
        {lines.map((l, i) => (
          <div className="flex items-center gap-2" key={i} data-testid={`wh-nd-line-${i}`}>
            <select className="input font-normal" data-testid={`wh-nd-item-${i}`} value={l.item_id} onChange={(e) => pickItem(i, e.target.value)}>
              <option value="" />{items.map((x) => <option key={x.id} value={x.id}>{x.code} · {x.name_en}</option>)}
            </select>
            <input type="number" min={0} step="any" className="input w-28 font-normal" data-testid={`wh-nd-qty-${i}`} value={l.qty} onChange={(e) => setLines((ls) => ls.map((y, j) => (j === i ? { ...y, qty: e.target.value } : y)))} />
            <span className="w-12 text-sm text-mute" data-testid={`wh-nd-unit-${i}`}>{items.find((x) => x.id === l.item_id)?.uom ?? ''}</span>
            <Tip text={t('wh.nd_del_hint')}><button type="button" className="btn px-2" data-testid={`wh-nd-del-${i}`} aria-label={t('wh.nd_del')} disabled={lines.length <= 1} onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))}><X size={14} aria-hidden /></button></Tip>
          </div>
        ))}
      </div>
    </FormDialog>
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
        <Select className="input mt-1 font-normal" data-testid="wh-qx-kind" value={kind} onChange={(e) => setKind(e.target.value as ExitKind)}>
          {EXIT_KINDS.map((k) => <option key={k} value={k}>{t(`wh.qx_${k}`)}</option>)}
        </Select>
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

/** One receipt line (3822): item, quantity and, while the lots option is on, the lots of the line (lot number, optional expiry date, quantity). The lots add up to at most the line quantity; the rest stays unlotted. */
type RLot = { lot_no: string; expiry_date: string; qty: string };
type RLine = { item_id: string; qty: string; lots: RLot[] };
const NEW_LINE: RLine = { item_id: '', qty: '', lots: [] };

/** Receive stock (3822): a packing list (PL) or opening balance (OPEN) through the existing POST /warehouse/movements; while the lots option is on, a line can name its lots with their expiry dates. */
function ReceiveDialog({ items, lotsOn, onClose }: { items: StockLevel[]; lotsOn: boolean; onClose: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const save = useReceive();
  const [type, setType] = useState<'pl' | 'open'>('pl');
  const [docNo, setDocNo] = useState('');
  const [lines, setLines] = useState<RLine[]>([{ ...NEW_LINE }]);
  const [err, setErr] = useState<string | null>(null);
  const setLine = (i: number, p: Partial<RLine>) => setLines((ls) => ls.map((x, j) => (j === i ? { ...x, ...p } : x)));
  const setLot = (i: number, k: number, p: Partial<RLot>) => setLine(i, { lots: lines[i]!.lots.map((y, j) => (j === k ? { ...y, ...p } : y)) });
  const ok = lines.every((l) => l.item_id && Number(l.qty) > 0 && l.lots.every((x) => x.lot_no.trim() !== '' && Number(x.qty) > 0) && l.lots.reduce((a2, x) => a2 + Number(x.qty || 0), 0) <= Number(l.qty));
  const submit = () => save.mutate({
    record_type: type, ...(docNo.trim() ? { doc_no: docNo.trim() } : {}),
    lines: lines.map((l) => ({ item_id: l.item_id, qty: Number(l.qty), ...(lotsOn && l.lots.length ? { lots: l.lots.map((x) => ({ lot_no: x.lot_no.trim(), ...(x.expiry_date ? { expiry_date: x.expiry_date } : {}), qty: Number(x.qty) })) } : {}) })),
  }, {
    onSuccess: (mv) => { toast(t('wh.rc_done', { doc_no: mv.doc_no ?? '' }), 'ok'); onClose(); },
    onError: (e) => setErr(errText(e, t)),
  });
  return (
    <FormDialog open onClose={onClose} testid="wh-rc" wide withReason={false} busy={save.isPending} error={err} onSubmit={submit} title={t('wh.rc_title')} submitLabel={t('wh.rc_submit')} disabled={!ok}>
      <p className="text-sm text-mute">{t('wh.rc_note')}</p>
      <div className="grid grid-cols-2 gap-2">
        <label className="block text-sm font-semibold">{t('wh.type')}
          <Select className="input mt-1 font-normal" data-testid="wh-rc-type" value={type} onChange={(e) => setType(e.target.value as 'pl' | 'open')}><option value="pl">PL</option><option value="open">OPEN</option></Select></label>
        <label className="block text-sm font-semibold">{t('wh.doc_no')}
          <input className="input mt-1 font-normal" data-testid="wh-rc-docno" value={docNo} onChange={(e) => setDocNo(e.target.value)} /></label>
      </div>
      {lines.map((l, i) => (
        <div key={i} className="space-y-2 rounded border border-line p-2" data-testid={`wh-rc-line-${i}`}>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <Select className="input" aria-label={t('wh.code')} data-testid={`wh-rc-item-${i}`} value={l.item_id} onChange={(e) => setLine(i, { item_id: e.target.value })}>
              <option value="">{t('wh.rc_pick_item')}</option>
              {items.map((x) => <option key={x.item_id} value={x.item_id}>{x.item_code} {x.item_name}</option>)}
            </Select>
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
  const items = list.data?.items ?? [];
  const cols = ['on_hand', 'reserved', 'pending_issue', 'pending_return', 'available', 'quarantine'] as const;
  const stdCols: StdCol<StockLevel>[] = [
    { id: 'code', label: t('wh.code'), w: 260, pinned: true, text: (s) => `${s.item_code} ${s.item_name}`, cell: (s) => <><b className="mono">{s.item_code}</b> {s.item_name}</> },
    { id: 'uom', label: t('wh.uom'), w: 90, text: (s) => s.uom ?? '', cell: (s) => s.uom },
    ...cols.map((c): StdCol<StockLevel> => ({ id: c, label: t(`wh.${c}`), w: 120, multi: c === 'quarantine', text: (s) => String(s[c] ?? 0),
      cell: (s) => <span data-testid={`wh-stock-${s.item_code}-${c}`} className={c === 'quarantine' && (s[c] ?? 0) > 0 ? 'text-lateInk' : ''} title={c === 'quarantine' ? t('wh.quarantine_hint') : undefined}>
        {(s[c] ?? 0).toLocaleString(i18n.language)}
        {c === 'quarantine' && (s.quarantine_pending ?? 0) > 0 && <span className="chip ms-2 bg-waitBg font-normal text-waitInk" data-testid={`wh-stock-${s.item_code}-qx-pending`}>{t('wh.qx_pending_n', { count: s.quarantine_pending })}</span>}
      </span> })),
    { id: 'actions', label: '', w: 150, action: true, multi: true, text: () => '', cell: (s) => canExit && (s.quarantine ?? 0) - (s.quarantine_pending ?? 0) > 0 ? <button className="btn" data-testid={`wh-qx-open-${s.item_code}`} onClick={() => setExit(s)}>{t('wh.qx_action')}</button> : null },
  ];
  return (
    <div data-testid="wh-stock">
      <MoreRowsNote more={!!list.data?.page?.next_cursor} shown={list.data?.items.length ?? 0} testid="wh-stock-more" />
      {canExit && <div className="mb-2"><button className="btn" data-testid="wh-rc-open" onClick={() => setReceiving(true)}><Plus size={14} />{t('wh.rc_open')}</button></div>}
      <StandardTable<StockLevel> screen="warehouse-stock" testid="wh-stock-table" cols={stdCols} rows={items} rowId={(s) => s.item_id} rowTestId={(s) => `wh-stock-${s.item_code}`}
        loading={list.isLoading} error={list.isError} onRetry={() => void list.refetch()} empty={t('wh.empty')} exportName="warehouse-stock" noun="items"
        query={q} onQuery={setQ} searchTestId="wh-stock-search"
        views={<SavedViews<Record<string, unknown>> screen="warehouse-stock" value={{ q }} empty={{ q: '' }} onApply={(v) => setQ(String(v.q ?? ''))} />}
        extra={<ScanButton testId="wh-stock-scan" onScan={setQ} />} />
      <StockLots />
      {exit && <ExitDialog row={exit} onClose={() => setExit(null)} />}
      {receiving && <ReceiveDialog items={items} lotsOn={lotsOn} onClose={() => setReceiving(false)} />}
    </div>
  );
}

/** 3822: the stock per lot, oldest expiry first. Shown only while the lots option is on and a lot exists; otherwise nothing about lots appears. */
function StockLots() {
  const [cutoffs] = useState(() => {
    const now = Date.now();
    return { today: new Date(now).toISOString().slice(0, 10), soon: new Date(now + 30 * 86400000).toISOString().slice(0, 10) };
  });
  const { t, i18n } = useTranslation();
  const q = useStockLots();
  const d = q.data;
  if (!d || !d.enabled || d.items.length === 0) return null;
  const soon = cutoffs.soon;
  const today = cutoffs.today;
  return (
    <section className="card mt-3 p-3" data-testid="wh-lots">
      <h2 className="mb-1 font-semibold" title={t('whlots.stock_hint')}>{t('whlots.stock_title')}</h2>
      <p className="mb-2 text-xs text-mute">{t('whlots.stock_note')}</p>
      <div className="overflow-x-auto"><table className="w-full text-sm">
  <caption className="sr-only">{t('whlots.stock_title')}</caption>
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

/** D6: per TE site, the Q65 date (latest approved TE DN) and Workspace need status, side by side. */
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
      <MoreRowsNote more={!!list.data?.page?.next_cursor} shown={list.data?.items.length ?? 0} testid="wh-dispatch-more" />
      <StandardTable<(typeof items)[number]> screen="warehouse-dispatch" testid="wh-dispatch-table" cols={stdCols} rows={items} rowId={(d) => d.site_id} rowTestId={(d) => `wh-dispatch-${d.site_code}`}
        loading={list.isLoading} error={list.isError} onRetry={() => void list.refetch()} empty={t('wh.empty')} exportName="warehouse-dispatch" noun="items"
        views={<SavedViews<Record<string, unknown>> screen="warehouse-dispatch" value={{ status }} empty={{ status: '' }} onApply={(v) => setStatus(String(v.status ?? ''))} />}
        extra={<Select className="input w-auto" aria-label={t('wh.need_status')} data-testid="wh-dispatch-filter" value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">{t('wh.all_statuses')}</option>{['complete', 'short', 'pending_configuration'].map((x) => <option key={x} value={x}>{t(`wh.ns_${x}`)}</option>)}
        </Select>} />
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
      <table className="w-full text-sm">
        <caption className="sr-only">{t('wh.gaps_vendor')}</caption><tbody>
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
            <Select className="input w-auto" aria-label={t('wh.vendor_pick')} data-testid="wh-vendor-select" value={v} onChange={(e) => setV(e.target.value)}>
              <option value="">{t('wh.vendor_unset')}</option>
              {edit.wl_vendor && !vendors.some((x) => x.code === edit.wl_vendor) && <option value={edit.wl_vendor}>{edit.wl_vendor}</option>}
              {vendors.map((x) => <option key={x.code} value={x.code}>{x.label_en}</option>)}
            </Select>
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
      <MoreRowsNote more={!!list.data?.page?.next_cursor} shown={list.data?.items.length ?? 0} testid="wh-gate-more" />
      {list.isLoading ? <LoadingSkeleton rows={3} /> : list.isError ? <p role="alert" className="card p-4 text-lateInk">{errText(list.error, t)}</p> : (
        <table className="w-full text-sm" data-testid="wh-gate-table">
        <caption className="sr-only">{t('wh.title')}</caption>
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
            <Select className="input mt-1 w-full font-normal" data-testid="wh-gate-movement" value={mv} onChange={(e) => setMv(e.target.value)}>
              <option value="">{t('wh.gate_pick')}</option>
              {siteDocs.map((m) => <option key={m.id} value={m.id}>{m.doc_no ?? m.id.slice(0, 8)} · {m.site_code ?? ''} · {(m.record_type ?? m.kind).toUpperCase()}</option>)}
            </Select>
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
          <Select className="input w-auto py-1" data-testid="wh-demand-days" value={days} onChange={(e) => setDays(Number(e.target.value))}>
            {[30, 60, 90, 180, 365].map((d) => <option key={d} value={d}>{d}</option>)}
          </Select>
        </label>
      </div>
      {q.isLoading ? <LoadingSkeleton rows={3} /> : q.isError ? <p role="alert" className="card p-4 text-lateInk">{errText(q.error, t)}</p> : (
        <>
          <p className="text-sm" data-testid="wh-demand-sites">{t('wh.demand_sites', { count: q.data!.planned_sites })}</p>
          <table className="w-full text-sm" data-testid="wh-demand-table">
        <caption className="sr-only">{t('wh.title')}</caption>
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
  const [tab, setTab] = useState<Tab>((['items', 'movements', 'stock', 'flow', 'reorder', 'rma', 'dispatch', 'gate', 'demand', 'stocktake', 'gaps'] as const).find((x) => x === wanted) ?? (movementId ? 'movements' : 'items'));
  return (
    <div data-testid="page-warehouse">
      <div className="mb-3 flex items-center gap-3">
        <h1 className="text-2xl font-bold">{t('wh.title')}</h1>
        <span className="ms-auto flex items-center gap-2"><ScreenSettingsLink screen="warehouse" /><Link className="btn" data-testid="wh-register-link" to="/registers/warehouse">{t('wh.open_register')}</Link></span>
      </div>
      <div role="tablist" className="mb-3 flex gap-1 border-b border-line overflow-x-auto [&>*]:shrink-0 [&>*]:whitespace-nowrap">
        {(['items', 'movements', 'stock', 'flow', 'reorder', 'rma', 'dispatch', 'gate', 'demand', 'stocktake', 'gaps'] as const).map((k) => (
          <button key={k} role="tab" aria-selected={tab === k} data-testid={`wh-tab-${k}`} onClick={() => setTab(k)}
            className={`px-3 py-2 text-sm ${tab === k ? 'border-b-2 border-accent font-semibold' : 'text-mute'}`}>{t(`wh.tab_${k}`)}</button>
        ))}
      </div>
      {tab === 'items' && <Items />}{tab === 'movements' && <Movements movementId={movementId} />}{tab === 'stock' && <Stock />}{tab === 'flow' && <MaterialsFlowTab />}{tab === 'reorder' && <ReorderLimits />}{tab === 'rma' && <SupplierReturns />}{tab === 'dispatch' && <Dispatch />}{tab === 'gate' && <GateLog />}{tab === 'demand' && <Demand />}{tab === 'stocktake' && <Stocktake />}{tab === 'gaps' && <Gaps />}
    </div>
  );
}
