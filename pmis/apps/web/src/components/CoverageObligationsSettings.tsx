import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSaveSettingValue, useSettingsRegistry } from '@/api/settingsRegistry';
import { errText } from '@/components/FormDialog';
import { UnsavedGuard } from '@/lib/unsavedGuard';

const KEY = 'regulatory.coverage';

interface Cfg { enabled: boolean; method: string; default_radius_km: number;
  forecast_horizon_months: number; risk_lead_days: number;
  estimate_label_required: boolean; return_requires_approval: boolean;
  auto_create_returns: boolean; auto_open_risk: boolean; [k: string]: unknown }

/** FEAT-09 Settings section: edits regulatory.coverage in settings_registry
 * through the one write door (PUT /settings/engine/value, admin + reason +
 * If-Match). Optional module: off by default; radius results stay labelled
 * estimates, never confirmed measurements. */
export function CoverageObligationsSettings() {
  const { t } = useTranslation();
  const reg = useSettingsRegistry();
  const save = useSaveSettingValue();
  const item = reg.data?.items.find((i) => i.key === KEY);
  const current = (item?.current_value ?? item?.default ?? null) as Cfg | null;
  const [edits, setDraft] = useState<Cfg | null>(null);
  const [reason, setReason] = useState('');
  const draft = edits ?? current;
  if (reg.isError) return <p role="alert" className="text-sm">{errText(reg.error, t)}</p>;
  if (!item || !draft) return <p className="text-sm" data-testid="settings-feat09-loading">{t('feat09.settings_title')}</p>;
  const numsOk = draft.default_radius_km > 0 && draft.default_radius_km <= 200
    && Number.isInteger(draft.forecast_horizon_months)
    && draft.forecast_horizon_months >= 1 && draft.forecast_horizon_months <= 60
    && Number.isInteger(draft.risk_lead_days)
    && draft.risk_lead_days >= 0 && draft.risk_lead_days <= 730;
  const valid = numsOk && ['radius', 'prediction_polygons'].includes(draft.method)
    && reason.trim().length >= 3;
  const check = (field: 'enabled' | 'estimate_label_required' | 'return_requires_approval'
    | 'auto_create_returns' | 'auto_open_risk', label: string, testid: string) => (
    <label className="flex items-center gap-2 text-sm">
      <input type="checkbox" data-testid={testid} checked={draft[field]}
        onChange={(e) => setDraft({ ...draft, [field]: e.target.checked })} />{label}</label>);
  const num = (field: 'default_radius_km' | 'forecast_horizon_months' | 'risk_lead_days',
    label: string, testid: string) => (
    <label className="block text-sm">{label}
      <input type="number" className="input ms-2 w-24" data-testid={testid}
        aria-invalid={!numsOk} aria-describedby={!numsOk ? 'settings-feat09-numbers-invalid' : undefined}
        value={draft[field]}
        onChange={(e) => setDraft({ ...draft, [field]: Number(e.target.value) })} /></label>);
  return (
    <section className="space-y-3 rounded border border-line p-3" data-testid="settings-feat09">
      <UnsavedGuard scope="settings" dirty={edits !== null} needsReason label={t('feat09.settings_title')}
        onSave={(r) => new Promise<boolean>((res) => {
          if (!numsOk) { res(false); return; }
          save.mutate({ key: KEY, scope: 'global', value: draft, reason: r, version: item.value_version },
            { onSuccess: () => { setDraft(null); setReason(''); res(true); }, onError: () => res(false) });
        })} />
      <h4 className="font-semibold">{t('feat09.settings_title')}</h4>
      <p className="text-sm text-mute">{t('feat09.settings_help')}</p>
      {check('enabled', t('feat09.settings_enabled'), 'settings-feat09-enabled')}
      <label className="block text-sm">{t('feat09.settings_method')}
        <select className="input ms-2" data-testid="settings-feat09-method" value={draft.method}
          onChange={(e) => setDraft({ ...draft, method: e.target.value })}>
          <option value="radius">{t('feat09.method_radius')}</option>
          <option value="prediction_polygons">{t('feat09.method_polygons')}</option>
        </select></label>
      {num('default_radius_km', t('feat09.settings_radius'), 'settings-feat09-radius')}
      {num('forecast_horizon_months', t('feat09.settings_horizon'), 'settings-feat09-horizon')}
      {num('risk_lead_days', t('feat09.settings_risk_lead'), 'settings-feat09-risk-lead')}
      {check('estimate_label_required', t('feat09.settings_estimate_label'), 'settings-feat09-estimate-label')}
      {check('return_requires_approval', t('feat09.settings_return_approval'), 'settings-feat09-return-approval')}
      {check('auto_create_returns', t('feat09.settings_auto_returns'), 'settings-feat09-auto-returns')}
      {check('auto_open_risk', t('feat09.settings_auto_risk'), 'settings-feat09-auto-risk')}
      {!numsOk && <p role="alert" id="settings-feat09-numbers-invalid" className="text-sm">{t('feat09.settings_numbers_invalid')}</p>}
      <div className="flex flex-wrap gap-2">
        <input aria-label={t('feat09.reason')} className="input" data-testid="settings-feat09-reason"
          value={reason} onChange={(e) => setReason(e.target.value)} placeholder={t('feat09.reason')} />
        <button type="button" className="btn" data-testid="settings-feat09-save"
          disabled={!valid || save.isPending}
          onClick={() => save.mutate({ key: KEY, scope: 'global', value: draft,
            reason: reason.trim(), version: item.value_version },
            { onSuccess: () => { setDraft(null); setReason(''); } })}>{t('feat09.settings_save')}</button>
        <button type="button" className="btn" data-testid="settings-feat09-restore-defaults"
          disabled={save.isPending || !item.default}
          onClick={() => setDraft({ ...(item.default as Cfg) })}>{t('feat09.settings_restore_defaults')}</button>
      </div>
      {save.isError && <p role="alert" className="text-sm">{errText(save.error, t)}</p>}
      {save.isSuccess && <p className="text-sm" data-testid="settings-feat09-saved">{t('feat09.settings_saved')}</p>}
    </section>
  );
}
