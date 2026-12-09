# N-139: native mobile app, spec and decision options

Status (checked against main 2026-12-09): 5 of 14 points executed, 9 open.

## Open points (checked 2026-12-09 against main 554222c87aaa)

1. Owner decision 1: option A, B or C. Missing: no recorded owner decision; docs/plans/2026-12-05-n139-native-mobile-app-plan.md says the plan starts only after decisions 1 to 8
2. Owner decision 2: scope of the app. Missing: not recorded
3. Owner decision 3: enable bearerAuth for a public client or keep session BFF only. Missing: not recorded; bearerAuth stays declared but not enabled
4. Owner decision 4: push notifications events and channel. Missing: not recorded
5. Owner decision 5: HSE incidents and clock-in stay deferred to the app or move to web. Missing: not recorded
6. Owner decision 6: distribution for a native app. Missing: not recorded
7. Owner decision 7: when qc.require_in_app_camera may be turned ON. Missing: not recorded; switch stays OFF by default
8. Owner decision 8: offline scope beyond the three field actions. Missing: not recorded
9. The app build itself (held). Missing: held by design (HOLD-MOBILE-APP); docs/STATUS.md row N-139 reads In progress


Status: spec and plan only. Docs only; no code, no migration, no table, no permission or setting change. The build of the app itself stays held (HOLD-MOBILE-APP, end-deferred). Gap study feature 14 of 15, row N-139.

## Problem

The gap study asks for a mobile app. Today there is no recorded decision on what "the mobile app" is: a grown version of the field PWA that already runs, a separate native app, or a staged path from one to the other. The pieces built for the app (photo stamp, geofence, camera signature) are landing in the API without the decision they serve. This spec records what exists, the options, and the decisions the owner must make before anything is built.

## What exists today (already covered)

- **Field PWA (migration 0411, contract 0.15.340).** `Field.tsx` with `lib/fieldOutbox.ts` and `lib/fieldSync.ts`: a site team reads its tasks and a site's snags, takes a fix photo and submits the fix, all queued on the device and synced when a connection returns. Reads are cached on the device for the hours of the setting. Off by default (`ui.features` section `field_pwa`: cache hours, queue size, largest queued photo, retry interval). Approving or rejecting a snag stays with L2 and is never offline.
- **A mobile-usable web app.** DS-2 mobile shell (#938, one-row header, bottom-sheet filters), tables as card lists on phones (#999, #2397, #2398 and the responsive-table stack), 44 px touch targets (#2410), mobile tab-bar-safe bars (#2390), RTL and contrast guards (#2413).
- **The camera evidence chain in the API, built for the app ahead of it.** MB-02 (#2931): the nine photo stamp fields stored in `snag_photos.stamp_meta`. MB-03 (#2889): the geofence result of a snag photo written at upload (distance, inside/outside/no_gps, the radius in force; setting `qc.geofence_radius_m`, default 300 m). MB-04 (#2894): camera signature for proof photos and the `qc.require_in_app_camera` switch (migration 8034, #2933): OFF by default (false), and only while it is ON does the upload refuse a camera-slot photo not taken with the in-app camera.
- **Auth design for the app.** ADR 0002 item 8: the app will use public-client sign-in as a public client with bearer access tokens on a separate API scope; the contract already declares the `bearerAuth` scheme, not enabled.
- **Storage and photo rules designed for the app.** ADR 0008 item 7: EXIF checks, thumbnails with GPS removed, the original kept as evidence, the geofence as a reviewer flag and never a rejection except camera-only proof slots while that switch is on (it is off by default).
- **Product scope already decided.** System overview: the mobile app is "later, designed for now"; HSE incidents and clock-in are deferred to mobile; team capacity and certificates are dropped.

## Options

**A. Grow the field PWA into the app.** Add installability (manifest, service worker), push, and the deferred scopes (HSE, clock-in) to what already runs. Cheapest path; one codebase; offline rules already written. Limits: no store presence, weaker background sync and camera integration than native, push on iOS is limited.

**B. A separate native app.** public-client sign-in public client per ADR 0002 item 8, the `bearerAuth` scope enabled, native camera for the MB-04 signature, background upload of the outbox. Highest cost: a second codebase, a release channel, device management; hosting is on-premises, so store distribution needs its own answer.

**C. Staged: PWA now, native later only if a recorded need forces it.** The MB-02/03/04 chain and the field PWA are already built for this path; `qc.require_in_app_camera` stays OFF (false) until the app is live. Risk: the flip to camera-only enforcement waits on the native app, so proof-photo strictness waits too.

## Decisions needed (owner)

1. A, B or C above.
2. Scope of the app: field work only (tasks, snags, photos), or more of the product.
3. Auth: enable the `bearerAuth` API scope for a public client, or keep the session backend-for-frontend only.
4. Push notifications: which events, if any (task assigned, approval waiting), and the channel.
5. Do HSE incidents and clock-in stay deferred to the app, or move to the web.
6. Distribution for a native app: internal sideload or device management, or the public stores.
7. When `qc.require_in_app_camera` (migration 8034, #2933) may be turned ON (MB-04 enforcement depends on the app existing).
8. Offline scope beyond the field mode's current three actions.

## Not done

No app build (held). No code, migration, table, permission or setting change in this PR. The MB-02/03/04 PRs are separate and unchanged.

## Tests

None: docs only. The check is the neutral-docs gate.


## Done (verified 2026-12-09)

| # | point | evidence |
|---|---|---|
| 1 | Existing: field PWA (migration 0411, offline outbox, sync, ui.features field_pwa) | 0411_field_pwa; lib/fieldOutbox.ts, lib/fieldSync.ts with tests; manifest.webmanifest and sw.js in apps/web/public |
| 2 | Existing: mobile-usable web app (mobile shell, card lists, 44 px targets, RTL guards) | BottomTabBar, tableScrollWrap and responsive tests on main (see field-first and scroll-wrap files) |
| 3 | Existing: camera evidence chain (stamp meta, geofence result, camera signature, qc.require_in_app_camera switch off by default) | snags.service.ts geofence_result and require_in_app_camera; migration 8034_require_in_app_camera; snag_photos.stamp_meta column in 0001_init |
| 4 | Existing: auth design (public-client sign-in public client, bearerAuth declared, not enabled) in ADR 0002 | docs/adr/0002-authentication.md; openapi bearerAuth scheme at line 28334 |
| 5 | Existing: storage and photo rules designed for the app (ADR 0008 item 7) | docs/adr/0008-file-storage.md |
