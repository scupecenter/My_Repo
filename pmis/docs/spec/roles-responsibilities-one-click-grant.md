# Roles and responsibilities inside execution + one-click access grant (K-4, DAY1-18)

Status: built in this PR (migration 10600, contract 0.15.10600). Base item DAY1-18.
Proposal: `combined-proposal-v2.md`, K-4 — "improve roles and responsibilities inside execution".

## What was already done (11 of 13)

DAY1-18 had 13 pieces; 11 were already on main (roles, flat roles, permission
profiles and their editor, the responsibility matrix, delegations, the access
request record with its decision — N-045 option B, migration 0873). The two
remaining pieces were the one-click grant N-045 and N-052 on open #759.

## What this PR builds

### One-click grant (N-045) — the last open piece

`POST /access-requests/{id}/grant` grants View on the request's module to the
chosen profile and marks the request granted, in **one** server step. Before
this PR the grant was two client-side calls (profile PUT, then decision) — the
web `GrantViewDialog` did both. Now it calls the one endpoint.

- Switch `access_request.one_click_grant` (`enabled`, `notify_requester`),
  seeded **off**: a one-click grant is a security act, so nothing grants until
  a System Admin turns it on. `GET`/`PUT /settings/one-click-grant` (If-Match
  version, step-up, reason, audited as `one_click_grant_update`); the switch
  lives on the Settings > Access requests screen next to the notice texts.
- Door `access_request_grant(request, profile, reason)` (migration 10600):
  the switch must be on; the request must be open and name a module; the
  profile must exist and be active; nobody grants their own request; a decided
  request cannot be granted again. View is **merged** into the profile's
  current grants — `idm_profile_set_grants` replaces the whole set, so the
  merge is built in the door — through the existing function, which keeps its
  guards (reason, global scope, no self-edit, resulting profile within the
  actor's own rights) and its audit row. The request is then marked granted,
  the requester is told (unless the switch says otherwise), and the decision
  is audited as `access_request_decided` with `granted_via: 'one_click'`.
- The web grant dialog now makes the one call; Approve (choose a profile) and
  Decline are unchanged.

### Responsibilities of a role — `GET /roles/{id}/responsibilities`

Every responsibility of a role, each linked to its record and screen: the
role's default profile carries the grants; each grant is enriched with the
permission catalogue (module name and screens, custom modules included), so a
responsibility is shown where it is used, with its owning role (the role
itself, read from main's roles — "assign an owner from main"). The Roles page
shows the view per role; a role without a default profile carries none. No
table was needed: the catalogue lives in code, the grants in the database.

## Dependencies — verified live 2026-12-12

- **N-052 is NOT built here**: it is carried by open **#759** (SettingMark,
  head `6cd6880c`, mergeable) — no duplication.
- **N-124 overlap checked**: it is carried by open **#1912** (one Online now
  page under Users & Roles) — a page consolidation, no overlap with the grant
  or the responsibilities view.

## Settings (complete)

| Setting | Default | Who changes it |
|---|---|---|
| `access_request.one_click_grant.enabled` | `false` (off) | System Admin, reason, step-up, If-Match |
| `access_request.one_click_grant.notify_requester` | `true` | System Admin, reason, step-up, If-Match |

## API

- `POST /access-requests/{id}/grant` (204; `permission_profiles` edit for all
  regions, step-up, `{profile_id, reason}`) — 422 when the switch is off, the
  request names no module, or the profile is not active; 409 when already
  decided.
- `GET /roles/{id}/responsibilities` (anyone who may view `admin.roles` or
  `admin.users`).
- `GET` / `PUT /settings/one-click-grant` (System Admin; If-Match).

## Audit

- `profile_grants_set` (the grant itself, by `idm_profile_set_grants`),
  `access_request_decided` with `granted_via: 'one_click'`,
  `one_click_grant_update` (the switch), `one_click_grant_applied` (migration).
  Role changes keep their existing audit (`idm_role_save`).

## Tests

`pmis/apps/api/test/k4-role-responsibilities.test.ts`: the switch is off by
default and refuses a grant; turning it on grants View in one click while
keeping the profile's other grants, marks the request granted, and a second
grant is a conflict; the responsibilities view lists the default profile's
grants with modules, screens and owner; a role without a default profile
carries none.

## Open

- OpenAPI: the new paths (`/access-requests/{id}/grant`,
  `/roles/{id}/responsibilities`, `/settings/one-click-grant`) and the
  0.15.10600 description entry belong to the contract refresh — the generated
  contract file is not hand-edited in this PR (same as the other wave-0 PRs).
  The text of the entry is in the PR body.
