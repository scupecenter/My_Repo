---
spec_version: 1.0
status: current
---

# Access transparency — explanation, review, identity census, who-viewed log

Four read-only answers about access, all built on what already exists: the
permission resolvers and the audit log (contracts >= 0.15.899). Nothing here
grants, removes or changes access. View-as — acting as another user — is a
separate change with its own switch, not part of this work.

## Rule

- **Why can someone see?** Settings > Security > Access explanation: pick a
  person, a part of the workspace and an action. The answer says whether the
  person can do it and lists every source: membership of the System Admins
  group, each active role assignment whose profile grants cover it (with the
  role, the profiles, the grants and the regions), and each effective
  delegation that covers it (with the grantor, the grants, the regions and
  whether it is a full delegation). A user asks about themself; only a System
  Admin asks about someone else.
- **Who can use this?** Settings > Security > Access review: pick a part of
  the workspace and see every active user with at least one action in it,
  with the actions and the System Admin flag. System Admin only.
- **Who and what identities exist?** Settings > Security > Identity census:
  one inventory of people in every status (including deleted/purged marks),
  guests, break-glass accounts, API service tokens and support grants, with
  dormancy (last login/use older than the configured days) and a permission
  summary (roles, groups, profiles, effective modules/actions or token
  scopes). System Admin only. The census and its JSON/CSV export are off by
  default in the guarded `security.identity_census` setting (dormancy days,
  included kinds and maximum rows are configurable); export needs a reason
  and the password step-up and is audited (`identity_census_export`). No
  secret material is ever returned.
- **Who looked at this?** Settings > Security > Who-viewed log: a setting
  lists which sensitive reads are recorded — staff cards, site records, the
  audit log page — and the recorded rows name the person, what they saw and
  when. Every type is off by default. The rows live in the audit log (action
  `record_view`), so they keep its retention and integrity.

## Edge cases

- A person with no granting source → the explanation says they cannot, and
  lists no sources.
- A module nobody can use → the review says so.
- A view of a type that is off → nothing is recorded; turning the type on is
  not retroactive.
- The person asking is not signed in or (for another person, the review, the
  log, or the setting) not a System Admin → refused with 403.

## Permissions

- Access explanation: anyone signed in about themself; System Admin about
  anyone.
- Access review, the who-viewed setting and its rows: System Admin only.
- Changing the recorded types: System Admin with an audit reason and the
  password step-up; each change is written to the audit log
  (`security_view_log_update`).

## Default

- Explanation and review are available to their roles at once (they only
  read). The who-viewed log records nothing until a System Admin turns types
  on.

## Limits

- The explanation reports the granting sources; it does not say which source
  "won" when several apply, because every source applies.
- The review covers at most 500 active users, ordered by name.
- The log shows the 500 most recent rows; older rows stay in the audit log.
- Recording happens at the API read (the staff card, the site record, the
  audit log page); reads through other paths are not recorded.
- View-as is separate work behind its own switch.

## Migration

8036_identity_census: the guarded setting `security.identity_census` and the
doors `identity_census_settings_state`, `admin_set_identity_census`,
`identity_census` and `identity_census_export`. No new table. The mirror
`db/sql/8036_identity_census.sql` is byte-identical to the Prisma migration.

0899_access_transparency: the guarded setting `security.view_log`, the doors
`access_explain`, `access_review`, `security_view_log`, `view_log_settings_state`
and `admin_set_view_log`, and the recorder `log_record_view`, which writes one
audit row only for a configured type. No new table, so the reset plan and the
ownership grants needed no change. The mirror `db/sql/899_access_transparency.sql`
is byte-identical to the Prisma migration file.
