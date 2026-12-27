# Updater/Support + remote marketplace (packages 34/41, migration 999762)

Activation-only inside carrier #3345: settings `updater.feed`,
`marketplace.remote_catalog` OFF by default; host fixed from Settings, no
config file and zero env in the activation path; Test feed bound to the
config fingerprint; feed_url itself must be https on the pinned host before
any fetch; anti-rollback remote update check; full delete wipes only
`updater.feed`. The remote catalog (package 41) has exactly one config and
door, in MarketplaceService (`/settings/marketplace/remote/*`): sealed
secret sent only to the catalog origin, sha256 checksum required before
install through the existing package door.

Point 9 surfaces (package 34): `GET /settings/updater/mobile-summary` and
`GET /settings/updater/report-center` (System Admin, read-only whitelist
projections in `settings/updater-surfaces.ts`) over `updater.feed` and the
existing `support_cases` table — whole-table SQL totals (no page-size cap),
aggregates by status/severity and a sanitized recent log; host, feed/support
URLs, secrets, case titles/descriptions and raw errors never leave. Web:
`UpdaterMobilePanel` in the mobile companion chrome and `UpdaterReportPanel`
in Report Center, with hooks, mocks, OpenAPI/schema and relations-map in sync.
