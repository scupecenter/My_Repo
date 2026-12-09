# Settings screen for the expiry radar

Status (checked against main 2026-12-09): 4 of 4 points executed, 0 open.


Status: built (draft PR #624). Ops page: docs/ops/expiry-radar.md. Contract: history line 0.15.640, migration 0760.

Settings > Alerts > Expiry radar for the existing radar of 0360 (permits, licences, dated records). Functions expiry_radar_json and admin_set_expiry_radar; routes GET and PUT /settings/expiry-radar. EN and AR.

## Connections
Registers: the ones with dated permits and licences, read by the radar. Settings: Alerts > Expiry radar. Rights: settings admin. Hub D55, templates: none.


## Done (verified 2026-12-09)

| # | point | evidence |
|---|---|---|
| 1 | Settings > Alerts > Expiry radar screen over the radar of 0360 | pages/settings/ExpiryRadar.tsx and expiryRadar.test.tsx |
| 2 | Functions expiry_radar_json and admin_set_expiry_radar; routes GET and PUT /settings/expiry-radar; migration 0760 | 0760_expiry_radar_screen; openapi 0.15.640 entry; apps/api/test/expiry-radar.test.ts |
| 3 | EN and AR | i18n keys with the screen |
| 4 | Ops page docs/ops/expiry-radar.md | file exists on main |
