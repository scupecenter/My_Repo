# Updater/Support + remote marketplace (packages 34/41, migration 999762)

Activation-only inside carrier #3345: settings `updater.feed`,
`marketplace.remote_catalog` OFF by default; host fixed from Settings, no
config file and zero env in the activation path; Test feed bound to the
config fingerprint; every external request pinned (SSRF-safe); anti-rollback
remote update check; Ed25519-signed remote catalog verified with the vendor
key from Settings, entry checksum + pinned download host verdicts before
the existing marketplace package install door; full delete wipes config.
