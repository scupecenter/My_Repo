# Connect Mobile

Connect Mobile is the mobile application (iOS/Android). It is listed,
installed and enabled from the App Marketplace with one card
per platform package file — Android APK/AAB (`mobile:connect-mobile-android`)
and iOS IPA (`mobile:connect-mobile-ios`), bundle id `app.workspace.connect` — and
is governed by the full settings contract in `src/settings.ts`: role-aware companion interfaces (field / contractor / reviewer / executive, each off until enabled, with tab order, start route, executive pulse, geofence QC and offline switches; the interface is chosen automatically from role and permissions, never by a manual picker), communication
(chat, channels, voice notes, voice and video calls, meetings), employee
services (tasks, approvals, notifications inbox, calendar, announcements,
documents, search, dashboard, delegations, absence requests, daily plan,
issues, field forms, sites, registers, knowledge, weather), GPS
clock-in/clock-out attendance (below), the central
notifications unit topics, external channels off by default, approvals
online-only, push payloads carry IDs only, and an emergency kill switch that
preserves data and pending work. PMO is not part of the mobile application.

This package is the platform-neutral core: the settings contract, the App
Marketplace card registration (`src/marketplace.ts`) and the sync contract
aligned with the existing field queue (`apps/web/src/lib/fieldOutbox.ts`,
`fieldSync.ts`) — ordered groups, idempotency key = client action id,
attention instead of silent drops. The manifest and icons sit behind the
`mobile.features` switch, off by default; the app files are distributed
only as downloadable files from the system's own App Marketplace (no external store). White-label native identity (branding section: display/short names Arabic + English, primary/accent/background/splash/icon-background colours, status-bar style, off by default) plus distribution.bundleId are stamped into the built files by the runner (apps/web/mobile/apply_branding.py); the in-app logo/font/theme stays Settings > Client Setup client branding. The full contract is stored under `mobile.features.settings` and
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

GPS clock-in / clock-out (`src/attendance.ts`, settings section
`attendance`, OFF by default, off-site clocking off by default): the mobile
surface of the one attendance engine — clock in/out at a site inside its
geofence radius (default 50 m, per-site override) with a GPS accuracy
threshold (default 100 m; clock-out is never trapped), or elsewhere with a
reason and the admin approval flow. The server `attendance.config` is the
authority for radius/accuracy/approval and re-checks every punch
(`POST /me/attendance/clock-in|clock-out`); punches queue offline and sync in
order (idempotency key = client action id, approvals stay online-only),
notifications go through the central notifications unit (`approval_due` to
approvers, `system` to the person), every punch/decision/adjustment is
audited, reports read under `attendance.read` and settings/decisions under
`admin.settings`, labels in Arabic and English. Punch events only, no
continuous tracking.

The native shell registers its device for push, the offline queue and
briefcase live on per-user encrypted SQLite (SQLCipher, records sealed
AES-256-GCM under the device key) in the Android/iOS apps, push (APNs/FCM)
runs over the central notifications unit, and both app files are built
from the settings inventory and distributed only from the App Marketplace.

The server side (migration 9732, contract 0.15.9732) is implemented in the
API: the device token registry (`POST /connect-mobile/push/register`,
`POST /connect-mobile/push/unregister`, `GET /connect-mobile/devices`), the
APNs/FCM sender over the central notifications unit with IDs-only payloads
and quiet-hours holding, admin-entered provider keys sealed with AES-256-GCM
(`GET`/`PUT /settings/connect-mobile-push-keys`, write-only, off by default
at every switch), and the offline sync ledger
(`POST /connect-mobile/sync/actions`, idempotent, approvals online-only).
The encrypted offline store is `src/offline-store.ts`: AES-256-GCM sealed
briefcase entries and queued actions over a shell-supplied key/value backend,
the device key in the platform keystore, no plaintext fallback.

Android release signing and version governance live in the `release`
section of the settings contract (off by default): Android keystore
alias/fingerprint and the signing-key generation/import state (the key is
generated in the system or an existing PKCS#12 keystore is imported once,
stored sealed on the server and reused for every build); version name/code,
update check/prompt and release notes (Arabic/English); and marketplace
card states (built/test). The iOS certificate (.p12) and provisioning profile are entered the same
way and the iOS workflow archives/exports a signed IPA with them.
Secret material is never returned by settings or committed: pressing
Build dispatches the workflow with a one-time token, the runner exchanges
it plus its GitHub OIDC identity for the sealed inventory
(google-services.json, keystore, iOS certificate/profile, version), and
registers the finished file back into the system's own App Marketplace,
the only distribution channel. Test builds without a build token fall
back to CI secrets or debug/unsigned files, clearly logged as such.

Safe performance inside the mobile app is contracted in `src/perf.ts`
(settings, request coordinator, debounce, fixed skeleton geometry,
image-variant/lazy policy, connection classification, warn-first timing
budget, slow-network simulation) and wired into the Capacitor surfaces
through `apps/web/src/lib/mobilePerf.ts`; see
`docs/spec/connect-mobile-performance.md`. There is no general cache, no
optimistic update and no streaming: identical concurrent work shares one
in-flight request and is forgotten when it settles.
