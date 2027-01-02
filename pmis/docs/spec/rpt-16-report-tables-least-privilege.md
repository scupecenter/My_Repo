# RPT-16: least privilege on the report tables

Two tables hold what the Report Center keeps about people outside a sign-in: `report_delivery_contacts` (the notice sent to a saved company contact, migration 1871) and `report_shares` (the expiring public report link, migration 1872). This step closes both: admin-only switches, deny by default, row security forced, every change audited. No new setting, role or permission key.

## Agreed
Least privilege, admin-only grants, row security forced, deny by default, audited.

## What was already in place (1871, 1872)
- Owner `pmis_definer`, `REVOKE ALL FROM PUBLIC`, row security enabled with one policy (`<table>_door`) for `pmis_definer` only.
- The switches (`reports.company_contacts`, `reports.public_share`) are OFF by default, changed only by an admin with a reason and If-Match, audited.
- Link creation and revoke, and each contact send, are audited by the doors.

## What 1873 adds
- `FORCE ROW LEVEL SECURITY` on both tables, so the policy binds the owner role too.
- `REVOKE ALL` from `pmis_app` on both tables (also a line in `db/sql/app_grants.sql`, which grants the blanket rights after every migrate and would otherwise give them back). The application reads and writes only through the doors.
- An audit trigger on `report_delivery_contacts` (insert and update of `status`): `report_delivery_contact_insert` / `report_delivery_contact_update`, entity `report_delivery`, written only when a signed-in actor exists.

## Grants after this step
| Role | report_delivery_contacts | report_shares |
|---|---|---|
| PUBLIC | none | none |
| pmis_app | none | none |
| pmis_definer (owner, the doors) | all, bound by the forced policy | all, bound by the forced policy |
| pmis_reset_owner | none | select, update (data reset) |

## Applies / does not apply
Applies: both tables; the grants above. Does not apply: the other report tables, any role or permission key, the switches' defaults (still OFF), data reset behaviour (both tables stay KEEP), the public link route.

## Also fixed while rebuilding on main
- Report runs passed a numeric `limit` to the register list, which now accepts one string only.
- `POST /reports/:key/run` answers 200 as its tests and callers expect.
- Revoking a link read a `void` result through Prisma; it is cast to text.
