# 2026-12-10 Connect Mobile store-prep (0.15.9732)

The technical preparation for entering Connect Mobile into the stores, off by default behind the switch
`mobile.features` (Settings > Connect > Mobile; System Admin, reason, audited): the full Connect manifest with its
icon set, the TWA Android wrapper skeleton with `/.well-known/assetlinks.json`, and the minimal iOS WKWebView shell
(`apps/connectmobile/`). Publishing itself waits for the store accounts of the owner. Migration 9732 carries the
settings doors only - no table, no grant, no permission key.
