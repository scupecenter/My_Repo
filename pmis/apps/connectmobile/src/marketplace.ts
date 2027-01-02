/**
 * Platform contract (docs/reference/platform-contracts.md): Connect Mobile App Marketplace registration.
 *
 * Two cards, one per platform package file. A dispatched build registers
 * its finished file automatically as a marketplace release (card_key,
 * version, SHA-256 fingerprint, scan record) with the system download link
 * on the first line of the release changelog; a signed build is enabled, an
 * unsigned test build is recorded only. The `mobile.features` switch stays
 * off by default, so nothing downloads until an admin turns the module on.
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
    bundleId: 'app.workspace.connect',
    settingsKey: 'mobile.features',
    nameEn: 'Connect Mobile for Android',
    nameAr: 'كونكت موبايل لأندرويد',
  },
  {
    cardKey: 'mobile:connect-mobile-ios',
    platform: 'ios',
    packageTypes: ['ipa'],
    bundleId: 'app.workspace.connect',
    settingsKey: 'mobile.features',
    nameEn: 'Connect Mobile for iOS',
    nameAr: 'كونكت موبايل لنظام iOS',
  },
];
