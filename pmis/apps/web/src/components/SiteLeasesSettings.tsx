import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSaveSettingValue, useSettingsRegistry } from '@/api/settingsRegistry';
import { errText } from '@/components/FormDialog';
import { fieldAria, fieldErrorId } from '@/lib/fields';
import { useUnsavedGuard } from '@/lib/unsavedGuard';

const KEY = 'property.leases';

interface Cfg { enabled: boolean; rent_payments_included: boolean; lead_days: number;
  notice_lead_days: number; invoice_tolerance_pct: number; sharing_enabled: boolean;
  expiry_radar_enabled: boolean; auto_draft_invoices: boolean;
  auto_renewal_task: boolean; require_bank_details: boolean; grace_days: number;
  default_currency: string; [k: string]: unknown }

/** FEAT-10/DOM-30 Settings section: edits property.leases in
 * settings_registry through the one write door (PUT /settings/engine/value,
 * admin + reason + If-Match). Rent payments are included (the old exclusion
 * decision is cancelled); one legal lease record per site. */
export function SiteLeasesSettings() {
  const { t } = useTranslation();
  const reg = useSettingsRegistry();
  const save = useSaveSettingValue();
  const item = reg.data?.items.find((i) => i.key === KEY);
  const current = (item?.current_value ?? item?.default ?? null) as Cfg | null;
  const [edits, setDraft] = useState<Cfg | null>(null);
  const [reason, setReason] = useState('');
  const draft = edits ?? current;
  const numsOk = draft !== null && Number.isInteger(draft.lead_days) && draft.lead_days >= 0 && draft.lead_days <= 730
    && Number.isInteger(draft.notice_lead_days) && draft.notice_lead_days >= 0 && draft.notice_lead_days <= 365
    && draft.invoice_tolerance_pct >= 0 && draft.invoice_tolerance_pct <= 25
    && Number.isInteger(draft.grace_days) && draft.grace_days >= 0 && draft.grace_days <= 90
    && /^[A-Z]{3}$/.test(draft.default_currency);
  const valid = numsOk && reason.trim().length >= 3;
  const numErrs: Record<string, string> = numsOk ? {} : { '/numbers': 'invalid' };
  const doSave = async (r: string): Promise<boolean> => {
    if (!item || !draft || !numsOk || r.trim().length < 3) return false;
    await save.mutateAsync({ key: KEY, scope: 'global', value: draft,
      reason: r.trim(), version: item.value_version });
    setDraft(null); setReason('');
    return true;
  };
  useUnsavedGuard({ scope: 'settings', dirty: edits !== null || reason.trim().length > 0,
    needsReason: true, label: t('feat10.settings_title'), onSave: doSave });
  if (reg.isError) return <p role="alert" className="text-sm">{errText(reg.error, t)}</p>;
  if (!item || !draft) return <p className="text-sm" data-testid="settings-feat10-loading">{t('feat10.settings_title')}</p>;
  const check = (field: 'enabled' | 'rent_payments_included' | 'sharing_enabled'
    | 'expiry_radar_enabled' | 'auto_draft_invoices' | 'auto_renewal_task'
    | 'require_bank_details', label: string, testid: string) => (
    <label className="flex items-center gap-2 text-sm">
      <input type="checkbox" data-testid={testid} checked={draft[field]}
        onChange={(e) => setDraft({ ...draft, [field]: e.target.checked })} />{label}</label>);
  const num = (field: 'lead_days' | 'notice_lead_days' | 'invoice_tolerance_pct' | 'grace_days',
    label: string, testid: string) => (
    <label className="block text-sm">{label}
      <input type="number" className="input ms-2 w-24" data-testid={testid}
        {...fieldAria(numErrs, '/numbers')}
        value={draft[field]}
        onChange={(e) => setDraft({ ...draft, [field]: Number(e.target.value) })} /></label>);
  return (
    <section className="space-y-3 rounded border border-line p-3" data-testid="settings-feat10">
      <h4 className="font-semibold">{t('feat10.settings_title')}</h4>
      <p className="text-sm text-mute">{t('feat10.settings_help')}</p>
      {check('enabled', t('feat10.settings_enabled'), 'settings-feat10-enabled')}
      {check('rent_payments_included', t('feat10.settings_rent_included'), 'settings-feat10-rent-included')}
      {check('sharing_enabled', t('feat10.settings_sharing'), 'settings-feat10-sharing')}
      {check('expiry_radar_enabled', t('feat10.settings_expiry_radar'), 'settings-feat10-expiry-radar')}
      {check('auto_draft_invoices', t('feat10.settings_auto_invoices'), 'settings-feat10-auto-invoices')}
      {check('auto_renewal_task', t('feat10.settings_auto_renewal'), 'settings-feat10-auto-renewal')}
      {check('require_bank_details', t('feat10.settings_bank'), 'settings-feat10-bank')}
      {num('lead_days', t('feat10.settings_lead'), 'settings-feat10-lead')}
      {num('notice_lead_days', t('feat10.settings_notice_lead'), 'settings-feat10-notice-lead')}
      {num('invoice_tolerance_pct', t('feat10.settings_tolerance'), 'settings-feat10-tolerance')}
      {num('grace_days', t('feat10.settings_grace'), 'settings-feat10-grace')}
      <label className="block text-sm">{t('feat10.settings_currency')}
        <input className="input ms-2 w-24" data-testid="settings-feat10-currency"
          {...fieldAria(numErrs, '/numbers')}
          value={draft.default_currency} maxLength={3}
          onChange={(e) => setDraft({ ...draft, default_currency: e.target.value.toUpperCase() })} /></label>
      {!numsOk && <p role="alert" id={fieldErrorId('/numbers')} className="text-sm">{t('feat10.settings_numbers_invalid')}</p>}
      <div className="flex flex-wrap gap-2">
        <input aria-label={t('feat10.reason')} className="input" data-testid="settings-feat10-reason"
          value={reason} onChange={(e) => setReason(e.target.value)} placeholder={t('feat10.reason')} />
        <button type="button" className="btn" data-testid="settings-feat10-save"
          disabled={!valid || save.isPending}
          onClick={() => { void doSave(reason); }}>{t('feat10.settings_save')}</button>
        <button type="button" className="btn" data-testid="settings-feat10-restore-defaults"
          disabled={save.isPending || !item.default}
          onClick={() => setDraft({ ...(item.default as Cfg) })}>{t('feat10.settings_restore_defaults')}</button>
      </div>
      {save.isError && <p role="alert" className="text-sm">{errText(save.error, t)}</p>}
      {save.isSuccess && <p className="text-sm" data-testid="settings-feat10-saved">{t('feat10.settings_saved')}</p>}
    </section>
  );
}
