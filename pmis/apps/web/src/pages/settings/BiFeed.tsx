import { Database } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { API_BASE } from '@/api/client';
import { useBiDatasets, useBiFeedSetting, useBiOdataSetting, useDeleteBiOdata, useDeliverBiOdata, useSetBiFeedSetting, useSetBiOdataSecret, useSetBiOdataSetting, useTestBiOdata } from '@/api/settings';
import type { UserPickerItem } from '@/api/types';
import { errText, FormDialog } from '@/components/FormDialog';
import { PeoplePicker } from '@/components/PeoplePicker';
import { QueryFallback } from '@/components/States';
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
  const setSecret = useSetBiOdataSecret();
  const testOdata = useTestBiOdata();
  const deleteOdata = useDeleteBiOdata();
  const deliverOdata = useDeliverBiOdata();
  const [secretDraft, setSecretDraft] = useState('');
  const [secretConfirm, setSecretConfirm] = useState(false);
  const [deleteConfirm, setDeleteConfirm] = useState(false);
  const [deliverConfirm, setDeliverConfirm] = useState(false);
  const [clearSecretConfirm, setClearSecretConfirm] = useState(false);
  const [draft, setDraft] = useState<{ enabled: boolean; row_cap: number; daily_calls: number; owners: UserPickerItem[] } | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [odataDraft, setOdataDraft] = useState<string | null>(null);
  const [mapDraft, setMapDraft] = useState<string | null>(null);
  const [policyDraft, setPolicyDraft] = useState<string | null>(null);
  const [pushDraft, setPushDraft] = useState<string | null>(null);
  const [odataConfirm, setOdataConfirm] = useState(false);
  if (!setting.data || !odata.data) return <QueryFallback queries={[setting, odata]} testid="bi-loading" />;
  const cur = setting.data;
  const v = draft ?? { enabled: cur.enabled, row_cap: cur.row_cap, daily_calls: cur.daily_calls, owners: cur.owners.map((o) => ({ id: o.id, display_name: o.display_name, employee_id: o.employee_id })) };
  const sameOwners = (a: string[], b: string[]) => [...a].sort((a, b) => (String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0)).join(',') === [...b].sort((a, b) => (String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0)).join(',');
  const dirty = v.enabled !== cur.enabled || v.row_cap !== cur.row_cap || v.daily_calls !== cur.daily_calls || !sameOwners(v.owners.map((o) => o.id), cur.owner_ids);
  const valid = Number.isInteger(v.row_cap) && v.row_cap >= 100 && v.row_cap <= 5000 && Number.isInteger(v.daily_calls) && v.daily_calls >= 0 && v.daily_calls <= 100000 && v.owners.length <= 20;
  const body = (reason: string) => ({ version: cur.version, enabled: v.enabled, row_cap: v.row_cap, daily_calls: v.daily_calls, owner_ids: v.owners.map((o) => o.id), reason });
  const oItems = (odataDraft ?? odata.data.datasets.join('\n')).split('\n').map((x) => x.trim()).filter((x) => x.length > 0);
  const oMapText = mapDraft ?? JSON.stringify(odata.data.field_map ?? {}, null, 2);
  let oMap: Record<string, string> | null = null;
  try { const v = JSON.parse(oMapText) as unknown; if (v && typeof v === 'object' && !Array.isArray(v)) oMap = v as Record<string, string>; } catch { oMap = null; }
  const oPolicy = policyDraft ?? odata.data.conflict_policy ?? 'manual';
  const oPush = pushDraft ?? odata.data.push_url ?? '';
  const oCfgDirty = oMapText !== JSON.stringify(odata.data.field_map ?? {}, null, 2)
    || oPolicy !== (odata.data.conflict_policy ?? 'manual') || oPush !== (odata.data.push_url ?? '');
  const oDirty = !sameOwners(oItems, odata.data.datasets) || oCfgDirty;
  const oValid = oItems.length <= 200 && new Set(oItems).size === oItems.length && oItems.every((x) => x.length <= 100)
    && oMap !== null && (oPush === '' || /^https:\/\/[^/@\s]+(\/[^@\s]*)?$/.test(oPush));
  const oCfg = () => ({ field_map: oMap ?? {}, conflict_policy: oPolicy, push_url: oPush === '' ? null : oPush });
  const oBody = (reason: string) => ({ version: odata.data.version, datasets: oItems, ...oCfg(), reason });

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
        <label className="block text-sm">{t('bifeed.field_map')}
          <textarea className="input mono mt-1 min-h-20 w-full" dir="ltr" data-testid="bi-odata-field-map"
            value={oMapText} onChange={(e) => setMapDraft(e.target.value)} /></label>
        <label className="block text-sm">{t('bifeed.conflict_policy')}
          <select className="input ms-2" data-testid="bi-odata-conflict-policy" value={oPolicy}
            onChange={(e) => setPolicyDraft(e.target.value)}>
            <option value="manual">{t('bifeed.conflict_manual')}</option>
            <option value="external_wins">{t('bifeed.conflict_external')}</option>
            <option value="local_wins">{t('bifeed.conflict_local')}</option>
          </select></label>
        <label className="block text-sm">{t('bifeed.push_url')}
          <input className="input mono mt-1 w-full" dir="ltr" data-testid="bi-odata-push-url"
            value={oPush} placeholder="https://…" onChange={(e) => setPushDraft(e.target.value)} /></label>
        <p className="text-xs text-mute">{t('bifeed.test_before_save')}</p>
        <button className="btn btn-accent" data-testid="bi-odata-save" disabled={!oDirty || !oValid || !odata.data.can_edit} onClick={() => setOdataConfirm(true)}>{t('bifeed.odata_save')}</button>
        <div className="space-y-2 border-t border-line pt-3" data-testid="bi-odata-secret">
          <label className="block text-sm">{t(odata.data.secret_configured ? 'bifeed.secret_set' : 'bifeed.secret')}
            <input type="password" className="input mt-1 w-full font-mono" dir="ltr" data-testid="bi-odata-secret-input"
              value={secretDraft} onChange={(e) => setSecretDraft(e.target.value)} autoComplete="new-password" /></label>
          <p className="text-xs text-mute">{t('bifeed.secret_note')}{odata.data.secret_fingerprint ? ` · ${odata.data.secret_fingerprint}` : ''}</p>
          <div className="flex flex-wrap gap-2">
            <button className="btn" data-testid="bi-odata-secret-save" disabled={secretDraft.length < 16} onClick={() => setSecretConfirm(true)}>{t('bifeed.secret_save')}</button>
            <button className="btn" data-testid="bi-odata-test" disabled={testOdata.isPending} onClick={() => testOdata.mutate({ datasets: oItems, ...oCfg() })}>{t('bifeed.test')}</button>
            <button className="btn" data-testid="bi-odata-secret-clear" disabled={!odata.data.secret_configured} onClick={() => setClearSecretConfirm(true)}>{t('bifeed.secret_clear')}</button>
            <button className="btn" data-testid="bi-odata-deliver" disabled={!odata.data.push_url} onClick={() => setDeliverConfirm(true)}>{t('bifeed.deliver')}</button>
            <button className="btn" data-testid="bi-odata-delete" onClick={() => setDeleteConfirm(true)}>{t('bifeed.delete')}</button>
          </div>
          {testOdata.data && <p className="text-xs" data-testid="bi-odata-test-result">{testOdata.data.ok ? t('bifeed.test_ok') : testOdata.data.detail} · <span className="mono" dir="ltr">{testOdata.data.fingerprint.slice(0, 16)}</span></p>}
          {testOdata.isError && <p className="text-xs text-mute" data-testid="bi-odata-test-error">{errText(testOdata.error as never, t)}</p>}
        </div>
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
      {secretConfirm && (
        <FormDialog open onClose={() => setSecretConfirm(false)} testid="bi-odata-secret-dialog" title={t('bifeed.secret')} busy={setSecret.isPending} error={setSecret.isError ? errText(setSecret.error as never, t) : null}
          onSubmit={(reason) => setSecret.mutate({ secret: secretDraft, reason }, { onSuccess: () => { toast(t('settings.audited')); setSecretConfirm(false); setSecretDraft(''); } })}>
          <p className="text-sm text-mute">{t('bifeed.secret_note')}</p>
        </FormDialog>
      )}
      {clearSecretConfirm && (
        <FormDialog open onClose={() => setClearSecretConfirm(false)} testid="bi-odata-secret-clear-dialog" title={t('bifeed.secret_clear')} busy={setSecret.isPending} error={setSecret.isError ? errText(setSecret.error as never, t) : null}
          onSubmit={(reason) => setSecret.mutate({ clear_secret: true, reason }, { onSuccess: () => { toast(t('settings.audited')); setClearSecretConfirm(false); } })}>
          <p className="text-sm text-mute">{t('bifeed.secret_clear_note')}</p>
        </FormDialog>
      )}
      {deliverConfirm && (
        <FormDialog open onClose={() => setDeliverConfirm(false)} testid="bi-odata-deliver-dialog" title={t('bifeed.deliver')} busy={deliverOdata.isPending} error={deliverOdata.isError ? errText(deliverOdata.error as never, t) : null}
          onSubmit={(reason) => deliverOdata.mutate({ reason }, { onSuccess: () => { toast(t('settings.audited')); setDeliverConfirm(false); } })}>
          <p className="text-sm text-mute">{t('bifeed.deliver_note')}</p>
        </FormDialog>
      )}
      {deleteConfirm && (
        <FormDialog open onClose={() => setDeleteConfirm(false)} testid="bi-odata-delete-dialog" title={t('bifeed.delete')} busy={deleteOdata.isPending} error={deleteOdata.isError ? errText(deleteOdata.error as never, t) : null}
          onSubmit={(reason) => deleteOdata.mutate({ reason }, { onSuccess: () => { toast(t('settings.audited')); setDeleteConfirm(false); setOdataDraft(null); } })}>
          <p className="text-sm text-mute">{t('bifeed.delete_note')}</p>
        </FormDialog>
      )}
      {odataConfirm && (
        <FormDialog open onClose={() => setOdataConfirm(false)} testid="bi-odata-dialog" title={t('bifeed.odata')} busy={setOdata.isPending} error={setOdata.isError ? errText(setOdata.error as never, t) : null}
          onSubmit={(reason) => setOdata.mutate(oBody(reason), { onSuccess: () => { toast(t('settings.audited')); setOdataConfirm(false); setOdataDraft(null); setMapDraft(null); setPolicyDraft(null); setPushDraft(null); } })}>
          <p className="text-sm text-mute">{t('bifeed.odata_confirm', { count: oItems.length })}</p>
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
