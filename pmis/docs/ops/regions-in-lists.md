# Regions in Lists (N-109)

The regions are managed in Registers > Lists, in the critical list **Regions**, like any other list. There is no separate setting.

## What the admin can do
- **Add** a region: the value code is its short code (for example `TRIPOLI`), the label is the English name, the Arabic label is its name in Arabic. The region gets the next free id from 1 to 99. The seven seeded regions keep ids 1 to 7.
- **Rename** (English and Arabic) and **reorder** (the order of the list is the order of every region pick list).
- **Hide** a region (turn the value off). A hidden region leaves the pick lists; its history stays.
- Every change needs a reason and is written to the audit log (`list_value_create`, `list_value_update`, `list_value_deactivate`).
- A region is never deleted (the delete button is not shown and the database refuses it).

## When hiding is refused
Hiding is refused (422, `in_use`) while the region is used by users (region scope of an assignment), roles (default regions), delegations, sites, daily plans, SLA rules or warehouse vendors. The message names the counts. Move those to another region first, then hide. A renamed or reordered region keeps working everywhere because the id never changes.

## What does not change
Permission and access checks read the same region ids as before: the region scope of users, roles and delegations, the region filter in the database and "all regions" for the System Admin. "All regions" means every region of the active list. Only the range of a valid id widened from 1..7 to 1..99.

## Where it is used
Registers (region on a site), Settings, Roles and permissions, Users, Delegations, Weekly status (region health lists the active regions), exports, filters and the Data hub. The Lists screen shows the note "Regions are added, renamed ..." on this list.

## Technical
Migration `202701021609_regions_in_lists` (mirror `db/sql/840_regions_in_lists.sql`): `regions` gains `is_active`, `sort_order`, `version`; the list `Regions` is a mirror of the table written through by the trigger `list_regions_sync` on `list_values`; `region_references(id)` counts the uses. Contract 0.15.840 (and 0.15.841 for the site count).

## Region default for field roles and the site count (N-044, contract 0.15.841)
A new role and a new assignment start with **all regions** (the field roles are seeded that way and the role form opens on "all"); the region of each user is narrowed later in Roles and permissions or on the user. Each region choice in Roles, Users, Delegations and invitations shows its site count, for example "Tripoli (120 sites)", from `GET /regions` (`site_count`, the sites the viewer can see). No access check changed.
