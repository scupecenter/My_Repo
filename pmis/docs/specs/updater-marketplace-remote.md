# Updater/Support + remote marketplace (packages 34/41, migration 999762)

Activation-only inside carrier #3345: settings `updater.feed` and
`marketplace.remote_catalog` OFF by default; host fixed from Settings, no
config file and zero env in the activation path; Test feed bound to the
config fingerprint (enabling requires that exact fingerprint); feed_url
itself must be https on the pinned host before any fetch; anti-rollback
remote update check; signed-manifest apply approval (vendor signature over
the canonical manifest, declared size, downloaded bytes verified against
sha256/size, approval recorded on `updater.feed`, unsigned/tampered refused
and recorded on the one outbox; no code is executed by the API); validated
support-centre link (`GET /settings/updater/support-link`); full delete
wipes only `updater.feed` through the updater door.

The remote catalog (package 41) has exactly one config and door, in
MarketplaceService (`/settings/marketplace/remote/*`): enabled flag and
https catalog URL only - no catalog secret and no second vendor key. A
catalog page carries `signature` (base64 Ed25519 over the canonical JSON of
its items array) verified against the one vendor key `license.vendor_key`
(Activation stored format, `public_key_enc` sealed with AAD
`license:vendor_key`, read by `settings/vendor-key.ts`); unsigned pages are
refused, sha256 checksum is required before install through the existing
package door, and the updater door refuses any `remote_catalog` payload.
Payments are the one Activation payment gateway; there is no parallel
marketplace payment engine, checkout table or licence record.

Point 9 surfaces (package 34): `GET /settings/updater/mobile-summary` and
`GET /settings/updater/report-center` (System Admin, read-only whitelist
projections in `settings/updater-surfaces.ts`) over `updater.feed` and the
existing `support_cases` table - whole-table SQL totals (no page-size cap),
aggregates by status/severity and a sanitized recent log; host, feed/support
URLs, secrets, case titles/descriptions and raw errors never leave. Web:
`UpdaterMobilePanel` in the mobile companion chrome and `UpdaterReportPanel`
in Report Center, with hooks, mocks, OpenAPI/schema and relations-map in sync.
