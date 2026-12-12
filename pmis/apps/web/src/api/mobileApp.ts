import { useMarketplaceReleases, type MarketplaceRelease } from './marketplaceApprovals';

/**
 * The two Connect Mobile native app files as App Marketplace releases.
 * Each app file is one marketplace release record, recorded by a System
 * Admin with `admin_record_marketplace_release` (see `mobile/README.md`
 * for the exact call). The release changelog carries the download link
 * (first line, plain URL); the card key is what identifies the file.
 *
 * - Android app file (APK/AAB): card `mobile:connect-mobile-android`
 * - iOS app file (IPA):         card `mobile:connect-mobile-ios`
 *
 * iOS installs from the App Store; an APK does not work on iPhone.
 */
export const MOBILE_ANDROID_CARD_KEY = 'mobile:connect-mobile-android';
export const MOBILE_IOS_CARD_KEY = 'mobile:connect-mobile-ios';

export type MobileAppFile = 'android' | 'ios';

export function mobileCardKey(file: MobileAppFile): string {
  return file === 'android' ? MOBILE_ANDROID_CARD_KEY : MOBILE_IOS_CARD_KEY;
}

const URL_RE = /https?:\/\/[^\s"'<>]+/;

/** The download link for a release, taken from the first URL in its
 *  English changelog (the release record carries the link). */
export function downloadUrl(release: MarketplaceRelease | undefined): string | null {
  if (!release) return null;
  const text = release.changelog_en ?? '';
  const m = URL_RE.exec(text);
  return m ? m[0] : null;
}

export type MobileAppReleases = {
  android?: MarketplaceRelease;
  ios?: MarketplaceRelease;
};

/** The two app files' marketplace releases (undefined until a System
 *  Admin records a release for that file). */
export function useMobileAppReleases(): MobileAppReleases {
  const q = useMarketplaceReleases();
  const list = q.data ?? [];
  const byKey = (key: string) =>
    list.find((r) => r.card_key === key && r.enabled !== false);
  return { android: byKey(MOBILE_ANDROID_CARD_KEY), ios: byKey(MOBILE_IOS_CARD_KEY) };
}
