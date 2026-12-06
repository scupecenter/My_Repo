# SiteConnect

SiteConnect is the mobile application (iOS/Android). It is listed, installed
and enabled from the App Marketplace (سوق الإضافات), contains the full system
and Connect in full, and is governed by the full settings contract in
`src/settings.ts` (external channels off by default, approvals online-only,
push payloads carry IDs only, emergency kill switch preserves data and
pending work).

This slice is the platform-neutral core: the settings contract and the sync
contract aligned with the existing field queue
(`apps/web/src/lib/fieldOutbox.ts`, `fieldSync.ts`) — ordered groups,
idempotency key = client action id, attention instead of silent drops.

Next slices, in dependency order: marketplace card + owner settings route,
bearer API scope (ADR 0002 item 8, separate scope, same MFA/step-up rules),
React Native shell + auth/device registration, offline briefcase on encrypted
SQLite, Connect surfaces on the single chosen server carriers, push
(APNs/FCM) and realtime transport, store/MDM distribution.
