# Updater/Support union with main (package 34, carrier #3345)

Union of carrier #3345 with main 6ee71fd69f71 without loss or duplication:
updater/remote paths added to the generated web client (`schema.d.ts`, exact
OpenAPI parity), updater/remote routes added to the real-API list, the
localSignIn route inventory and the mocks (remote test/install included),
migrations 9990/99984 renumbered to 99902/999841 (main keepers
9990_site_health_weights_registry_guard and 99984_loop_activation_guard),
architecture/C4/inventory counts recounted. Package 41 in the same carrier:
one catalog door in MarketplaceService, no catalog secret, vendor-signed
pages verified against the one vendor key; the updater door refuses
`remote_catalog` payloads.
