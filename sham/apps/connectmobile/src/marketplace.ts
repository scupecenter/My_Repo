/**
 * Connect Mobile App Marketplace registration.
 *
 * Two cards, one per platform package file, recorded and enabled by a
 * System Admin through the marketplace release records (card_key, version,
 * fingerprint, compatibility window, security-scan record). The download
 * link of a published package rides the release changelog. Nothing here
 * publishes by itself: a card is inert until an admin records a scanned
 * release and enables it, and the `mobile.features` switch stays off by
 * default.
 */
export interface ConnectMobileMarketplaceCard {
  cardKey: string;
  platform: 'android' | 'ios';
  packageTypes: string[];
  bundleId: string;
  settingsKey: string;
  nameEn: string;
  nameAr: string;
}

export const CONNECT_MOBILE_MARKETPLACE_CARDS: ConnectMobileMarketplaceCard[] = [
  {
    cardKey: 'mobile:connect-mobile-android',
    platform: 'android',
    packageTypes: ['apk', 'aab'],
    bundleId: 'app.sham.connect',
    settingsKey: 'mobile.features',
    nameEn: 'Connect Mobile for Android',
    nameAr: 'كونكت موبايل لأندرويد',
  },
  {
    cardKey: 'mobile:connect-mobile-ios',
    platform: 'ios',
    packageTypes: ['ipa'],
    bundleId: 'app.sham.connect',
    settingsKey: 'mobile.features',
    nameEn: 'Connect Mobile for iOS',
    nameAr: 'كونكت موبايل لنظام iOS',
  },
];
