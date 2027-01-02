# Connect Mobile mobile apps (Capacitor)

The web app in this directory is packaged as-is with [Capacitor](https://capacitorjs.com/)
into two real native apps from one codebase (no rewrite):

- **Android app file — APK / AAB** (`android/`, bundle id `app.workspace.connect`)
- **iOS app file — IPA** (`ios/`, bundle id `app.workspace.connect`)

Both app files are distributed only as downloadable files from the
in-system App Marketplace. The admin enters the notification files/keys
and the signing material once in Settings > Connect > Mobile and presses
Build: the runner exchanges the one-time build token plus its GitHub OIDC
identity for the sealed inventory (`mobile/build_exchange.py`), builds
Gradle (Android) / Xcode (iOS) signed with that material, and registers
the finished file back into the Marketplace, which serves the download.
An APK does not work on iPhone; an unsigned IPA is only the test build
produced when iOS signing is off or no build token is present.

## Build

```sh
npm install
npm run mobile:build   # vite build + cap sync (copies web assets + plugins)
```

Then open the native project:

- Android: `npm run mobile:android` (Android Studio), or
  `cd android && ./gradlew assembleRelease` for the APK /
  `./gradlew bundleRelease` for the AAB.
- iOS: `npm run mobile:ios` (Xcode, macOS only). CI archives/exports a
  signed IPA when the certificate + provisioning profile are entered in
  settings; otherwise it produces the unsigned test IPA.

The APK/AAB and IPA are produced by the build environment (Android SDK /
Xcode); they are not committed to the repo.

## Publish in the App Marketplace (settings only, no coding)

A System Admin does everything from Settings > Connect > Mobile:

1. Enter the push material (APNs/FCM keys, `google-services.json`), the
   Android signing key (generate in the system or import a PKCS#12
   keystore once) and/or the iOS certificate (.p12) + provisioning
   profile + team, the version, and the build repository/token/server
   address. Secrets are sealed, write-only, never shown again.
2. Turn the switches on (push, signing, release build) and press
   **Build** for Android or iOS. Test the connection and send a test
   push from the same screen first.
3. The workflow builds signed with exactly that material and registers
   the file in the App Marketplace automatically; a signed release is
   enabled there and served by
   `GET /connect-mobile/app-releases/:platform/download` to signed-in
   users. No hosting, no manual release record, no store account.

Signing identities from company IT are entered the same way when they
exist; they never block completing the system. There is no external-store
publishing step anywhere: the built file is distributed only from the
system's own App Marketplace (an iOS store-distribution profile is
refused at build time; enter an enterprise or ad-hoc profile).

White-label identity is settings-only too: Settings > Connect > Mobile >
Branding (off by default) carries the app display/short names in Arabic
and English, the primary/accent/background/splash/icon-background
colours and the status-bar style, and Distribution carries the bundle
id. The next Build stamps them into the native files
(`mobile/apply_branding.py`, run by both workflows after `cap sync`:
launcher name Arabic/English, theme/icon/splash colours, bundle id on
both platforms); the in-app logo/font/theme stays the client branding of
Settings > Client Setup. The finished file's install link and QR code
are on the same settings screen, under the release cards.

## Native capabilities

The wrapper in `src/lib/mobile.ts` exposes the native capabilities the
PWA lacks, with a web fallback (every native-only capability reports
`supported: false` on the web, so the web app is unchanged):

- Offline storage — encrypted SQLite (SQLCipher) per user for the field
  queue/briefcase (`src/lib/mobileSqliteStore.ts`, records additionally
  sealed AES-256-GCM under the per-user device key, wiped on sign-out);
  `@capacitor/preferences` (`storeValue` / `readValue`) for small values.
- Push notifications — `@capacitor/push-notifications` (`registerPush`,
  native only; the web keeps the existing Web Push / VAPID flow).
- Camera — `@capacitor/camera` (`takePhoto`, in-app camera; this is the
  camera the `qc.require_in_app_camera` switch (MB-04) requires).
- GPS / geolocation — `@capacitor/geolocation` (`getLocation`, for the
  photo geofence, MB-03).

Built on the FT-33 contracts (PR #3645): `src/shell.ts`,
`src/offline.ts`, `src/push.ts` describe the same capabilities at the
settings level; `src/lib/mobile.ts` is the Capacitor implementation.

## Before the first Marketplace release

- Confirm the bundle id `app.workspace.connect` for the two Marketplace cards.
- Android push needs Firebase: enter `google-services.json` and the FCM
  service-account key in Settings > Connect > Mobile; the build receives
  the file from the sealed inventory. Without it, push stays off and the
  build logs that.
- iOS push needs the Apple Push Notification service (APNs) key entered
  in the same screen.
- Replace the placeholder launcher icon / splash only if the brand
  assets change; they are generated from `public/icons/icon-512.png`.

## Decisions recorded (N-139)

- Decision 1 (approach): **Capacitor** — the PWA grows into native apps;
  no rewrite, one codebase, two native apps.
- Decision 6 (distribution): **downloadable file only from the system's
  own App Marketplace** — Android APK/AAB and the iOS IPA are listed
  there as downloadable files, nowhere else.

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
| Bundle/application id `app.workspace.connect`, Android APK/AAB + iOS IPA, marketplace cards `mobile:connect-mobile-android` / `mobile:connect-mobile-ios` | `capacitor.config.ts`, `android/app/build.gradle`, `ios/`, settings contract `distribution` |
| Start path `/connect/chat`, standalone portrait, theme `#12545c`, icons from `connect-1024.png` | Bundled web app + `public/connect-mobile.webmanifest` (same start/scope/icons/theme); native splash/launcher generated from the same source |
| Android App Links `https://<host>/connect` (autoVerify) + `assetlinks.json` placeholder fingerprint | `android/app/src/main/AndroidManifest.xml` intent-filter + `asset_statements` string; `public/.well-known/assetlinks.json` kept — replace host and `sha256_cert_fingerprints` placeholder with the production origin and the Android release signing fingerprint (`keytool -list -v -keystore connect-mobile.keystore -alias connect-mobile`) |
| Release signing from environment (`CONNECT_STORE_PASSWORD` / `CONNECT_KEY_PASSWORD`, keystore never committed, alias `connect-mobile`) | `android/app/build.gradle` signing config reads `CONNECT_KEYSTORE_PATH`, `CONNECT_STORE_PASSWORD`, `CONNECT_KEY_PASSWORD`, `CONNECT_KEY_ALIAS` (default `connect-mobile`); unsigned when unset. First keystore, made once and kept by the owner: `keytool -genkeypair -v -keystore connect-mobile.keystore -alias connect-mobile -keyalg RSA -keysize 4096 -validity 10000` |
| `allowBackup=false` | `android/app/src/main/AndroidManifest.xml` |
| Notifications enabled | `@capacitor/push-notifications` + `POST_NOTIFICATIONS` permission + `registerPush()` |
| iOS: links outside the origin open in the system browser | `openExternalLink()` in `src/lib/mobile.ts` |
| iOS: camera/location/photo usage descriptions, portrait + landscape, arm64 | `ios/App/App/Info.plist` (superset: usage strings included) |
| Settings gates `android_twa` / `ios_wrapper` | Renamed `android_capacitor` / `ios_capacitor` in `mobile.features` and `distribution.androidCapacitor` / `iosCapacitor` in the contract; a value stored under a retired key still reads through in `mobile_features()` |

The settings contract, marketplace cards and sync/push/bearer rules stay in
`apps/connectmobile/src/`; the full contract is editable from the one
Settings > Connect > Mobile screen and stored under `mobile.features.settings`.

## Production server address and push placeholders

The native app is bundled, so it cannot guess the production server. The
admin sets it without coding, in order of precedence: (1) build time — the
`CONNECT_SERVER_URL` repository variable (or the `server_url` workflow
input) becomes `VITE_API_BASE_URL=<origin>/api/v1` in both mobile
workflows; (2) runtime — an on-device https override stored locally
(`setRuntimeServerUrl`), allowed only when the `server.runtimeOverrideEnabled`
setting is on; (3) same-origin `/api/v1` for the web. The admin records the
origin in Settings > Connect > Mobile > Server (`server.productionUrl`,
https only, empty by default).

Push placeholders are off by default: Android FCM activates when the admin
seals `CONNECT_GOOGLE_SERVICES_JSON_BASE64` (the workflow writes
`google-services.json`, the Gradle plugin already applies conditionally)
and enables `notifications.fcmEnabled` with the project id and FCM key;
iOS APNs carries `App.entitlements` (`aps-environment`) and the
`remote-notification` background mode, and activates with the APNs
key and `notifications.apnsEnabled`.
