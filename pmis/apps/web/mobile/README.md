# Connect Mobile mobile apps (Capacitor)

The web app in this directory is packaged as-is with [Capacitor](https://capacitorjs.com/)
into two real native apps from one codebase (no rewrite):

- **Android app file — APK / AAB** (`android/`, bundle id `app.sham.connect`)
- **iOS app file — IPA** (`ios/`, bundle id `app.sham.connect`)

Both app files are listed in the in-system App Marketplace (Settings >
Screens > Mobile app) once a System Admin records their releases. iOS
installs from the App Store; an APK does not work on iPhone.

## Build

```sh
npm install
npm run mobile:build   # vite build + cap sync (copies web assets + plugins)
```

Then open the native project:

- Android: `npm run mobile:android` (Android Studio), or
  `cd android && ./gradlew assembleRelease` for the APK /
  `./gradlew bundleRelease` for the AAB.
- iOS: `npm run mobile:ios` (Xcode, macOS only). Archive and distribute
  through App Store Connect; an Apple Developer account is required.

The APK/AAB and IPA are produced by the build environment (Android SDK /
Xcode / Apple Developer account); they are not committed to the repo.

## Publish in the App Marketplace

A System Admin records one release per app file with
`admin_record_marketplace_release`. The release changelog carries the
download link (first line, plain URL); the Mobile app settings page shows
the download button from it.

Android (APK direct download):

```sql
select admin_record_marketplace_release(
  'mobile:connect-mobile-android', '1.0.0', '<fingerprint>',
  '<compat-min>', '<compat-max>',
  'https://<download-host>/connect-mobile-1.0.0.apk
Android app (APK). Install the APK directly on Android.',
  'https://<download-host>/connect-mobile-1.0.0.apk
تطبيق أندرويد (APK). ثبّت ملف APK مباشرة على أندرويد.',
  '<scan-status>');
```

iOS (App Store link):

```sql
select admin_record_marketplace_release(
  'mobile:connect-mobile-ios', '1.0.0', '<fingerprint>',
  '<compat-min>', '<compat-max>',
  'https://apps.apple.com/<store-link>
iOS app (IPA). Install from the App Store.',
  'https://apps.apple.com/<store-link>
تطبيق آيفون (IPA). ثبّت من متجر التطبيقات.',
  '<scan-status>');
```

Replace `<...>` with the real values of the published build. The card keys
are `mobile:connect-mobile-android` and `mobile:connect-mobile-ios`
(`src/api/mobileApp.ts`).

## Native capabilities

The wrapper in `src/lib/mobile.ts` exposes the native capabilities the
PWA lacks, with a web fallback (every native-only capability reports
`supported: false` on the web, so the web app is unchanged):

- Offline storage — `@capacitor/preferences` (`storeValue` / `readValue`).
- Push notifications — `@capacitor/push-notifications` (`registerPush`,
  native only; the web keeps the existing Web Push / VAPID flow).
- Camera — `@capacitor/camera` (`takePhoto`, in-app camera; this is the
  camera the `qc.require_in_app_camera` switch (MB-04) requires).
- GPS / geolocation — `@capacitor/geolocation` (`getLocation`, for the
  photo geofence, MB-03).

Built on the FT-33 contracts (PR #3645): `src/shell.ts`,
`src/offline.ts`, `src/push.ts` describe the same capabilities at the
settings level; `src/lib/mobile.ts` is the Capacitor implementation.

## Before the first store submission

- Confirm the bundle id `app.sham.connect` when registering the apps in
  Google Play / App Store Connect (it is the proposed id, not yet
  registered).
- Android push needs Firebase: add `android/app/google-services.json`
  (FCM). Without it, push notifications do not work on Android; the
  build still succeeds and logs the missing file.
- iOS push needs the Apple Push Notification service (APNs) key in
  App Store Connect.
- Replace the placeholder launcher icon / splash only if the brand
  assets change; they are generated from `public/icons/icon-512.png`.

## Decisions recorded (N-139)

- Decision 1 (approach): **Capacitor** — the PWA grows into native apps;
  no rewrite, one codebase, two native apps.
- Decision 6 (distribution): **public stores + direct APK + App
  Marketplace** — Android APK direct download, iOS via the App Store,
  both listed in the in-system App Marketplace.

Decisions 2–5, 7, 8 (scope, auth / `bearerAuth`, push events,
HSE / clock-in, `qc.require_in_app_camera` enforcement, offline scope)
remain open and are **not** changed by this setup: no `bearerAuth`
enablement, no `qc.require_in_app_camera` flip, no push-event changes,
no HSE / clock-in scope change.

## One wrapper: carry proof

Capacitor is the only native wrapper. Everything the retired Android TWA and
iOS WKWebView shell held is carried here; nothing was dropped silently:

| Retired wrapper item | Carried in Capacitor |
| --- | --- |
| Bundle/application id `app.sham.connect`, Android APK/AAB + iOS IPA, marketplace cards `mobile:connect-mobile-android` / `mobile:connect-mobile-ios` | `capacitor.config.ts`, `android/app/build.gradle`, `ios/`, settings contract `distribution` |
| Start path `/connect/chat`, standalone portrait, theme `#12545c`, icons from `connect-1024.png` | Bundled web app + `public/connect-mobile.webmanifest` (same start/scope/icons/theme); native splash/launcher generated from the same source |
| Android App Links `https://<host>/connect` (autoVerify) + `assetlinks.json` placeholder fingerprint | `android/app/src/main/AndroidManifest.xml` intent-filter + `asset_statements` string; `public/.well-known/assetlinks.json` kept — replace host and `sha256_cert_fingerprints` placeholder with the production origin and Play signing fingerprint (`keytool -list -v -keystore connect-mobile.keystore -alias connect-mobile`, or Play Console > Setup > App integrity) |
| Release signing from environment (`CONNECT_STORE_PASSWORD` / `CONNECT_KEY_PASSWORD`, keystore never committed, alias `connect-mobile`) | `android/app/build.gradle` signing config reads `CONNECT_KEYSTORE_PATH`, `CONNECT_STORE_PASSWORD`, `CONNECT_KEY_PASSWORD`, `CONNECT_KEY_ALIAS` (default `connect-mobile`); unsigned when unset. First keystore, made once and kept by the owner: `keytool -genkeypair -v -keystore connect-mobile.keystore -alias connect-mobile -keyalg RSA -keysize 4096 -validity 10000` |
| `allowBackup=false` | `android/app/src/main/AndroidManifest.xml` |
| Notifications enabled | `@capacitor/push-notifications` + `POST_NOTIFICATIONS` permission + `registerPush()` |
| iOS: links outside the origin open in the system browser | `openExternalLink()` in `src/lib/mobile.ts` |
| iOS: camera/location/photo usage descriptions, portrait + landscape, arm64 | `ios/App/App/Info.plist` (superset: usage strings included) |
| iOS: `DEVELOPMENT_TEAM`, App Store review demo account | Set the team in Xcode when the Apple developer account exists; give the same demo sign-in credentials in the App Store review notes |
| Settings gates `android_twa` / `ios_wrapper` | Renamed `android_capacitor` / `ios_capacitor` in `mobile.features` and `distribution.androidCapacitor` / `iosCapacitor` in the contract; a value stored under a retired key still reads through in `mobile_features()` |

The settings contract, marketplace cards and sync/push/bearer rules stay in
`apps/connectmobile/src/`; the full contract is editable from the one
Settings > Connect > Mobile screen and stored under `mobile.features.settings`.
