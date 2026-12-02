import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSites } from '@/api/sites';
import {
  useCreateWarehouseLocation, useDeleteWarehouseLocation, useSaveWarehouseLocationsSetting, useUpdateWarehouseLocation, useWarehouseLocations, useWarehouseLocationsSetting,
  type WarehouseLocation,
} from '@/api/warehouseLocations';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';

const NO_FILTER = { q: '', region_id: '', scenario: '', overall_status: '', stage_code: '' };
const RANK = { aisle: 1, rack: 2, bin: 3 } as const;

/**
 * Settings > Registers > Warehouse locations (migration 3490, WH-LOC): the switch (off by default, System Admin) and, once on, the aisle, rack and bin list of a store.
 * Items are placed in a location from the Warehouse list (the Bins button). The rights are those of the Warehouse items admin; the database decides every write.
 */
export function WarehouseLocationsSettings() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useWarehouseLocationsSetting();
  const save = useSaveWarehouseLocationsSetting();
  const [open, setOpen] = useState(false);
  if (!q.data) return <QueryFallback queries={[q]} testid="wh-loc-settings-loading" />;
  const s = q.data;
  return (
    <div className="space-y-3">
      <section className="card max-w-xl space-y-2 p-4" data-testid="settings-wh-loc">
        <h2 className="font-bold">{t('wh.loc_title')}</h2>
        <p className="text-sm text-mute">{t('wh.loc_note')}</p>
        <p className="text-sm" data-testid="wh-loc-state">{s.enabled ? t('wh.loc_on') : t('wh.loc_off')}</p>
        <button className="btn" data-testid="wh-loc-change" onClick={() => setOpen(true)}>{s.enabled ? t('wh.bins_turn_off') : t('wh.bins_turn_on')}</button>
        {open && (
          <FormDialog open onClose={() => setOpen(false)} testid="wh-loc-dialog" title={t('wh.loc_title')} busy={save.isPending} error={save.isError ? errText(save.error, t) : null}
            onSubmit={(reason) => save.mutate({ version: s.version, body: { enabled: !s.enabled, reason } }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); } })} />
        )}
      </section>
      {s.enabled && <LocationList />}
    </div>
  );
}

type Edit = { mode: 'add'; parent: WarehouseLocation | null } | { mode: 'edit'; row: WarehouseLocation } | { mode: 'delete'; row: WarehouseLocation };

function LocationList() {
  const { t } = useTranslation();
  const toast = useToast();
  const [sq, setSq] = useState('');
  const [site, setSite] = useState('');
  const sites = useSites({ ...NO_FILTER, q: sq }, true);
  const list = useWarehouseLocations(site || undefined, !!site);
  const create = useCreateWarehouseLocation();
  const update = useUpdateWarehouseLocation();
  const del = useDeleteWarehouseLocation();
  const [edit, setEdit] = useState<Edit | null>(null);
  const [kind, setKind] = useState<WarehouseLocation['kind']>('aisle');
  const [code, setCode] = useState('');
  const [label, setLabel] = useState('');
  const [active, setActive] = useState(true);
  const options = (sites.data?.pages ?? []).flatMap((p) => p.items);
  const rows = list.data?.items ?? [];
  const done = () => { toast(t('settings.audited')); setEdit(null); };
  const begin = (e: Edit) => {
    setEdit(e);
    if (e.mode === 'add') { setKind(e.parent ? (e.parent.kind === 'aisle' ? 'rack' : 'bin') : 'aisle'); setCode(''); setLabel(''); setActive(true); }
    if (e.mode === 'edit') { setCode(e.row.code); setLabel(e.row.label ?? ''); setActive(e.row.active); }
  };
  const err = create.isError ? create.error : update.isError ? update.error : del.isError ? del.error : null;
  return (
    <section className="card space-y-2 p-4" data-testid="wh-loc-list">
      <h3 className="font-semibold">{t('wh.loc_list_title')}</h3>
      <div className="flex flex-wrap items-center gap-2">
        <input className="input" aria-label={t('wh.bins_find_site')} placeholder={t('wh.bins_find_site')} data-testid="wh-loc-site-q" value={sq} onChange={(e) => setSq(e.target.value)} />
        <select className="input" aria-label={t('wh.bins_store')} data-testid="wh-loc-site" value={site} onChange={(e) => setSite(e.target.value)}>
          <option value="">{t('wh.bins_store')}</option>
          {options.map((x) => <option key={x.id} value={x.id}>{x.site_code} {x.name}</option>)}
        </select>
        {site && <button className="btn" data-testid="wh-loc-add-root" onClick={() => begin({ mode: 'add', parent: null })}>{t('wh.loc_add')}</button>}
      </div>
      {site && rows.length === 0 && !list.isLoading && <p className="text-sm text-mute" data-testid="wh-loc-none">{t('wh.loc_none')}</p>}
      <ul className="space-y-1 text-sm">
        {rows.map((r) => (
          <li key={r.id} className="flex flex-wrap items-center gap-2 border-b border-line py-1" data-testid={`wh-loc-row-${r.path}`} style={{ paddingInlineStart: `${(r.path.split('/').length - 1) * 16}px` }}>
            <span className="mono" dir="ltr">{r.path}</span>
            <span className="text-mute">{t(`wh.loc_kind_${r.kind}`)}</span>
            {r.label && <span>{r.label}</span>}
            {!r.active && <span className="text-xs text-mute">{t('wh.loc_inactive')}</span>}
            <span className="text-xs text-mute">{t('wh.loc_placed', { n: r.items_placed ?? 0 })}</span>
            <span className="flex-1" />
            {r.kind !== 'bin' && r.active && <button className="btn px-2 py-0.5" data-testid={`wh-loc-add-${r.path}`} onClick={() => begin({ mode: 'add', parent: r })}>{t('wh.loc_add_inner')}</button>}
            <button className="btn px-2 py-0.5" data-testid={`wh-loc-edit-${r.path}`} onClick={() => begin({ mode: 'edit', row: r })}>{t('wh.edit')}</button>
            <button className="btn px-2 py-0.5" data-testid={`wh-loc-del-${r.path}`} onClick={() => begin({ mode: 'delete', row: r })}>{t('wh.loc_delete')}</button>
          </li>
        ))}
      </ul>
      {edit?.mode === 'add' && (
        <FormDialog open onClose={() => setEdit(null)} testid="wh-loc-add-dialog" title={t('wh.loc_add')} busy={create.isPending} disabled={code.trim() === '' || (!!edit.parent && RANK[edit.parent.kind] >= RANK[kind])} error={err ? errText(err, t) : null}
          onSubmit={(reason) => create.mutate({ site_id: site, parent_id: edit.parent?.id ?? null, kind, code: code.trim(), label: label.trim() || null, reason }, { onSuccess: done })}>
          <div className="space-y-2">
            {edit.parent && <p className="mono text-xs" dir="ltr">{edit.parent.path}</p>}
            <select className="input" aria-label={t('wh.loc_kind')} data-testid="wh-loc-kind" value={kind} onChange={(e) => setKind(e.target.value as WarehouseLocation['kind'])}>
              {(['aisle', 'rack', 'bin'] as const).filter((k) => !edit.parent || RANK[edit.parent.kind] < RANK[k]).map((k) => <option key={k} value={k}>{t(`wh.loc_kind_${k}`)}</option>)}
            </select>
            <input className="input" dir="ltr" maxLength={30} aria-label={t('wh.loc_code')} placeholder={t('wh.loc_code')} data-testid="wh-loc-code" value={code} onChange={(e) => setCode(e.target.value)} />
            <input className="input" maxLength={120} aria-label={t('wh.loc_label')} placeholder={t('wh.loc_label')} data-testid="wh-loc-label" value={label} onChange={(e) => setLabel(e.target.value)} />
          </div>
        </FormDialog>
      )}
      {edit?.mode === 'edit' && (
        <FormDialog open onClose={() => setEdit(null)} testid="wh-loc-edit-dialog" title={edit.row.path} busy={update.isPending} disabled={code.trim() === ''} error={err ? errText(err, t) : null}
          onSubmit={(reason) => update.mutate({ id: edit.row.id, version: edit.row.version, code: code.trim(), label: label.trim() || null, active, reason }, { onSuccess: done })}>
          <div className="space-y-2">
            <input className="input" dir="ltr" maxLength={30} aria-label={t('wh.loc_code')} data-testid="wh-loc-code" value={code} onChange={(e) => setCode(e.target.value)} />
            <input className="input" maxLength={120} aria-label={t('wh.loc_label')} placeholder={t('wh.loc_label')} data-testid="wh-loc-label" value={label} onChange={(e) => setLabel(e.target.value)} />
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" data-testid="wh-loc-active" checked={active} onChange={(e) => setActive(e.target.checked)} />{t('wh.loc_active')}</label>
          </div>
        </FormDialog>
      )}
      {edit?.mode === 'delete' && (
        <FormDialog open danger onClose={() => setEdit(null)} testid="wh-loc-delete-dialog" title={t('wh.loc_delete_title', { path: edit.row.path })} busy={del.isPending} error={err ? errText(err, t) : null}
          onSubmit={(reason) => del.mutate({ id: edit.row.id, reason }, { onSuccess: done })}>
          <p className="text-sm text-mute">{t('wh.loc_delete_note')}</p>
        </FormDialog>
      )}
    </section>
  );
}
