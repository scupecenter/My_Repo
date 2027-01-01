import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSaveSettingValue, useSettingsRegistry } from '@/api/settingsRegistry';
import { errText } from '@/components/FormDialog';
import { UnsavedGuard } from '@/lib/unsavedGuard';

const KEY = 'finance.fixed_assets';

interface Cfg { enabled: boolean; mode: string; default_book: string;
  default_currency: string; accrual_auto_reverse: boolean;
  run_requires_second_person: boolean; closed_periods_refuse_changes: boolean;
  wip_ageing_alert_days: number; [k: string]: unknown }

/** FEAT-18 Settings section: edits finance.fixed_assets in settings_registry
 * through the one write door (PUT /settings/engine/value, admin + reason +
 * If-Match). Two modes: erp_feed by default, or system as book of record. */
export function FixedAssetsSettings() {
  const { t } = useTranslation();
  const reg = useSettingsRegistry();
  const save = useSaveSettingValue();
  const item = reg.data?.items.find((i) => i.key === KEY);
  const current = (item?.current_value ?? item?.default ?? null) as Cfg | null;
  const [edits, setDraft] = useState<Cfg | null>(null);
  const [reason, setReason] = useState('');
  const draft = edits ?? current;
  if (reg.isError) return <p role="alert" className="text-sm">{errText(reg.error, t)}</p>;
  if (!item || !draft) return <p className="text-sm" data-testid="settings-feat18-loading">{t('feat18.settings_title')}</p>;
  const fieldsValid = ['erp_feed', 'system'].includes(draft.mode)
    && draft.default_book.trim().length >= 1 && draft.default_book.trim().length <= 60
    && /^[A-Z]{3}$/.test(draft.default_currency)
    && Number.isInteger(draft.wip_ageing_alert_days)
    && draft.wip_ageing_alert_days >= 0 && draft.wip_ageing_alert_days <= 3650;
  const valid = fieldsValid && reason.trim().length >= 3;
  const check = (field: 'enabled' | 'accrual_auto_reverse'
    | 'run_requires_second_person' | 'closed_periods_refuse_changes',
    label: string, testid: string) => (
    <label className="flex items-center gap-2 text-sm">
      <input type="checkbox" data-testid={testid} checked={draft[field]}
        onChange={(e) => setDraft({ ...draft, [field]: e.target.checked })} />{label}</label>);
  return (
    <section className="space-y-3 rounded border border-line p-3" data-testid="settings-feat18">
      <UnsavedGuard scope="settings" dirty={edits !== null} needsReason label={t('feat18.settings_title')}
        onSave={(r) => new Promise<boolean>((res) => {
          if (!fieldsValid) { res(false); return; }
          save.mutate({ key: KEY, scope: 'global', value: draft, reason: r, version: item.value_version },
            { onSuccess: () => { setDraft(null); setReason(''); res(true); }, onError: () => res(false) });
        })} />
      <h4 className="font-semibold">{t('feat18.settings_title')}</h4>
      <p className="text-sm text-mute">{t('feat18.settings_help')}</p>
      {check('enabled', t('feat18.settings_enabled'), 'settings-feat18-enabled')}
      <label className="block text-sm">{t('feat18.mode')}
        <select className="input ms-2" data-testid="settings-feat18-mode" value={draft.mode}
          onChange={(e) => setDraft({ ...draft, mode: e.target.value })}>
          <option value="erp_feed">{t('feat18.mode_erp')}</option>
          <option value="system">{t('feat18.mode_system')}</option>
        </select></label>
      <label className="block text-sm">{t('feat18.settings_book')}
        <input className="input ms-2" data-testid="settings-feat18-book"
          value={draft.default_book} maxLength={60}
          onChange={(e) => setDraft({ ...draft, default_book: e.target.value })} /></label>
      <label className="block text-sm">{t('feat18.settings_currency')}
        <input className="input ms-2 w-24" data-testid="settings-feat18-currency"
          value={draft.default_currency} maxLength={3}
          onChange={(e) => setDraft({ ...draft, default_currency: e.target.value.toUpperCase() })} /></label>
      <label className="block text-sm">{t('feat18.settings_wip_alert')}
        <input type="number" className="input ms-2 w-24" data-testid="settings-feat18-wip-alert"
          value={draft.wip_ageing_alert_days}
          onChange={(e) => setDraft({ ...draft, wip_ageing_alert_days: Number(e.target.value) })} /></label>
      {check('accrual_auto_reverse', t('feat18.settings_accrual_reverse'), 'settings-feat18-accrual-reverse')}
      {check('run_requires_second_person', t('feat18.settings_second_person'), 'settings-feat18-second-person')}
      {check('closed_periods_refuse_changes', t('feat18.settings_closed_refuse'), 'settings-feat18-closed-refuse')}
      <div className="flex flex-wrap gap-2">
        <input aria-label={t('feat18.reason')} className="input" data-testid="settings-feat18-reason"
          value={reason} onChange={(e) => setReason(e.target.value)} placeholder={t('feat18.reason')} />
        <button type="button" className="btn" data-testid="settings-feat18-save"
          disabled={!valid || save.isPending}
          onClick={() => save.mutate({ key: KEY, scope: 'global', value: draft,
            reason: reason.trim(), version: item.value_version },
            { onSuccess: () => { setDraft(null); setReason(''); } })}>{t('feat18.settings_save')}</button>
        <button type="button" className="btn" data-testid="settings-feat18-restore-defaults"
          disabled={save.isPending || !item.default}
          onClick={() => setDraft({ ...(item.default as Cfg) })}>{t('feat18.settings_restore_defaults')}</button>
      </div>
      {save.isError && <p role="alert" className="text-sm">{errText(save.error, t)}</p>}
      {save.isSuccess && <p className="text-sm" data-testid="settings-feat18-saved">{t('feat18.settings_saved')}</p>}
    </section>
  );
}
