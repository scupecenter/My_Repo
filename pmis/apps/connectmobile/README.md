# Connect Mobile

Connect Mobile is the mobile application (iOS/Android). It is listed,
installed and enabled from the App Marketplace (سوق الإضافات) with one card
per platform package file — Android APK/AAB (`mobile:connect-mobile-android`)
and iOS IPA (`mobile:connect-mobile-ios`), bundle id `app.sham.connect` — and
is governed by the full settings contract in `src/settings.ts`: communication
(chat, channels, voice notes, voice and video calls, meetings), employee
services (tasks, approvals, notifications inbox, calendar, announcements,
documents, search, dashboard, delegations, absence requests, daily plan,
issues, field forms, sites, registers, knowledge, weather), the central
notifications unit topics, external channels off by default, approvals
online-only, push payloads carry IDs only, and an emergency kill switch that
preserves data and pending work. PMO is not part of the mobile application.

This package is the platform-neutral core: the settings contract, the App
Marketplace card registration (`src/marketplace.ts`) and the sync contract
aligned with the existing field queue (`apps/web/src/lib/fieldOutbox.ts`,
`fieldSync.ts`) — ordered groups, idempotency key = client action id,
attention instead of silent drops. The store entry itself (manifest and icons) is prepared behind the
`mobile.features` switch, off by default; publishing happens from the store
accounts. The full contract is stored under `mobile.features.settings` and
every field is editable from the one Settings > Connect > Mobile screen
(reason + step-up + If-Match, audited `mobile_features_update`, System Admin
or all-regions `admin.settings` only).

Capacitor is the one native wrapper for both platforms
(`distribution.wrapper` is locked to `'capacitor'` in the contract). It lives
with the web app it packages (`apps/web/capacitor.config.ts`,
`apps/web/android/`, `apps/web/ios/`, capability wrapper
`apps/web/src/lib/mobile.ts`: camera, geolocation, preferences, push
registration, external links to the system browser), under the same bundle
id and marketplace cards. There is no second wrapper; the carry proof for
everything the retired wrappers held is in `apps/web/mobile/README.md`. The shell, offline briefcase, push and bearer-token scope contracts
are in `src/shell.ts`, `src/offline.ts`, `src/push.ts` and `src/bearer.ts`
(bearer write scope off by default, ADR 0002 item 8).

Next slices, in dependency order: native shell auth/device registration,
offline briefcase on encrypted SQLite, Connect surfaces on the single chosen
server carriers, push (APNs/FCM) server transport, store/MDM distribution.
