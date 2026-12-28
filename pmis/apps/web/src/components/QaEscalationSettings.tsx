import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSaveSettingValue, useSettingsRegistry } from '../api/settingsRegistry';

type QaSettings = {
  enabled: boolean;
  critical_severities: string[];
  create_corrective_work_order: boolean;
  escalate_role: string;
  fallback_roles: string[];
  corrective_draft_enabled: boolean;
  corrective_severities: string[];
  auto_close_on_verified: boolean;
  can_execute: false;
};

const DEFAULTS: QaSettings = {
  enabled: false,
  critical_severities: ['critical'],
  create_corrective_work_order: true,
  escalate_role: 'QA_ASSURANCE',
  fallback_roles: ['PROJECT_ASSURANCE', 'QUALITY_MANAGER'],
  corrective_draft_enabled: false,
  corrective_severities: ['critical', 'high', 'medium', 'low'],
  auto_close_on_verified: false,
  can_execute: false,
};

/**
 * AUTO-15 (12845): governance.qa_escalation screen section. Escalation
 * severities stay critical-only; the corrective draft covers every
 * configured severity; auto-close needs its own switch.
 */
export function QaEscalationSettings() {
  const { t } = useTranslation();
  const registry = useSettingsRegistry();
  const save = useSaveSettingValue();
  const item = (registry.data?.items ?? []).find((x) => x.key === 'governance.qa_escalation');
  const [value, setValue] = useState<QaSettings>(DEFAULTS);
  const [reason, setReason] = useState('');

  useEffect(() => {
    if (item?.value && typeof item.value === 'object') {
      setValue({ ...DEFAULTS, ...(item.value as Partial<QaSettings>), can_execute: false });
    }
  }, [item?.value]);

  const toggle = (key: 'enabled' | 'create_corrective_work_order'
    | 'corrective_draft_enabled' | 'auto_close_on_verified') =>
    setValue((v) => ({ ...v, [key]: !v[key] }));

  return (
    <section aria-label={t('qa_escalation.title')}>
      <h3>{t('qa_escalation.title')}</h3>
      <p>{t('qa_escalation.hint')}</p>
      <label>
        <input type="checkbox" checked={value.enabled} onChange={() => toggle('enabled')} />
        {t('qa_escalation.enabled')}
      </label>
      <label>
        <input type="checkbox" checked={value.create_corrective_work_order}
          onChange={() => toggle('create_corrective_work_order')} />
        {t('qa_escalation.create_cwo')}
      </label>
      <label>
        <input type="checkbox" checked={value.corrective_draft_enabled}
          onChange={() => toggle('corrective_draft_enabled')} />
        {t('qa_escalation.corrective_draft')}
      </label>
      <label>
        <input type="checkbox" checked={value.auto_close_on_verified}
          onChange={() => toggle('auto_close_on_verified')} />
        {t('qa_escalation.auto_close')}
      </label>
      <label>
        {t('qa_escalation.critical_severities')}
        <input value={value.critical_severities.join(', ')}
          onChange={(e) => setValue((v) => ({
            ...v,
            critical_severities: e.target.value.split(',').map((x) => x.trim()).filter(Boolean),
          }))} />
      </label>
      <label>
        {t('qa_escalation.corrective_severities')}
        <input value={value.corrective_severities.join(', ')}
          onChange={(e) => setValue((v) => ({
            ...v,
            corrective_severities: e.target.value.split(',').map((x) => x.trim()).filter(Boolean),
          }))} />
      </label>
      <label>
        {t('qa_escalation.reason')}
        <input value={reason} onChange={(e) => setReason(e.target.value)} />
      </label>
      <button type="button" disabled={save.isPending || !reason.trim()}
        onClick={() => save.mutate({
          key: 'governance.qa_escalation', value, reason,
        })}>
        {t('qa_escalation.save')}
      </button>
      {save.isError ? <p role="alert">{String(save.error)}</p> : null}
    </section>
  );
}
