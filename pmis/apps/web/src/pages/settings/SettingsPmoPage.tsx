import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { PMO_SETTINGS_AREAS } from './settingsGroups';
import { withSettingHash } from './settingsDeepLink';

/**
 * The PMO settings landing page (must-have P2-1, hosting the PMO column's landing page): the seven
 * PMO settings areas in one place. An area links to its settings page when that page exists; areas
 * whose pages arrive with the PMO packages are listed with the package that brings them, and never
 * as a dead link. Nothing here is a setting, so nothing here needs a save.
 */
export function SettingsPmoPage() {
  const { t } = useTranslation();
  return (
    <div className="space-y-5" data-testid="settings-pmo-page">
      <h2 className="text-xl font-bold">{t('settings.pmo_title')}</h2>
      <p className="text-sm text-mute">{t('settings.pmo_note')}</p>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {PMO_SETTINGS_AREAS.map((a) => (
          <div key={a.key} className="card space-y-1 p-3" data-testid={`settings-pmo-area-${a.key}`}>
            <span className="text-sm font-bold">{t(`settings.pmo_area_${a.key}`)}</span>
            <span className="block text-xs text-mute">{t(`settings.pmo_area_${a.key}_note`)}</span>
            {a.to ? (
              <Link className="text-sm text-accentText hover:underline" to={withSettingHash(a.to)} data-testid={`settings-pmo-open-${a.key}`}>{t('settings.pmo_open')}</Link>
            ) : (
              <span className="block text-xs text-mute" data-testid={`settings-pmo-coming-${a.key}`}>{t('settings.pmo_coming', { brings: a.brings })}</span>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
