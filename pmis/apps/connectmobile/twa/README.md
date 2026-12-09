# Connect Mobile - Android (TWA)

The Trusted Web Activity wrapper of Sham PMIS Connect for the Play Store (item Connect Mobile, migration 9732). The
application id is `app.sham.connect` on both platforms. Publishing itself waits for the store accounts of the owner;
this directory is the build-ready skeleton.

## What is here

- `twa-manifest.json`: the bubblewrap manifest. `host`, `startUrl` and the icon URLs point at the production origin;
  replace `pmis.example.com` with it before the first build (it is the same origin that serves
  `/connect-mobile.webmanifest` and `/.well-known/assetlinks.json`).
- The Gradle skeleton (settings, root and app builds, the launcher activity and the app links filter on `/connect`).
- The launcher icon is not committed: generate it from `pmis/apps/web/public/icons/connect-1024.png`
  (`npx @bubblewrap/cli init --manifest https://<origin>/connect-mobile.webmanifest` does this, or the Android Studio
  asset studio with the 1024 source).

## Linking the app to the site (assetlinks)

`pmis/apps/web/public/.well-known/assetlinks.json` ships with the web app. Its
`sha256_cert_fingerprints` entry is the documented placeholder `00:00:...:00`: replace it with the fingerprint of the
Play signing key when the key exists (`keytool -list -v -keystore connect-mobile.keystore -alias connect-mobile`, or
the Play Console > Setup > App integrity page once Play signing is on). Until the real fingerprint is in place, the
TWA opens with the browser UI shown - expected, not a bug.

## Signing

The keystore is never committed. `CONNECT_STORE_PASSWORD` and `CONNECT_KEY_PASSWORD` come from the environment of the
build machine. The first keystore is made once and kept by the owner:

    keytool -genkeypair -v -keystore connect-mobile.keystore -alias connect-mobile -keyalg RSA -keysize 4096 -validity 10000

## Build

    ./gradlew assembleRelease        # app-release.apk
    ./gradlew bundleRelease          # app-release.aab, what the Play Console takes

The module switch `mobile.features > android_twa` gates the feature on the product side (Settings > Connect > Mobile);
it does not change this build.
