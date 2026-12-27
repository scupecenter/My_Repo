import { useQuery } from '@tanstack/react-query';
import { API_BASE, api } from './client';
const stripTrailingSlashes = (s: string): string => { let e = s.length; while (e > 0 && s[e - 1] === '/') e -= 1; return s.slice(0, e); };

/**
 * The two Connect Mobile native app files as App Marketplace releases.
 * A dispatched build registers itself: the finished signed file is stored
 * in the system and recorded automatically as an enabled release with its
 * SHA-256 fingerprint and the system download link on the first line of the
 * release changelog — no hosting and no manual release record. The admin
 * only turns Connect Mobile on in Settings > Connect > Mobile.
 *
 * - Android app file (APK/AAB): card `mobile:connect-mobile-android`
 * - iOS app file (IPA):         card `mobile:connect-mobile-ios`
 *
 * The iOS IPA is the unsigned build file; an APK does not work on iPhone.
 * Both files are downloadable only from the system's own App Marketplace.
 * Every signed-in user reads the enabled releases from
 * GET /connect-mobile/app-releases (admins also preview them before the
 * module switch is on); only enabled, scan-passed releases are returned.
 */
const MOBILE_ANDROID_CARD_KEY = 'mobile:connect-mobile-android';
const MOBILE_IOS_CARD_KEY = 'mobile:connect-mobile-ios';

export type MobileAppFile = 'android' | 'ios';

export interface MobileAppRelease {
  card_key: string;
  version: string;
  fingerprint: string | null;
  changelog_en: string | null;
  changelog_ar: string | null;
  scan_status: string;
  enabled: boolean;
}

const URL_RE = /https?:\/\/[^\s"'<>]+/;

/** The download link for a release, taken from the first URL in its
 *  English changelog (the release record carries the link). */
export function downloadUrl(release: MobileAppRelease | undefined): string | null {
  if (!release) return null;
  const m = URL_RE.exec(release.changelog_en ?? '');
  return m ? m[0] : null;
}

/** The absolute install link for one platform file: the system's own App
 * Marketplace download door (signed-in users only, enabled scan-passed
 * release). This is what the settings QR code encodes, so a phone scan
 * lands on the file itself — never an external store. */
export function mobileInstallUrl(file: MobileAppFile, origin = window.location.origin): string {
  const base = API_BASE.startsWith('http') ? stripTrailingSlashes(API_BASE) : `${origin}${API_BASE}`;
  return `${base}/connect-mobile/app-releases/${file}/download`;
}

export type MobileAppReleases = {
  android?: MobileAppRelease;
  ios?: MobileAppRelease;
};

/** The two app files' enabled marketplace releases (undefined until a
 *  System Admin records and enables a release for that file). */
export function useMobileAppReleases(): MobileAppReleases {
  const q = useQuery({
    queryKey: ['connect-mobile-app-releases'],
    retry: false,
    queryFn: () => api.get<{ items: MobileAppRelease[] }>('/connect-mobile/app-releases'),
  });
  const list = q.data?.items ?? [];
  const byKey = (key: string) => list.find((r) => r.card_key === key && r.enabled !== false);
  return { android: byKey(MOBILE_ANDROID_CARD_KEY), ios: byKey(MOBILE_IOS_CARD_KEY) };
}
