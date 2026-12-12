# Migration reservation registry

One number, one migration, one owner. This file is the claim ledger for
migration numbers from 9600 up; `pmis/tools/checks/check-migration-reservations.mjs`
enforces it in CI (duplicate numbers in the tree, unreserved migrations, and
registry/tree mismatches all fail).

## How to reserve

1. Before writing a migration, pick a number that is not in the table below,
   not contested, and not present on `main`.
2. Add your row to this table **in the same pull request** as the migration.
   The row is the reservation; the first merged row wins the number.
3. If your number is contested (table at the end), renumber before merge:
   the pull request that keeps the number is the one named as keeper, every
   other claimant moves to a free number and updates its mirror, spec,
   changelog fragment and contract version together.
4. The prisma migration and its `pmis/db/sql` mirror stay byte-identical
   (enforced by `check-mirrors.sh`), and the contract version in
   `openapi.yaml` matches the migration number.

## Binding merge orders recorded here

- **#3913 (9643-9646) before #3874 (9649)** — the dictionary tables are the
  single metrics source; 9649 writes tables-first and regenerates its
  setting mirror. Merging 9649 first loses admin edits (architecture
  priority 2, 2026-12-12).
- The canonical `pmo_settings_json()` / `admin_save_pmo_settings()` text
  lives in **9677 (#3916)** and is carried identically in 9612, 9795 and
  9643 so each carrier applies standalone; the check script fails if the
  copies diverge (architecture priority 1, 2026-12-12).

## Reservations

| Number | Migration | Owner |
| --- | --- | --- |
| 9611 | no_site_caps | main |
| 9612 | pmo_demand_intake_scoring | #3863 |
| 9620 | task_due_reminder | #3885 (keeper; #3888 renumbered to 9628) |
| 9628 | sms_channel_providers | #3888 |
| 9643 | pmo_projects_portfolio | #3913 |
| 9644 | pmo_strategy | #3913 |
| 9645 | pmo_metrics | #3913 |
| 9646 | pmo_benefits_contractor_alerts | #3913 |
| 9649 | pmo_reports | #3874 (after #3913) |
| 9670 | pmo_demand_path | #3916 |
| 9671 | pmo_gate_delivery | #3916 |
| 9672 | pmo_automation_registry | #3916 |
| 9673 | pmo_scheduled_ticks | #3916 |
| 9674 | pmo_governance_routing | #3916 |
| 9675 | pmo_demand_threshold | #3916 |
| 9676 | pmo_approval_areas | #3916 |
| 9677 | pmo_path_settings | #3916 (canonical PMO settings doors) |
| 9795 | pmo_stage_gates | #3871 |
| 9880 | register_feed_dispatch | main |
| 9885 | due_date_alerts | main (notif ord 70) |
| 9886 | due_date_escalation | main (notif ord 71/72) |

## Resolved collisions (2026-12-12)

- Migration **9620**: claimed by #3885 (task due reminder, created first,
  keeper) and #3888 (SMS channel). #3888 renumbered to **9628**, mirror,
  spec, changelog and contract together.
- Notification catalogue **ord 71/72**: already taken on main by
  `due_date_overdue` / `due_date_escalation` (9885). #3885's `task_due` /
  `task_overdue` join at **ord 73/74** instead.

## Contested numbers in open pull requests

A contested number has more than one claimant among open pull requests;
only the keeper may merge with it, the rest renumber first (rule 3 above).
The named collisions (9620, ord 71/72) are resolved above. A full contested
inventory of every open pull request is still owed: the 2026-12-12 scan hit
the GitHub API rate limit before completing, so no per-number contested
table is recorded here yet rather than recording a partial one as complete.
Until that inventory lands, the CI check still prevents any new collision
from merging: a migration whose number is reserved above for a different
name, or that has no reservation row, fails.
