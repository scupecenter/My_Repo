# Migration number collisions

A migration number is taken by the first change that merges. Two open changes that carry the same migration (same number and name, sometimes a later revision of the same SQL) cannot both merge: the second one would edit a migration that is already applied. This page holds the standing check and the list of known duplicates.

## Standing check (numbers and names)

Run from the repository root before a change is merged, and after every main-in:

```
node pmis/tools/checks/check-migration-collisions.mjs --base origin/main
```

Every migration folder of the change that is not identical to the base (same number, same name, same SQL bytes) is compared with the base:

- `number`: the same number with another name. Renumber the newer change to a free number (the number of its own change is free by rule).
- `revision`: the same number and name with other SQL. An applied migration is never edited; carry the difference in a new migration.
- `name`: the same name under another number. The migration is carried twice; keep the keeper and drop the copy.

A number used twice inside one tree also fails. The check only reads files and git objects and changes nothing. `bash pmis/tools/checks/test-migration-collisions.sh` tests it on a throwaway repository.

## Known duplicates (MIG-COLLISIONS, snapshot of 2026-12-07; re-run the check for the current state)

The keeper is the lowest change number that carries the migration. A later change that carries the same migration on top of main is contained by the audit before anything is superseded; nothing is closed because of this table. Security-range changes are not touched.

| Migration | Name | Keeper | Later change | Line similarity | Note |
|---|---|---|---|---|---|
| 838 | my_alert_rules | #766 | #1272 | 0.96 | same migration, different revision |
| 924 | entity_features | #886 | #919 | 0.96 | same migration, different revision |
| 972 | record_duplicate | #1150 | #1997 | 0.88 | same migration, different revision |
| 1062 | finance_cost_view | #987 | #2851 | 0.95 | same migration, different revision |
| 1116 | record_locks | #886 | #1831 | 0.95 | same migration, different revision |
| 1116 | record_locks | #886 | #2234 | 0.92 | same migration, different revision |
| 1117 | record_column_locks | #886 | #2234 | 0.97 | same migration, different revision |
| 1472 | pm_auto_notify | #1553 | #3127 | 0.94 | same migration, different revision |
| 1473 | dp_copy_previous | #1553 | #3127 | 0.99 | same migration, different revision |
| 1560 | sla_start_alert | #1604 | #1864 | 0.99 | same migration, different revision |
| 1570 | due_date_alerts | #1605 | #1864 | 0.99 | same migration, different revision |
| 1591 | site_code_change | #1635 | #2195 | 0.98 | same migration, different revision |
| 1591 | site_code_change | #1635 | #3232 | 0.99 | same migration, different revision |
| 1622 | comfort_defaults | #1675 | #2571 | 0.95 | Security range, not touched |
| 1779 | repeatable_tasks | #1800 | #3137 | 0.98 | same migration, different revision |
| 1845 | audit_archive_export | #1807 | #1809 | 0.73 | same migration, different revision |
| 3030 | unified_notifications | #2030 | #2530 | 0.99 | same migration, different revision |
| 3033 | eng24_doors_values | #1943 | #2530 | 1.0 | same migration, different revision |
| 3822 | warehouse_lots | #1569 | #3120 | 0.99 | same migration, different revision |
| 4264 | saml_sso | #3093 | #3190 | 0.98 | same migration, different revision |
| 4282 | staff_visibility_refs | #2068 | #3156 | 0.05 | migration file absent at this path in later PR head |
| 4284 | presence_entity_check | #2081 | #3159 | 0.04 | migration file absent at this path in later PR head |
| 8011 | link_trigger_seeds | #2939 | #3287 | 0.92 | same migration, different revision |

Stacked changes that carry a keeper take the keeper branch as their base (merge the base, never main) and then drop their own copy of the migration.
