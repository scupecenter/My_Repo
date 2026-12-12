# Connect Mobile - store entry preparation (migration 9732, contract 0.15.9732)

Approved 2026-12-10 (owner, via relay): the technical preparation for entering Connect Mobile into the stores: a full
manifest, icons and the one Capacitor native wrapper (Android APK/AAB, iOS IPA, with assetlinks). The actual publishing waits for the store
accounts of the owner and is requested when it is reached. Same door discipline as the other Connect modules: a full
settings section.

## What it is

- **Switch** `mobile.features` {`enabled` (default false), `install_prompt`, `android_capacitor`, `ios_capacitor`
  (default true), `settings` (the full contract)} with the doors `mobile_features`, `mobile_open`, `mobile_features_state` and
  `admin_set_mobile_features` (System Admin or all-regions `admin.settings`, reason + step-up + If-Match, audited
  `mobile_features_update`; the PUT merges). No new table, no grant, no permission key: the switch rides the settings
  table, so the data reset plan is untouched. Routes `GET`/`PUT /settings/connect-mobile-features`.
- **Manifest** `public/connect-mobile.webmanifest` (id `/connect/`, scope `/connect`, start `/connect/chat`,
  shortcuts to Chats and Meetings, categories business/productivity) and the icon set
  `public/icons/connect-{192,512,maskable-512,180,1024}.png` (white chat bubble on the brand teal, generated in-PR).
  `ConnectManifestSync` points the page at it while the switch is on and the location is inside Connect; the original
  field-mode manifest is restored everywhere else (only the first manifest link counts, so the original is parked as
  `alternate manifest` and restored, never duplicated).
- **Capacitor** `apps/web/android/` + `apps/web/ios/` (config `apps/web/capacitor.config.ts`): the one native
  wrapper for both platforms, bundle id `app.sham.connect`, Android App Links filter on `/connect`.
  `public/.well-known/assetlinks.json` carries the documented placeholder fingerprint until the Play signing key
  exists; `apps/web/mobile/README.md` holds the carry proof and says where the real fingerprint goes.

## Decisions taken in the build (approved by relay 2026-12-10)

- Base `main`: the item is independent of the messaging stack and publishing is held anyway; the Connect routes it
  points at activate when the messaging stack lands.
- `app.sham.connect` as the application id on both platforms; the assetlinks fingerprint stays a documented
  placeholder until the signing key exists.
- Capacitor is the one native wrapper for both platforms (owner decision, N-139 decision 1); no second wrapper.
- Placeholder origin `pmis.example.com` for App Links/assetlinks; `apps/web/mobile/README.md` marks the exact spots of the real origin.

## Known follow-ups (not this PR)

- The real Play signing fingerprint and the production origin replace the placeholders when the accounts exist.
- The launcher icon and the iOS asset catalog are generated from `connect-1024.png` on the build machine.
- The merge with the messaging stack keeps one `connect` settings tab (both sides add it; union keeps every section).
