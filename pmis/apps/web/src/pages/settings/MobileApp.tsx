import { useTranslation } from 'react-i18next';
import { NavLink } from 'react-router-dom';
import { downloadUrl, useMobileAppReleases, type MobileAppFile } from '@/api/mobileApp';

/**
 * Settings > Screens > Mobile app. The two Sham PMIS native app files
 * (Android APK/AAB and iOS IPA) as App Marketplace releases, with their
 * download links. A release is recorded by a System Admin (Marketplace
 * approvals); until then the file shows as not published yet.
 *
 * iOS installs from the App Store; an APK does not work on iPhone.
 */
export function MobileApp() {
  const { t } = useTranslation();
  const releases = useMobileAppReleases();
  return (
    <div className="card p-4">
      <h2 className="text-lg font-bold">{t('settings.mobile_app_title')}</h2>
      <p className="mt-1 text-sm text-mute">{t('settings.mobile_app_intro')}</p>
      <p className="mt-1 text-sm text-mute">{t('settings.mobile_app_note')}</p>
      <div className="mt-4 grid gap-3 md:grid-cols-2">
        <AppFileCard file="android" />
        <AppFileCard file="ios" />
      </div>
      <p className="mt-4 text-sm">
        <NavLink to="/admin/settings/screens/marketplace-approvals" className="hover:underline">
          {t('settings.mobile_app_open_marketplace')}
        </NavLink>
      </p>
    </div>
  );
}

function AppFileCard({ file }: { file: MobileAppFile }) {
  const { t } = useTranslation();
  const releases = useMobileAppReleases();
  const release = file === 'android' ? releases.android : releases.ios;
  const url = downloadUrl(release);
  const title = t(file === 'android' ? 'settings.mobile_app_android' : 'settings.mobile_app_ios');
  return (
    <div className="card p-4" data-testid={`mobile-app-${file}`}>
      <h3 className="font-bold">{title}</h3>
      {release ? (
        <>
          <p className="mt-1 text-sm">
            {t('settings.mobile_app_version')}: {release.version}
          </p>
          <p className="mt-1 text-sm">
            {t('settings.mobile_app_status')}: {release.status}
          </p>
          {url ? (
            <a className="btn btn-accent mt-3 inline-block" href={url} target="_blank" rel="noreferrer">
              {file === 'ios' ? t('settings.mobile_app_appstore') : t('settings.mobile_app_download')}
            </a>
          ) : (
            <p className="mt-3 text-sm text-mute">{t('settings.mobile_app_not_published')}</p>
          )}
        </>
      ) : (
        <p className="mt-1 text-sm text-mute">{t('settings.mobile_app_not_published')}</p>
      )}
    </div>
  );
}
