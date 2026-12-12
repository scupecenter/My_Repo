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
attention instead of silent drops. The store entry itself (manifest, icons,
the Android TWA wrapper in `twa/` and the iOS shell in `ios/`) is prepared
behind the `mobile.features` switch, off by default; publishing happens from
the store accounts.

Next slices, in dependency order: bearer scope (ADR 0002 item 8, separate
scope, same MFA/step-up rules), native shell auth/device registration,
offline briefcase on encrypted SQLite, Connect surfaces on the single chosen
server carriers, push (APNs/FCM) and realtime transport, store/MDM
distribution.
