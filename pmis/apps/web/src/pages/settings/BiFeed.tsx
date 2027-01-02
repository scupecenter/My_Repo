import { Database } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { API_BASE } from '@/api/client';
import { useBiDatasets, useBiFeedSetting, useBiOdataSetting, useBiTombstonesList, useBiTombstonesSetting, useSetBiFeedSetting, useSetBiOdataSetting, useSetBiTombstonesSetting } from '@/api/settings';
import type { UserPickerItem } from '@/api/types';
import { errText, FormDialog } from '@/components/FormDialog';
import { PeoplePicker } from '@/components/PeoplePicker';
import { QueryFallback } from '@/components/States';
import { Table } from '@/components/Table';
import { useToast } from '@/components/Toast';
import { UnsavedGuard } from '@/lib/unsavedGuard';

const TOOLS = ['powerbi', 'excel', 'tableau', 'metabase', 'superset', 'grafana', 'looker'] as const;

/**
 * Settings > Data > BI feed (migration 1701, spec docs/spec/bi-feed.md): the switch, the owner accounts and the row cap of the BI feed, the datasets it
 * exposes and a short connect guide per BI tool. Off by default; only a named owner reads it, through a personal API token that carries only the scope
 * reports:bi_read, and every read is audited. The Report Center source and the OData endpoint are separate changes of the same stack.
 */
export function BiFeed() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const ar = i18n.language === 'ar';
  const setting = useBiFeedSetting();
  const set = useSetBiFeedSetting();
  const ds = useBiDatasets(setting.data?.enabled ?? false);
  const odata = useBiOdataSetting();
  const setOdata = useSetBiOdataSetting();
  const tomb = useBiTombstonesSetting();
  const setTomb = useSetBiTombstonesSetting();
  const tombList = useBiTombstonesList();
  const [draft, setDraft] = useState<{ enabled: boolean; row_cap: number; daily_calls: number; owners: UserPickerItem[] } | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [odataDraft, setOdataDraft] = useState<string | null>(null);
  const [odataConfirm, setOdataConfirm] = useState(false);
  const [tombDraft, setTombDraft] = useState<{ enabled: boolean; retention_days: number } | null>(null);
  const [tombConfirm, setTombConfirm] = useState(false);
  if (!setting.data || !odata.data || !tomb.data || (!tombList.data && !tombList.isError)) return <QueryFallback queries={[setting, odata, tomb, tombList]} testid="bi-loading" />;
  const cur = setting.data;
  const v = draft ?? { enabled: cur.enabled, row_cap: cur.row_cap, daily_calls: cur.daily_calls, owners: cur.owners.map((o) => ({ id: o.id, display_name: o.display_name, employee_id: o.employee_id })) };
  const sameOwners = (a: string[], b: string[]) => [...a].sort((a, b) => (String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0)).join(',') === [...b].sort((a, b) => (String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0)).join(',');
  const dirty = v.enabled !== cur.enabled || v.row_cap !== cur.row_cap || v.daily_calls !== cur.daily_calls || !sameOwners(v.owners.map((o) => o.id), cur.owner_ids);
  const valid = Number.isInteger(v.row_cap) && v.row_cap >= 100 && v.row_cap <= 5000 && Number.isInteger(v.daily_calls) && v.daily_calls >= 0 && v.daily_calls <= 100000 && v.owners.length <= 20;
  const body = (reason: string) => ({ version: cur.version, enabled: v.enabled, row_cap: v.row_cap, daily_calls: v.daily_calls, owner_ids: v.owners.map((o) => o.id), reason });
  const oItems = (odataDraft ?? odata.data.datasets.join('\n')).split('\n').map((x) => x.trim()).filter((x) => x.length > 0);
  const oDirty = !sameOwners(oItems, odata.data.datasets);
  const oValid = oItems.length <= 200 && new Set(oItems).size === oItems.length && oItems.every((x) => x.length <= 100);
  const oBody = (reason: string) => ({ version: odata.data.version, datasets: oItems, reason });
  const tv = tombDraft ?? { enabled: tomb.data.enabled, retention_days: tomb.data.retention_days };
  const tDirty = tv.enabled !== tomb.data.enabled || tv.retention_days !== tomb.data.retention_days;
  const tValid = Number.isInteger(tv.retention_days) && tv.retention_days >= 0;
  const tBody = (reason: string) => ({ version: tomb.data.version, enabled: tv.enabled, retention_days: tv.retention_days, reason });

  return (
    <section className="card space-y-5 p-4" data-testid="page-bi-feed">
      <div>
        <h2 className="flex items-center gap-2 font-bold"><Database size={16} aria-hidden />{t('bifeed.title')}</h2>
        <p className="text-sm text-mute">{t('bifeed.note')}</p>
      </div>

      <div className="space-y-3" data-testid="bi-setting">
        <label aria-label={t('bifeed.enable')} className="flex items-start gap-2 text-sm">
          <input type="checkbox" className="mt-1" data-testid="bi-enabled" checked={v.enabled} onChange={(e) => setDraft({ ...v, enabled: e.target.checked })} />
          <span><span className="font-semibold">{t('bifeed.enable')}</span><span className="block text-xs text-mute">{t('bifeed.enable_note')}</span></span>
        </label>
        <label className="text-sm">{t('bifeed.row_cap')}<input type="number" min={100} max={5000} step={100} className="input ms-2 w-28" data-testid="bi-row-cap" value={v.row_cap} onChange={(e) => setDraft({ ...v, row_cap: Number(e.target.value) })} /></label>
        <label className="block text-sm">{t('bifeed.daily_calls')}<input type="number" min={0} max={100000} step={50} className="input ms-2 w-28" data-testid="bi-daily-calls" value={v.daily_calls} onChange={(e) => setDraft({ ...v, daily_calls: Number(e.target.value) })} /><span className="ms-2 text-xs text-mute">{t('bifeed.daily_calls_note')}</span></label>
        <div className="space-y-1 text-sm">
          <p className="font-semibold">{t('bifeed.owners')}</p>
          <p className="text-xs text-mute">{t('bifeed.owners_note')}</p>
          <PeoplePicker id="bi-owners" value={v.owners} onChange={(owners) => setDraft({ ...v, owners })} />
        </div>
        <button className="btn btn-accent" data-testid="bi-save" disabled={!dirty || !valid} onClick={() => setConfirm(true)}>{t('bifeed.save')}</button>
      </div>

      <div className="space-y-2 border-t border-line pt-4">
        <h3 className="font-semibold">{t('bifeed.datasets')}</h3>
        {!cur.enabled && <p className="text-sm text-mute" data-testid="bi-datasets-off">{t('bifeed.datasets_off')}</p>}
        {cur.enabled && ds.isError && <p className="text-sm text-mute" data-testid="bi-datasets-error">{t('bifeed.datasets_error')}</p>}
        {cur.enabled && ds.data && ds.data.datasets.length === 0 && <p className="text-sm text-mute" data-testid="bi-datasets-none">{t('bifeed.datasets_none')}</p>}
        {cur.enabled && ds.data && ds.data.datasets.length > 0 && (
          <table className="w-full text-sm" data-testid="bi-datasets-table">
            <caption className="sr-only">{t('bifeed.datasets')}</caption>
            <thead><tr className="text-start text-xs text-mute"><th className="text-start">{t('bifeed.col_key')}</th><th className="text-start">{t('bifeed.col_title')}</th><th className="text-start">{t('bifeed.col_group')}</th><th className="text-start">{t('bifeed.col_endpoint')}</th></tr></thead>
            <tbody>
              {ds.data.datasets.map((d) => (
                <tr key={d.key} data-testid={`bi-dataset-row-${d.key}`}>
                  <td className="mono" dir="ltr">{d.key}</td>
                  <td>{ar ? d.title_ar : d.title_en}</td>
                  <td>{d.group}</td>
                  <td className="mono text-xs" dir="ltr">{`${API_BASE}/bi/datasets/${d.key}`}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <div className="space-y-2 border-t border-line pt-4" data-testid="bi-odata">
        <h3 className="font-semibold">{t('bifeed.odata')}</h3>
        <p className="text-sm text-mute">{t('bifeed.odata_note')}</p>
        <textarea className="input mono min-h-28 w-full" dir="ltr" data-testid="bi-odata-items" value={odataDraft ?? odata.data.datasets.join('\n')}
          placeholder={t('bifeed.odata_placeholder')} onChange={(e) => setOdataDraft(e.target.value)} />
        <p className="text-xs text-mute">{t('bifeed.odata_items')}</p>
        <button className="btn btn-accent" data-testid="bi-odata-save" disabled={!oDirty || !oValid || !odata.data.can_edit} onClick={() => setOdataConfirm(true)}>{t('bifeed.odata_save')}</button>
      </div>

      <div className="space-y-3 border-t border-line pt-4" data-testid="bi-tombstones">
        <h3 className="font-semibold">{t('bifeed.tombstones')}</h3>
        <p className="text-sm text-mute">{t('bifeed.tombstones_note')}</p>
        <label aria-label={t('bifeed.tombstones_enable')} className="flex items-start gap-2 text-sm">
          <input type="checkbox" className="mt-1" data-testid="bi-tombstones-enabled" checked={tv.enabled} onChange={(e) => setTombDraft({ ...tv, enabled: e.target.checked })} />
          <span><span className="font-semibold">{t('bifeed.tombstones_enable')}</span><span className="block text-xs text-mute">{t('bifeed.tombstones_enable_note')}</span></span>
        </label>
        <label className="block text-sm">{t('bifeed.tombstones_retention')}<input type="number" min={0} step={1} className="input ms-2 w-28" data-testid="bi-tombstones-retention" value={tv.retention_days} onChange={(e) => setTombDraft({ ...tv, retention_days: Number(e.target.value) })} /><span className="ms-2 text-xs text-mute">{t('bifeed.tombstones_retention_note')}</span></label>
        <button className="btn btn-accent" data-testid="bi-tombstones-save" disabled={!tDirty || !tValid || !tomb.data.can_edit} onClick={() => setTombConfirm(true)}>{t('bifeed.tombstones_save')}</button>
        <h4 className="font-semibold">{t('bifeed.tombstones_list')}</h4>
        {tombList.isError && <p className="text-sm text-mute" data-testid="bi-tombstones-error">{t('bifeed.tombstones_error')}</p>}
        {tombList.data && tombList.data.items.length === 0 && <p className="text-sm text-mute" data-testid="bi-tombstones-none">{t('bifeed.tombstones_none')}</p>}
        {tombList.data && tombList.data.items.length > 0 && (
          <>
            <p className="text-sm text-mute" data-testid="bi-tombstones-total">{t('bifeed.tombstones_total', { count: tombList.data.total })}</p>
            <Table className="w-full text-sm" data-testid="bi-tombstones-table" caption={t('bifeed.tombstones_list')}>
              <thead><tr className="text-start text-xs text-mute"><th className="text-start">{t('bifeed.col_dataset')}</th><th className="text-start">{t('bifeed.col_row_key')}</th><th className="text-start">{t('bifeed.col_region')}</th><th className="text-start">{t('bifeed.col_deleted_at')}</th></tr></thead>
              <tbody>
                {tombList.data.items.map((r) => (
                  <tr key={r.id} data-testid={`bi-tombstone-row-${r.id}`}>
                    <td className="mono" dir="ltr">{r.dataset}</td>
                    <td className="mono text-xs" dir="ltr">{r.row_key}</td>
                    <td>{r.is_global ? t('bifeed.tombstones_global') : r.region_id}</td>
                    <td dir="ltr">{r.deleted_at}</td>
                  </tr>
                ))}
              </tbody>
            </Table>
          </>
        )}
        {tombList.data?.ai_advisory && (
          <div className="space-y-1" data-testid="bi-tombstones-advisory">
            <h4 className="font-semibold">{t('bifeed.tombstones_advisory')}</h4>
            <ul className="list-disc ps-5 text-sm text-mute">
              {tombList.data.ai_advisory.findings.map((f) => <li key={f}>{f}</li>)}
            </ul>
          </div>
        )}
      </div>

      <div className="space-y-2 border-t border-line pt-4">
        <h3 className="font-semibold">{t('bifeed.guide')}</h3>
        <p className="text-sm text-mute" data-testid="bi-guide-common">{t('bifeed.guide_common', { base: API_BASE })}</p>
        {TOOLS.map((tool) => (
          <details key={tool} className="text-sm" data-testid={`bi-guide-${tool}`}>
            <summary className="cursor-pointer font-semibold">{t(`bifeed.guide_${tool}_t`)}</summary>
            <p className="mt-1 text-mute">{t(`bifeed.guide_${tool}`)}</p>
          </details>
        ))}
      </div>

      <UnsavedGuard scope="settings" dirty={dirty} needsReason label={t('ui.guard_settings')} onSave={(reason) => new Promise<boolean>((res) => set.mutate(body(reason), { onSuccess: () => res(true), onError: () => res(false) }))} />
      {odataConfirm && (
        <FormDialog open onClose={() => setOdataConfirm(false)} testid="bi-odata-dialog" title={t('bifeed.odata')} busy={setOdata.isPending} error={setOdata.isError ? errText(setOdata.error as never, t) : null}
          onSubmit={(reason) => setOdata.mutate(oBody(reason), { onSuccess: () => { toast(t('settings.audited')); setOdataConfirm(false); setOdataDraft(null); } })}>
          <p className="text-sm text-mute">{t('bifeed.odata_confirm', { count: oItems.length })}</p>
        </FormDialog>
      )}
      {tombConfirm && (
        <FormDialog open onClose={() => setTombConfirm(false)} testid="bi-tombstones-dialog" title={t('bifeed.tombstones')} busy={setTomb.isPending} error={setTomb.isError ? errText(setTomb.error as never, t) : null}
          onSubmit={(reason) => setTomb.mutate(tBody(reason), { onSuccess: () => { toast(t('settings.audited')); setTombConfirm(false); setTombDraft(null); } })}>
          <p className="text-sm text-mute">{t('bifeed.tombstones_confirm', { state: t(tv.enabled ? 'bifeed.on' : 'bifeed.off_word'), days: tv.retention_days })}</p>
        </FormDialog>
      )}
      {confirm && (
        <FormDialog open onClose={() => setConfirm(false)} testid="bi-dialog" title={t('bifeed.title')} busy={set.isPending} error={set.isError ? errText(set.error as never, t) : null}
          onSubmit={(reason) => set.mutate(body(reason), { onSuccess: () => { toast(t('settings.audited')); setConfirm(false); setDraft(null); } })}>
          <p className="text-sm text-mute">{t('bifeed.confirm_set', { state: t(v.enabled ? 'bifeed.on' : 'bifeed.off_word'), cap: v.row_cap, owners: v.owners.length })}</p>
        </FormDialog>
      )}
    </section>
  );
}
