import { useTranslation } from 'react-i18next';
import { useAlertsLastChanged } from '@/api/alertsLastChanged';

/** R12: one quiet line under an alert setting, "Last changed by NAME on DATE". `settingKey` is the settings key (for example notifications.policy). Shows nothing when it was never changed or the viewer may not see it. */
export function LastChangedBy({ settingKey }: { settingKey: string }) {
  const { t, i18n } = useTranslation();
  const q = useAlertsLastChanged();
  const it = q.data?.find((x) => x.key === settingKey);
  if (!it) return null;
  const when = new Date(it.at).toLocaleString(i18n.language === 'ar' ? 'ar' : 'en-GB');
  return <p className="text-xs text-mute" data-testid={`last-changed-${settingKey}`} title={it.reason ?? undefined}>{t('lastChanged.line', { name: it.by?.display_name || t('lastChanged.system'), when })}</p>;
}
