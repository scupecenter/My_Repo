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
