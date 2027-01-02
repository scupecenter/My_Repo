import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useMe } from '@/api/hooks';
import { PMO_SETTINGS_AREAS } from './settingsGroups';
import { SETTINGS_TABS } from './settingsTabs';
import { deepLinkForSectionId, withSettingHash } from './settingsDeepLink';
import { PmoAssignmentSettings, ProjectOrchestrationSettings } from '@/components/ProjectOrchestrationSettings';

/**
 * The PMO settings landing page (must-have P2-1, hosting the PMO column's landing page): the seven
 * PMO settings areas in one place, above every section of the PMO tab itself, so the hub lists the whole PMO settings surface. An area links to its settings page when that page exists; areas
 * whose pages arrive with the PMO packages are listed with the package that brings them, and never
 * as a dead link. Nothing here is a setting, so nothing here needs a save.
 */
export function SettingsPmoPage() {
  const { t } = useTranslation();
  const me = useMe(true);
  const isAdmin = !!me.data?.is_system_admin;
  const sections = (SETTINGS_TABS.find((x) => x.key === 'pmo')?.sections ?? []).filter((x) => !x.adminOnly || isAdmin);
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
      <h3 className="font-bold">{t('settings.tab_pmo')}</h3>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {sections.map((x) => (
          <Link key={x.key} to={deepLinkForSectionId(`pmo/${x.key}`)} className="card sui-card-link block space-y-1 p-3 hover:bg-hover" data-testid={`settings-card-pmo-${x.key}`}>
            <span className="text-sm font-bold">{t(`settings.section_pmo_${x.key}`)}</span>
          </Link>
        ))}
      </div>
      <ProjectOrchestrationSettings />
      <PmoAssignmentSettings />
    </div>
  );
}
