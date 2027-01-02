# M365 gap report (K-5, REP2-F1)

Status: built in this PR (migration 10601, contract 0.15.10601). Base item REP2-F1.
Proposal: `combined-proposal-v2.md`, K-5 — "M365 gap report".

## What already existed

The M365 SSO/SCIM implementation is complete on main and off by default
(migration 8109 presets `security.m365_sso`: enabled false, empty tenant,
OIDC/SAML/SCIM/JIT off, no allowed domains; spec
`docs/spec/m365-sso-scim.md`). Activation waits for the Entra app-registration
data; local sign-in stays the fallback. The live integration surface exists on
main (rechecked 2027-01-01): the merged SSO stack (migrations 9632-9634)
serves `GET`/`PUT /settings/m365-sso` and `/settings/sso` (with
test-connection), the web settings page `settings/SsoSettings.tsx` reads and
writes the live preset through `api/identity.ts`, and the SharePoint/OneDrive
files doors (migration 99966) report live Graph connection status. The former
stand-in-page gap is closed by that surface and is not seeded; the sign-in
stand-in routes exist only in the development sign-in mode. The former SSO
carrier #853 is closed unmerged; its unique items were transferred into the
merged stack (migration 9633). There was no report of what is still missing
in one place, checked live.

## What this PR builds

A gap report that is computed LIVE, never stored stale. The reader
`m365_gap_report_json()` evaluates every gap against the current settings
and the item statuses each time it is read:

- A setting gap is detected while its setting is missing and clears the
  moment the setting is fixed (no manual step, no stale row).
- A manual gap is detected until it is marked resolved.
- A resolved gap comes back the moment its setting breaks again (a manual
  gap stays resolved only while its detection says so — detection is
  recomputed, status is the workflow).

### The seven seeded rows (read off the spec and the live main state; 6 open gaps, 1 resolved)

| Key | Area | Severity | Detection | Carrier |
| --- | --- | --- | --- | --- |
| entra_registration | sso | critical | setting `tenant_id` empty | — |
| scim_not_configured | scim | high | setting `scim_enabled` off | — |
| allowed_domains_unset | sso | high | setting `allowed_domains` empty | — |
| saml_jit_off | sso | medium | setting `saml_enabled` off; JIT off | migration 4264 |
| no_test_signin | sso | medium | manual, open | migrations 9632-9634 / Entra activation |
| sso_carrier_unmerged | sso | high | manual, resolved | migrations 9632-9634 (merged SSO stack) |
| review_cadence_unset | report | low | setting `review_cadence_days` (default 30) | this report |

### Endpoints

- `GET /reports/m365-gap` (reports view): the gap list, the SSO state
  (enabled, tenant set, OIDC/SAML/SCIM/JIT, allowed domains) and the summary
  (total, detected, open, investigating, resolved). The web page
  `/reports/m365-gap` is linked from the Reports hub.
- `PATCH /reports/m365-gap/{key}` (settings-edit right, reason, step-up,
  If-Match version, audited as `m365_gap_item_update`): moves one gap
  through open / investigating / resolved. Reopening a gap notifies the
  System Admins (except the actor) when the report setting says so.
- `GET` / `PUT /settings/m365-gap-report` (System Admin, If-Match, reason,
  audited as `m365_gap_report_settings_update`): the report settings
  `m365.gap_report` (enabled, `review_cadence_days` 1–365 default 30,
  `notify_on_new_gap` default true). The settings live on the report page.

### Database (migration 10601)

- Table `m365_gap_items` (key, area, bilingual title/detail, severity,
  detection, setting_field, carrier_ref, status, status_note, updated_by/at);
  RLS on and forced (9152 pattern). Seeded with the seven rows above: the
  SSO-carrier row is seeded `resolved` (the stack is merged on main via
  migrations 9632-9634 and #853 is closed unmerged), while `no_test_signin`
  stays an open manual gap — test-connection exists on main, but no test
  account has signed in through SSO yet because the Entra app-registration
  data is still missing and the preset stays off.
- Reader `m365_gap_report_json()`, writer `m365_gap_item_set(...)`
  (version-guarded), settings reader/setter `m365_gap_report_settings_json()`
  / `admin_set_m365_gap_report(...)`.
- The data-reset plan keeps `m365_gap_items` (0361 pattern, patched in
  place — never redefined).

## What this PR does NOT do

- It does not activate M365 sign-in, register the Entra app, or change any
  M365 setting: activation still waits for the Entra app-registration data.
- It does not activate the live surface or duplicate it: the settings doors
  and page above stay the one place an admin sees and edits the connection.
- It does not add a committee or any other entity: the report is a read
  model over the settings and its own gap table.

## Tests

- Scratch Postgres 16: migration applied twice (idempotent); 5 behaviour
  checks (7 rows / 5 detected / 6 open / 1 resolved / cadence gap clear; detection follows the
  live setting; resolve + audit + reopen notice to the other admin only;
  bad status / bad cadence / stale version refused; settings round-trip to
  version 1 + audit). All passed.
- API test `k5-m365-gap-report.test.ts`: the live list and its counts; the
  403 for a reader without the reports view; the status workflow (401
  step-up, 409 stale version, audit row, reopen notice to the other System
  Admin only); the settings (bad cadence 422, stale version 409, save to
  version 1).
