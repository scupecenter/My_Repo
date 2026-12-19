# Committee policy link report + multi-project layer (K-6, m209/m205/m210)

Status: built in this PR (migration 10602, contract 0.15.10602). Base items m209, m205, m210 (HOLD-PARKED-ITEMS).
Proposal: `combined-proposal-v2.md`, K-6 — "committee policy link report (m209) + m205/m210 follow-up".

## What already existed

- **m209**: the mapping existed only as a document — open #3321 (docs only, 2 files,
  `pmis/docs/reference/committee-policy-mapping.md` on branch `muse/lane-g-containment-reports`).
  Since then the steering committee entity, its quorum/vote and its decision file were built in
  #4050 (migration 12340, `/steering-committee`) as the sole decision place. This PR builds
  only the LIVE policy report as a read model over the carriers and a referral link to that
  decision file — no second committee, quorum or vote.
- **m205**: the projects table exists on main (migration 9643, `projects.id` identity, code display
  only, `project_members` membership). Registers are generic
  (`register_records`, `register_definitions`); the existing register links (migration 0713) are a
  catalogue of link *definitions* between registers, not record-level links. Nothing linked a
  register record to a project.
- **m210**: the Capacitor wrapper of the web app is open PR #3856 (not on main). There was no
  mobile flag on any report.
- **DB-P10c stays on #3467** (dashboard performance): untouched by this PR.

## What this PR builds

### m209 — committee policy link report (full, all settings)

- Table `committee_policy_links` (key, bilingual policy/carrier, evidence, carrier state,
  carrier ref, owner path, review status), seeded with the 11 rows of #3321. RLS on and forced
  (9152 pattern). The proposed owner of each policy is its records path (`owner_path`): the
  matrix (`admin/matrix`), delegations (`admin/delegation`), users (`admin/users`), finance
  (`finance-hub`), audit (`audit`), the snag register (`registers/snags`), the data-reset setting
  (`settings/data-reset`), the notification policy (`settings/notification-policy`) and the approval
  limits (`settings/approval-limits`). Owner paths that are real routes link to them.
- `GET /reports/committee-policy` (reports view): the mapping, the summary (total, on main,
  open PR, excluded, current, needs review, superseded) and the report settings. The web page
  `/reports/committee-policy` is linked from the Reports hub.
- `PATCH /reports/committee-policy/{key}` (settings-edit right, reason, step-up, If-Match
  version, audited as `committee_policy_link_update`): the review workflow (current /
  needs_review / superseded). **Any change notifies the System Admins** when the setting says so —
  the report is linked to notifications when a committee policy changes.
- `GET` / `PUT /settings/committee-policy-links` (System Admin, If-Match, reason, audited):
  setting `committee.policy_links` (enabled, `review_cadence_days` 1–365 default 30,
  `notify_on_change` default true, `show_on_mobile` default true, `show_steering_link`
  default true gating the referral route). The settings live on the
  report page. Writes are refused while the report is off.

### m205 — full multi-project layer

- Table `project_register_links` (project_id, register_key, record_entity_id, note), one row per
  (project, register, record entity), unique on the triple. Links bind BY PROJECT IDENTITY —
  `project_id` references `public.projects(id)` (migration 9643); the project code is display only.
  RLS on and forced.
- `GET /projects/{projectId}/register-links`: the links of one project, each with its register name
  and the record's state; only registers the caller may view are listed (the door is the
  register's own module right, so a link never widens what anyone may see).
- `POST /projects/{projectId}/register-links` (step-up, reason, audited as
  `project_register_link_add`): the register must exist, the record must exist and be current,
  the caller must hold edit on the register's module; a duplicate link is refused; adding
  notifies the System Admins when the setting says so.
- `DELETE /projects/{projectId}/register-links/{linkId}` (step-up, reason, audited as
  `project_register_link_remove`): same register-module edit door.
- `GET /registers/{key}/records/{id}/projects`: the reverse view — the projects one record is
  linked to, shown on the register record page.
- `GET` / `PUT /settings/project-register-links` (System Admin, If-Match, reason, audited):
  setting `projects.register_links` (enabled, `show_on_mobile` default true, `notify_on_link`
  default true). Adds and removals are refused while the layer is off.
- Web: `/projects/{id}` page (link list, add/remove dialogs, layer settings) and the linked
  projects section on the register record page.

### m210 — mobile

- The Capacitor wrapper (open #3856) serves this same web app, so the two new screens reach
  mobile with no separate build. `show_on_mobile` (default true, on both settings) controls
  whether each screen shows its content on a narrow screen: when off, the table hides on small
  screens and a notice shows instead. Both pages are responsive by construction (the same shell
  and classes as every other page).

### Database (migration 10602)

- Tables `committee_policy_links` and `project_register_links`; readers
  `committee_policy_links_json()`, `project_register_links_json()`,
  `record_projects_json()`; writers `committee_policy_link_set()`,
  `project_register_link_add()`, `project_register_link_remove()`; settings
  readers/setters `committee_policy_links_settings_json()` /
  `admin_set_committee_policy_links()` and `project_register_links_settings_json()` /
  `admin_set_project_register_links()`.
- The data-reset plan keeps both new tables (0361 pattern, patched in place).

## What this PR does NOT do

- It does not create a second committee entity, quorum or vote: members, quorum, voting and the
  signed decision belong to the steering committee (#4050, migration 12340) alone; every policy
  row here carries only `steering_committee_route` to its decision file.
- It does not build approval limits (the one unbuilt policy): they stay carried by open PRs
  #1480 and #979, linked from the report.
- It does not create a projects table or touch DB-P10c (#3467).

## Tests

- Scratch Postgres 16: migration applied twice (idempotent); 6 behaviour checks (11 links,
  10 on main + 1 open PR, defaults; review workflow + audit + change notice to the other admin
  only, stale/bad refused; add + duplicate/non-current/unknown refused + reverse view + remove;
  disabled layer/report refuse writes, re-enable works; settings round-trips to version 3 +
  audit, bad cadence / stale version refused; data-reset plan keeps both tables). All passed.
- API test `k6-committee-policy-project-links.test.ts`: the live list and its counts; the 403
  for a reader without the reports view; the review workflow (401 step-up, 409 stale version,
  audit row, change notice to the other System Admin only); both settings (bad cadence 422,
  stale version 409, save + restore); the layer (empty project, add 201, duplicate 422, missing
  record 404, reverse view on both sides, remove 200). The suite restores every state it
  changes, so it is re-runnable.

## Steering committee link (item 11)
This report remains the policy mapping. The steering committee entity, its
inbox, quorum, voting and signed decision file live in migration 12340
(#4050) at `/steering-committee`, the sole decision place; this page
carries a referral link only, never a vote. The report payload carries
`steering_committee.route` (null when the `show_steering_link` setting is
off) and every policy row carries `steering_committee_route`; the
`decision_levels` policy's owner path is `steering-committee`.

## Decision reference (rebuilt after #4050)

This report is a downstream reader of the one decision reference
(decision 429): `committee_policy_links_json()` reads
`steering_decisions.decision_ref` (migration 12340) and returns the latest
20 decisions as `steering_decisions` (`decision_ref`, outcome, status,
effect status, binding, submission, project identity `project_id` with the
code as display only, the same evidence version `evidence_pack_sha256` the
decision was made on, recorded quorum votes and quorum settings snapshot,
read-only condition/task totals and closure-evidence counts from
`steering_actions`, decided-at, deep-link route) plus
`steering_decision_count`. List and count are filtered by the owner's
visibility door `steering_can_see(submission, app_actor())`, so a reports
reader who may not see a steering file receives neither its reference nor
its count; the counts are read-only and create no second committee,
quorum, vote or task engine.
Nobody mints a second number or types one by hand. Migration 10602 sorts
before 12340 in lexicographic order, so the read is late-bound behind a
`to_regclass`/column guard with dynamic SQL and returns an empty list until
12340 has applied. The `show_steering_link` setting gates the list exactly
as it gates the referral route: off means route `null`, `steering_decisions`
`[]` and count `0`. The page lists each `decision_ref` as a link into the
steering committee screen; the committee screen stays the sole decision
place.
