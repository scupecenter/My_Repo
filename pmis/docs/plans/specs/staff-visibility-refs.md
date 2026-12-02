# Staff registry visibility entries: checked on every write, counted as uses (links and relations gap 38)

Migration 4282, contract 0.15.4282. Stacked on gap 24 (4281), which stacks on gap 23 (4280); all three redefine `role_in_use()` and each adds one clause.

## What it is
`staff_registry_visibility_entries` lists who sees (allow) or never sees (deny) the email and phone on the registry card. Its `ref_id` holds a user, a role or a group (`kind`), so it cannot carry one foreign key. `people_save_staff_visibility` checked each id before writing, but the table accepted any uuid, and `role_in_use()` did not count a role named by an entry.

## What changed
- A trigger on the table (insert, and update of `kind` or `ref_id`) refuses an id that is no user (not purged), role or group. Rows already stored are not touched. The save function's own check is unchanged, so the API answer for a bad id stays the same.
- `role_in_use()` counts a role named by an entry (allow or deny).
- `Role.staff_visibility_count` and `Group.staff_visibility_count`, shown on the role and group screens when above zero.
- A group named by an entry is already kept by the data reset (`data_reset_group_kept`, 0151), so no change there.

## What did not change
Who sees email and phone, the default (everyone), deny wins, the audit entry, the version.

## Settings
None. The visibility screen itself is unchanged.

## Inventory (apply / skip)
| Part | Decision |
|---|---|
| Table-level check of ref_id | applied (trigger) |
| role_in_use counts entries | applied |
| Counts on role and group screens | applied |
| Foreign key | skipped: three kinds share one column |
| Clean up dead entries of purged users | skipped: reported by the settings-reference health check (gap 8, Registers); a deny entry for a removed person is harmless |

## Tests
API (staff-visibility-refs): an unknown id for each kind and a wrong-kind id are refused (23503); a live user is accepted; `role_in_use` and `staff_visibility_count` follow an entry. Web: the count shows above zero and is hidden at zero.
