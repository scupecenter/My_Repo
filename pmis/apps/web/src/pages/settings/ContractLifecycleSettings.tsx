import { useState } from 'react';
import { QueryFallback } from '@/components/States';
import { useTranslation } from 'react-i18next';
import { useMe } from '@/api/hooks';
import {
  CONSTRUCTION_PACK_SEED, CONTRACT_LIFECYCLE_SEED, SITE_ESG_ASSET_SEED,
  useConstructionPackSettings, useSaveConstructionPackSettings,
  useSaveSiteEsgAssetSettings, useSiteEsgAssetSettings,
  type ConstructionPackSettings, type ContractLifecycleSettings, type SiteEsgAssetSettings,
} from '@/api/contractLifecycle';
import { UI_FEATURES_SEED, useSaveUiFeatures, useUiFeaturesSetting, type UiFeatures, type UiFeaturesPatch } from '@/api/uiFeatures';
import { errText, FormDialog } from '@/components/FormDialog';
import { canEditDisplayDefaults } from '@/components/TableStandard';
import { useToast } from '@/components/Toast';
import { fieldErrors } from '@/lib/fields';
import { FieldErr } from './Calendar';

/**
 * Administration > Settings > Screens > Contract lifecycle. PMO type is owned by #3865 and is not edited here (ui.features section contract_lifecycle, migration 9636).
 */
export function ContractLifecycleSettings() {
  const { t } = useTranslation();
  const toast = useToast();
  const me = useMe(true).data;
  const q = useUiFeaturesSetting(), save = useSaveUiFeatures();
  const [f, setF] = useState<{ lifecycle: ContractLifecycleSettings } | null>(null);
  const [open, setOpen] = useState(false);
  const can = canEditDisplayDefaults(me);
  const errs = fieldErrors(save.error);
  if (q.isError) return <p role="alert" className="card p-4 text-lateInk" data-testid="cl-settings-error">{errText(q.error, t)}</p>;
  if (!q.data) return <QueryFallback queries={[q]} />;
  const saved = q.data.sections as Partial<UiFeatures>;
  const base: { lifecycle: ContractLifecycleSettings } = { lifecycle: { ...CONTRACT_LIFECYCLE_SEED, ...saved.contract_lifecycle } };
  const v = f ?? base;
  const setNum = (key: 'expiry_warn_days' | 'renewal_warn_days' | 'critical_days', raw: string) =>
    setF({ ...v, lifecycle: { ...v.lifecycle, [key]: Number(raw) } });
  const bad = (key: 'expiry_warn_days' | 'renewal_warn_days', n: number) => !Number.isInteger(n) || n < 1 || n > 365;
  const badCritical = !Number.isInteger(v.lifecycle.critical_days) || v.lifecycle.critical_days < 0 || v.lifecycle.critical_days > 90;
  const badCurrency = !/^[A-Z]{3}$/.test(v.lifecycle.default_currency);
  const sections: UiFeaturesPatch = { ...UI_FEATURES_SEED, ...saved, contract_lifecycle: v.lifecycle };
  return (
    <div className="space-y-4" data-testid="page-cl-settings">
      <section className="card space-y-3 p-4">
        <div><h2 className="font-bold">{t('cls.thresholds_title')}</h2><p className="text-sm text-mute">{t('cls.thresholds_note')}</p></div>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" disabled={!can} data-testid="cls-enabled" checked={v.lifecycle.enabled}
            onChange={(e) => setF({ ...v, lifecycle: { ...v.lifecycle, enabled: e.target.checked } })} />{t('cls.enabled')}</label>
        <label className="flex items-center gap-2 text-sm">
          <span className="min-w-52">{t('cls.expiry_warn_days')}</span>
          <input type="number" min={1} max={365} disabled={!can} data-testid="cls-expiry-warn" className="input w-24" value={v.lifecycle.expiry_warn_days}
            onChange={(e) => setNum('expiry_warn_days', e.target.value)} />
        </label>
        <FieldErr errs={errs} path="/sections/contract_lifecycle/expiry_warn_days" />
        <label className="flex items-center gap-2 text-sm">
          <span className="min-w-52">{t('cls.renewal_warn_days')}</span>
          <input type="number" min={1} max={365} disabled={!can} data-testid="cls-renewal-warn" className="input w-24" value={v.lifecycle.renewal_warn_days}
            onChange={(e) => setNum('renewal_warn_days', e.target.value)} />
        </label>
        <FieldErr errs={errs} path="/sections/contract_lifecycle/renewal_warn_days" />
        <label className="flex items-center gap-2 text-sm">
          <span className="min-w-52">{t('cls.critical_days')}</span>
          <input type="number" min={0} max={90} disabled={!can} data-testid="cls-critical" className="input w-24" value={v.lifecycle.critical_days}
            onChange={(e) => setNum('critical_days', e.target.value)} />
        </label>
        <FieldErr errs={errs} path="/sections/contract_lifecycle/critical_days" />
        <label className="flex items-center gap-2 text-sm">
          <span className="min-w-52">{t('cls.default_currency')}</span>
          <input disabled={!can} data-testid="cls-currency" className="input w-24" value={v.lifecycle.default_currency}
            onChange={(e) => setF({ ...v, lifecycle: { ...v.lifecycle, default_currency: e.target.value.toUpperCase() } })} />
        </label>
        <FieldErr errs={errs} path="/sections/contract_lifecycle/default_currency" />
        <label className="flex items-center gap-2 text-sm">
          <span className="min-w-52">{t('cls.amendment_approval_levels')}</span>
          <input type="number" min={1} max={3} disabled={!can} data-testid="cls-levels" className="input w-24" value={v.lifecycle.amendment_approval_levels}
            onChange={(e) => setF({ ...v, lifecycle: { ...v.lifecycle, amendment_approval_levels: Number(e.target.value) } })} />
        </label>
        <p className="text-xs text-mute">{t('cls.levels_note')}</p>
        <FieldErr errs={errs} path="/sections/contract_lifecycle/amendment_approval_levels" />
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" disabled={!can} data-testid="cls-require-reason" checked={v.lifecycle.require_reason}
            onChange={(e) => setF({ ...v, lifecycle: { ...v.lifecycle, require_reason: e.target.checked } })} />{t('cls.require_reason')}</label>
      </section>
      <ConstructionPackSettingsSection can={can} />
      <SiteEsgAssetSettingsSection can={can} />
      {q.data.updated_by && <p className="text-xs text-mute">{t('tstd.settings_updated', { name: q.data.updated_by.display_name, at: q.data.updated_at ?? '' })}</p>}
      {can ? (
        <div className="flex gap-2">
          <button type="button" className="btn btn-accent" data-testid="cls-save"
            disabled={!f || bad('expiry_warn_days', v.lifecycle.expiry_warn_days) || bad('renewal_warn_days', v.lifecycle.renewal_warn_days) || badCritical || badCurrency}
            onClick={() => setOpen(true)}>{t('common.save')}</button>
          <button type="button" className="btn" data-testid="cls-discard" disabled={!f} onClick={() => setF(null)}>{t('common.cancel')}</button>
        </div>
      ) : <p className="text-sm text-mute" data-testid="cls-read-only">{t('tstd.settings_read_only')}</p>}
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="cls-dialog" title={t('cls.title')} busy={save.isPending} error={save.isError && !Object.keys(errs).length ? errText(save.error, t) : null}
          onSubmit={(reason) => save.mutate({ sections, reason, version: q.data.version }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setF(null); } })} />
      )}
    </div>
  );
}

const CONSTRUCTION_DAY_FIELDS = [
  ['eot_notice_days', 365], ['eot_response_days', 365], ['claim_notice_days', 365],
  ['delay_recovery_trigger_days', 365], ['final_account_days', 730],
] as const;

/**
 * Construction pack (migration 9927): delay recovery, claims, extension-of-time notices, HSE safety and
 * final account with handover. Off by default; the admin only chooses, activates and adds data.
 */
function ConstructionPackSettingsSection({ can }: { can: boolean }) {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useConstructionPackSettings(), save = useSaveConstructionPackSettings();
  const [f, setF] = useState<ConstructionPackSettings | null>(null);
  const [open, setOpen] = useState(false);
  if (q.isError) return <p role="alert" className="card p-4 text-lateInk" data-testid="construction-pack-error">{errText(q.error, t)}</p>;
  if (!q.data) return <QueryFallback queries={[q]} />;
  const v = f ?? { ...CONSTRUCTION_PACK_SEED, ...q.data.settings };
  const badDays = CONSTRUCTION_DAY_FIELDS.some(([key, max]) => !Number.isInteger(v[key]) || v[key] < 1 || v[key] > max);
  const badLtifr = !(v.hse_ltifr_target > 0) || v.hse_ltifr_target > 100;
  return (
    <section className="card space-y-3 p-4" data-testid="construction-pack-settings">
      <div><h2 className="font-bold">{t('cls.construction_title')}</h2><p className="text-sm text-mute">{t('cls.construction_note')}</p></div>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" disabled={!can} data-testid="construction-enabled" checked={v.enabled}
          onChange={(e) => setF({ ...v, enabled: e.target.checked })} />{t('cls.construction_enabled')}</label>
      {CONSTRUCTION_DAY_FIELDS.map(([key, max]) => (
        <label key={key} className="flex items-center gap-2 text-sm">
          <span className="min-w-52">{t(`cls.construction_${key}`)}</span>
          <input type="number" min={1} max={max} disabled={!can} data-testid={`construction-${key}`} className="input w-24" value={v[key]}
            onChange={(e) => setF({ ...v, [key]: Number(e.target.value) })} />
        </label>
      ))}
      <label className="flex items-center gap-2 text-sm">
        <span className="min-w-52">{t('cls.construction_hse_ltifr_target')}</span>
        <input type="number" min={0} step="any" disabled={!can} data-testid="construction-hse_ltifr_target" className="input w-24" value={v.hse_ltifr_target}
          onChange={(e) => setF({ ...v, hse_ltifr_target: Number(e.target.value) })} />
      </label>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" disabled={!can} data-testid="construction-require_handover_checklist" checked={v.require_handover_checklist}
          onChange={(e) => setF({ ...v, require_handover_checklist: e.target.checked })} />{t('cls.construction_require_handover_checklist')}</label>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" disabled={!can} data-testid="construction-notify_admins" checked={v.notify_admins}
          onChange={(e) => setF({ ...v, notify_admins: e.target.checked })} />{t('cls.construction_notify_admins')}</label>
      {can ? (
        <div className="flex gap-2">
          <button type="button" className="btn btn-accent" data-testid="construction-save" disabled={!f || badDays || badLtifr}
            onClick={() => setOpen(true)}>{t('common.save')}</button>
          <button type="button" className="btn" data-testid="construction-discard" disabled={!f} onClick={() => setF(null)}>{t('common.cancel')}</button>
        </div>
      ) : <p className="text-sm text-mute" data-testid="construction-read-only">{t('tstd.settings_read_only')}</p>}
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="construction-dialog" title={t('cls.construction_title')} busy={save.isPending}
          error={save.isError ? errText(save.error, t) : null}
          onSubmit={(reason) => save.mutate({ settings: v, reason, version: q.data.version }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setF(null); } })} />
      )}
    </section>
  );
}

const SITE_ESG_ASSET_DAY_FIELDS = [
  ['warranty_alert_days', 730], ['maintenance_alert_days', 730],
] as const;

/**
 * Site ESG and asset lifecycle (migration 10948): ESG assessments with CO2e and score, and asset
 * warranty/maintenance. Off by default; the admin only chooses, activates and adds data. Saving
 * needs a reason and is audited, like the construction pack above.
 */
function SiteEsgAssetSettingsSection({ can }: { can: boolean }) {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useSiteEsgAssetSettings(), save = useSaveSiteEsgAssetSettings();
  const [f, setF] = useState<SiteEsgAssetSettings | null>(null);
  const [open, setOpen] = useState(false);
  if (q.isError) return <p role="alert" className="card p-4 text-lateInk" data-testid="site-esg-asset-error">{errText(q.error, t)}</p>;
  if (!q.data) return <QueryFallback queries={[q]} />;
  const v = f ?? { ...SITE_ESG_ASSET_SEED, ...q.data.settings };
  const badDays = SITE_ESG_ASSET_DAY_FIELDS.some(([key, max]) => !Number.isInteger(v[key]) || v[key] < 1 || v[key] > max);
  const badFactors = !(v.diesel_co2e_kg_per_litre >= 0) || v.diesel_co2e_kg_per_litre > 100
    || !(v.grid_co2e_kg_per_kwh >= 0) || v.grid_co2e_kg_per_kwh > 100
    || !(v.esg_target_score >= 0) || v.esg_target_score > 100;
  return (
    <section className="card space-y-3 p-4" data-testid="site-esg-asset-settings">
      <div><h2 className="font-bold">{t('cls.esg_title')}</h2><p className="text-sm text-mute">{t('cls.esg_note')}</p></div>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" disabled={!can} data-testid="esg-enabled" checked={v.enabled}
          onChange={(e) => setF({ ...v, enabled: e.target.checked })} />{t('cls.esg_enabled')}</label>
      {(['diesel_co2e_kg_per_litre', 'grid_co2e_kg_per_kwh', 'esg_target_score'] as const).map((key) => (
        <label key={key} className="flex items-center gap-2 text-sm">
          <span className="min-w-52">{t(`cls.esg_${key}`)}</span>
          <input type="number" min={0} step="any" disabled={!can} data-testid={`esg-${key}`} className="input w-24" value={v[key]}
            onChange={(e) => setF({ ...v, [key]: Number(e.target.value) })} />
        </label>
      ))}
      {SITE_ESG_ASSET_DAY_FIELDS.map(([key, max]) => (
        <label key={key} className="flex items-center gap-2 text-sm">
          <span className="min-w-52">{t(`cls.esg_${key}`)}</span>
          <input type="number" min={1} max={max} disabled={!can} data-testid={`esg-${key}`} className="input w-24" value={v[key]}
            onChange={(e) => setF({ ...v, [key]: Number(e.target.value) })} />
        </label>
      ))}
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" disabled={!can} data-testid="esg-notify_admins" checked={v.notify_admins}
          onChange={(e) => setF({ ...v, notify_admins: e.target.checked })} />{t('cls.esg_notify_admins')}</label>
      {can ? (
        <div className="flex gap-2">
          <button type="button" className="btn btn-accent" data-testid="esg-save" disabled={!f || badDays || badFactors}
            onClick={() => setOpen(true)}>{t('common.save')}</button>
          <button type="button" className="btn" data-testid="esg-discard" disabled={!f} onClick={() => setF(null)}>{t('common.cancel')}</button>
        </div>
      ) : <p className="text-sm text-mute" data-testid="esg-read-only">{t('tstd.settings_read_only')}</p>}
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="esg-dialog" title={t('cls.esg_title')} busy={save.isPending}
          error={save.isError ? errText(save.error, t) : null}
          onSubmit={(reason) => save.mutate({ settings: v, reason, version: q.data.version }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setF(null); } })} />
      )}
    </section>
  );
}
