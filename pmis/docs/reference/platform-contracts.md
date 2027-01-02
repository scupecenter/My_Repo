# Platform contracts registry

A **platform contract** is an exported definition that is retained deliberately
even though no in-repository production caller imports it by name. Its consumer
is a surface outside the importing module: the vendor packaging flow, the
installed-copy update flow, the native mobile shell, the App Marketplace
registration, or a parity twin (SQL CHECK, API schema, web runtime mirror)
that must carry the identical values. Retaining the definition is the
contract; wiring a forced in-app caller just to create a reference is not
allowed, and neither is deleting the definition while its surface exists.

Rules for every entry below:

- The owner named here changes the definition, its parity twin and its tests
  in the same change. A value change without the twin is a parity break.
- Removal requires proof that the consuming surface itself is gone, not
  merely that no production import exists today.
- Private signing keys never ship to a client installation, never enter CI
  or the database, and are never accepted through a preview/settings door.
  Client surfaces carry public keys and fingerprints only.
- Review owner for all paths is `@scupecenter` (`.github/CODEOWNERS`); the
  owner column names the responsible module inside the system.

## Vendor / release trust (B15, B16)

### `buildSignedManifest`

- Definition: `apps/api/src/security/code-integrity.ts` (`buildSignedManifest`).
- Owner: API security (code integrity), vendor packaging side.
- Surface: vendor/packaging only. The same manifest is produced offline by
  `tools/install/code-integrity.mjs generate` with the vendor private key;
  the installed copy only verifies (`verifyIntegrity`, driven by
  `apps/api/src/security/code-integrity.service.ts` at start-up and on the
  configured interval, settings `security.code_integrity`). The private key
  is an argument of the vendor-side call and never ships to a client; the
  client carries the signed manifest plus the public key.
- Contract: SHA-256 of every code file under the root (sorted,
  slash-separated relative paths, exclusions honoured), format
  `workspace-integrity-manifest/1`, Ed25519 signature over the canonical
  JSON. Manifests signed with the legacy format string still verify on both
  sides; new manifests never carry it.
- Parity/consumption evidence: `tools/install/code-integrity.mjs`
  (`generate`/`verify` share format, extension set, skip set, exclusion
  rules and canonical form with the TypeScript definition);
  `docs/ops/code-integrity.md` documents the vendor flow.
- Tests: `apps/api/test/code-integrity.test.ts`, including a two-way parity
  test that builds with each side and verifies with the other, and
  `tools/install/test-code-integrity.sh`.

### `verifyReleaseManifest`

- Definition: `apps/api/src/common/release-trust.ts` (`verifyReleaseManifest`).
- Owner: API common (release trust, ARC-21 / decision 806).
- Surface: installed-copy update verification, fully offline. Inputs are the
  public trust bundle (`tools/install/trust-bundle.json`, public keys only),
  the release manifest, its exact signed bytes, the raw 64-byte Ed25519
  signature emitted by `tools/vendor/sign-release.sh` on the vendor machine,
  and the installed version/bundle version. Boot is not tied to the vendor
  key (`assertTrustBundleForBoot`, `trustBundleWord` in health checks); a
  missing bundle degrades health and refuses packages, it never blocks
  start-up.
- Contract: fail-closed verdicts — unsigned/short signature, empty or
  REPLACE bundle, bundle rollback, bundle too old for the package, package
  rollback, from-version mismatch, unknown or fingerprint-mismatched key,
  revoked/retired/not-yet-valid/expired key and forged signature are all
  refused with distinct codes; only an active in-window key whose
  fingerprint matches and whose signature verifies over the exact bytes
  returns `{ ok: true, key_id }`.
- Parity/consumption evidence: `tools/vendor/sign-release.sh` signs the same
  manifest bytes and refuses empty/REPLACE/revoked/retired/expired bundles;
  `tools/install/verify-update-package.sh` enforces the same bundle rules on
  the install path; `apps/api/src/config/config.ts` parses the bundle at
  boot and `apps/api/src/settings/updater-core.ts` consumes the same
  fingerprint/bundle types.
- Tests: `apps/api/test/release-trust.test.ts` (throwaway test keys only).

## Connect Mobile core (KEEP-14, mobile part)

Owner for this section: Connect Mobile core (`apps/connectmobile`), the
platform-neutral contract the Capacitor/native shell consumes through the
package entry `apps/connectmobile/src/index.ts`. The web runtime mirror is
`apps/web/src/lib/mobilePerf.ts`; the settings contract is
`apps/connectmobile/src/settings.ts` (byte-identical block in
`apps/web/src/api/connectMobile.ts`). No item here gets a forced caller
inside the web app; the shell is the consumer.

### `CONNECT_MOBILE_MARKETPLACE_CARDS`

- Definition: `apps/connectmobile/src/marketplace.ts`.
- Surface: App Marketplace registration — one card per platform package
  file (Android APK/AAB, iOS IPA), bundle id `app.workspace.connect`,
  governed by the `mobile.features` settings key. A dispatched build
  registers its finished file against these card keys.
- Parity/consumption evidence: card keys, package types and bundle id are
  identical in `apps/connectmobile/src/settings.ts` distribution defaults,
  `apps/web/src/api/connectMobile.ts`, `apps/web/capacitor.config.ts` and
  migration `9732_connect_mobile` (card keys enforced in SQL).
- Tests: `apps/connectmobile/src/marketplace.test.ts` and the distribution
  test in `apps/connectmobile/src/settings.test.ts`.

### `generateDeviceKey`

- Definition: `apps/connectmobile/src/offline-store.ts`.
- Surface: native shell key provisioning. The shell stores the generated
  key in the platform keystore (iOS Keychain / Android Keystore) and hands
  it back through `DeviceKeyProvider`; the key itself is never persisted by
  the store.
- Contract: fresh non-extractable AES-256-GCM key, `encrypt`/`decrypt`
  usages only. Without WebCrypto it throws; there is no plaintext fallback.
- Parity/consumption evidence: `EncryptedOfflineStore` rejects any key
  that is extractable, not AES-GCM-256, or missing a usage
  (`offline_key_invalid`), so a shell cannot silently downgrade the key.
- Tests: `apps/connectmobile/src/offline-store.test.ts`.

### `EncryptedOfflineStore`

- Definition: `apps/connectmobile/src/offline-store.ts`.
- Surface: the shell-supplied key/value backend (Capacitor Preferences or
  SQLite) behind the `SyncStore` interface of `apps/connectmobile/src/sync.ts`;
  briefcase entries and queued sync actions are sealed at rest.
- Contract: AES-256-GCM sealing with per-record context, settings rules
  enforced on every write (offline switch, attachment policy, size budget),
  horizon eviction, kill switch preserves data and queue, explicit wipe on
  sign-out, fail-closed on wrong key or tampered record.
- Parity/consumption evidence: implements `SyncStore` consumed by
  `syncActions` in `apps/connectmobile/src/sync.ts`; offline rules come from
  `apps/connectmobile/src/offline.ts` (`mayStore`, `evictable`).
- Tests: `apps/connectmobile/src/offline-store.test.ts`.

### `resolveMobilePerfSettings`

- Definition: `apps/connectmobile/src/perf.ts`.
- Surface: mobile shell performance settings; any partial/unsafe input
  becomes a complete safe settings object over `MOBILE_PERF_DEFAULTS`.
- Contract: every numeric field clamped to its documented range, image
  widths deduplicated/sorted/filtered with default fallback,
  `dedupeConcurrent` off only when explicitly `false`.
- Parity/consumption evidence: the defaults are the shared constants the
  web mirror `apps/web/src/lib/mobilePerf.ts` carries
  (`docs/spec/connect-mobile-performance.md`).
- Tests: `apps/connectmobile/src/perf.test.ts`.

### `skeletonHeightPx`

- Definition: `apps/connectmobile/src/perf.ts`.
- Surface: mobile list/card loading skeletons; reserves fixed height so
  content arrival does not shift layout. Count never collapses below one
  row/card.
- Parity/consumption evidence: same geometry (row/card/gap, default counts)
  in the web mirror `apps/web/src/lib/mobilePerf.ts`.
- Tests: `apps/connectmobile/src/perf.test.ts`.

### `classifyConnection`

- Definition: `apps/connectmobile/src/perf.ts`.
- Surface: shell connection reporting (effective type, downlink, RTT,
  save-data, online) classified as `offline | slow | normal | fast`.
  Unknown information is `normal`, never a reason to block.
- Parity/consumption evidence: the classification drives
  `effectiveDebounceMs` and `pickImageWidth` in the same contract and the
  slow-network behaviour of the web mirror.
- Tests: `apps/connectmobile/src/perf.test.ts`.

### `effectiveDebounceMs`

- Definition: `apps/connectmobile/src/perf.ts`.
- Surface: search/filter typing debounce in the mobile shell; slow or
  offline connections wait the configured extra time so fewer, later
  requests are issued.
- Parity/consumption evidence: base and extra values are the shared
  defaults mirrored in `apps/web/src/lib/mobilePerf.ts`.
- Tests: `apps/connectmobile/src/perf.test.ts`.

### `pickImageWidth`

- Definition: `apps/connectmobile/src/perf.ts`.
- Surface: image variant selection for a display slot in the mobile shell;
  smallest sufficient configured width, device-pixel-ratio boost dropped on
  slow/offline connections, never above the largest variant.
- Parity/consumption evidence: variant list is the shared default mirrored
  in `apps/web/src/lib/mobilePerf.ts`.
- Tests: `apps/connectmobile/src/perf.test.ts`.

### `imageLoading`

- Definition: `apps/connectmobile/src/perf.ts`.
- Surface: image loading policy attributes for the shell/web surface —
  critical (first-viewport) images are eager/sync/high priority, all
  others lazy/async/auto.
- Parity/consumption evidence: the lazy-unless-critical rule is stated in
  `docs/spec/connect-mobile-performance.md` and the web mirror header.
- Tests: `apps/connectmobile/src/perf.test.ts`.

### `perfReport`

- Definition: `apps/connectmobile/src/perf.ts`.
- Surface: mobile request timing samples reported against the warn-first
  p75 budget; empty input yields null percentiles, never a fabricated zero,
  and over-budget is a warning, never a block.
- Parity/consumption evidence: budget default is the shared constant
  mirrored in `apps/web/src/lib/mobilePerf.ts`.
- Tests: `apps/connectmobile/src/perf.test.ts`.

### `measureRequest`

- Definition: `apps/connectmobile/src/perf.ts`.
- Surface: timing wrapper for one mobile request; the sample is reported
  with its success flag even when the request fails, and the original
  result/error is passed through unchanged.
- Parity/consumption evidence: samples feed `perfReport`; the web mirror
  records timings the same way (`measureMobileRequest`).
- Tests: `apps/connectmobile/src/perf.test.ts`.

## Shared contracts package (KEEP-14, contracts part)

Owner for this section: shared contracts package (`packages/contracts`,
engine package H). One declaration feeds every layer; the values below are
the enum source the SQL CHECK expressions and API schemas must match
exactly. Changing a value requires changing the twin in the same change.

### `RAG_VALUES`

- Definition: `packages/contracts/src/index.ts` (`green | amber | red | grey`).
- Surface: scoring/RAG consumers in API, web, mobile and Connect importing
  the shared package; `bandFor` in the same package returns these values.
- Parity/consumption evidence: `db/sql/9931_scoring_engine.sql` CHECK
  `rag IN ('green', 'amber', 'red', 'grey')`, contract registry enum in
  `db/sql/9932_contract_engine.sql`, API schema enum in
  `apps/api/src/engines/engines.schema.ts`, constants registry seed in
  `db/sql/9655_main_constants_registry.sql`.
- Tests: `apps/api/test/platform-contracts.test.ts`.

### `ATTACHMENT_STATUSES`

- Definition: `packages/contracts/src/index.ts`
  (`quarantined | ready | rejected | expired | legal_hold`).
- Surface: attachment engine status machine
  (quarantined -> ready/rejected, ready -> legal_hold/expired) for every
  module that attaches through the one attachment door.
- Parity/consumption evidence: `db/sql/9934_attachment_engine.sql` CHECK
  `status IN ('quarantined', 'ready', 'rejected', 'expired', 'legal_hold')`
  on `public.attachments`.
- Tests: `apps/api/test/platform-contracts.test.ts`.

### `SEARCH_SCOPE_KINDS`

- Definition: `packages/contracts/src/index.ts`
  (`global | list | chat | settings | mobile`).
- Surface: search corpus registration scope kinds for API, web, mobile and
  Connect consumers of the shared package.
- Parity/consumption evidence: API request schema enum
  `scope_kind: z.enum(['global', 'list', 'chat', 'settings', 'mobile'])` in
  `apps/api/src/engines/engines.schema.ts`, passed to
  `search_corpus_register` in `apps/api/src/engines/engines.service.ts`.
- Tests: `apps/api/test/platform-contracts.test.ts`.
