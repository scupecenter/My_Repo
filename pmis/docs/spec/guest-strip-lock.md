# Guest lock on the staff alerts strip (FINAL-D3, contract 0.15.1378)

Owner decision 2026-12-01: the new client option is the only way a guest sees alert chips.

## Change
`GET /dashboard/alerts-strip` joins the guest read deny list (`auth/guest-routes.ts`). A guest account gets 403 `guest_read_only`. No other route, permission, role or grant changes; the rest of the `/dashboard` read prefix stays open to a guest, including `GET /dashboard/client-alerts-strip`.

## Unchanged
System Admin and internal roles keep the same answer from the strip. The strip rules, the setting `expiry.radar` and the dashboard card do not change. No migration.

## Tests
Route list: the staff strip is refused to a guest (with and without query and API prefix), the client strip and other dashboard reads stay allowed. API: an admin and an internal user still get 200.

## Rollout
Applies to guest accounts only. Does not apply to staff, admins or any page other than the staff strip endpoint. Not an option, no setting.
