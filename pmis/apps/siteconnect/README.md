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

Slices 2-4 (this branch, on top of slice 1): the shell contract
(`src/shell.ts` - session states, device registration with the
maxDevicesPerUser cap, biometric/PIN unlock, idle lock, kill-switch routing),
the offline briefcase contract (`src/offline.ts` - encrypted-SQLite-ready
store rules: horizon eviction, attachment policy, size budget, Wi-Fi-only
sync, kill switch preserves data) and the push/realtime contract
(`src/push.ts` - IDs-only payloads, quiet hours, realtime with push fallback).
The `npm test` script now globs the compiled test files so every test file
runs.

The bearer write scope (EXC-3645-BEARER-WRITE, ADR 0002 item 8) is in
`src/bearer.ts`: the separate `siteconnect.write` scope, least privilege
(the offline briefcase sync and the push registration writes only), OFF by
default (`settings.bearer.writeScopeEnabled`), the same enable/kill-switch
gates, every allowed write and every refusal audited, and a bearer token
never satisfies a step-up.

The calls slice (`src/calls.ts`): voice, video and group calls on the phone
surface, consuming the Connect call endpoints of migration 8064 (contract
0.15.8064, `CALL_ENDPOINTS` - one list, no second copy). Calls are
online-only like approvals: the briefcase never stores a call, a room name or
a token; the token is fetched per join, held in memory only, honours the
server TTL. The gates are the app's own (enabled, kill switch,
`connect.callsEnabled`); the server re-checks membership and its own
`calls.features` on every start and every token. An incoming-call
notification follows the IDs-only push rule and deep-links
`connect/calls/:id`.

Remaining slices, in dependency order: marketplace card + owner settings
route, the React Native shell itself on these contracts, Connect surfaces on
the single chosen server carriers, store/MDM distribution.
