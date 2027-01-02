import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CONNECT_MOBILE_MARKETPLACE_CARDS } from './marketplace.js';

/** Platform contract (docs/reference/platform-contracts.md): one App Marketplace card
 * per platform package file, consumed by the build registration flow and the shell. */
test('marketplace cards: exactly one card per platform with unique keys', () => {
  assert.equal(CONNECT_MOBILE_MARKETPLACE_CARDS.length, 2);
  assert.deepEqual(
    CONNECT_MOBILE_MARKETPLACE_CARDS.map((c) => c.platform).sort(),
    ['android', 'ios'],
  );
  const keys = CONNECT_MOBILE_MARKETPLACE_CARDS.map((c) => c.cardKey);
  assert.equal(new Set(keys).size, keys.length);
});

test('marketplace cards: package types, bundle id and settings gate', () => {
  const android = CONNECT_MOBILE_MARKETPLACE_CARDS.find((c) => c.platform === 'android')!;
  const ios = CONNECT_MOBILE_MARKETPLACE_CARDS.find((c) => c.platform === 'ios')!;
  assert.equal(android.cardKey, 'mobile:connect-mobile-android');
  assert.deepEqual(android.packageTypes, ['apk', 'aab']);
  assert.equal(ios.cardKey, 'mobile:connect-mobile-ios');
  assert.deepEqual(ios.packageTypes, ['ipa']);
  for (const card of CONNECT_MOBILE_MARKETPLACE_CARDS) {
    assert.equal(card.bundleId, 'app.workspace.connect');
    assert.equal(card.settingsKey, 'mobile.features');
    assert.ok(card.nameEn.length > 3);
    assert.match(card.nameAr, /[\u0600-\u06FF]/);
  }
});
