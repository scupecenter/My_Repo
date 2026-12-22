# C2-7 — Live values, impact and "where used" for settings (combined proposal v2)

Items: ر-7 (live values on the group cards, with a source per value; impact text for the high-impact rows, under
each row) + P2-6 (impact map of each PMO setting: the projects it affects and the gates it feeds). No migration.

## Source-binding contract

`pmis/apps/api/src/settings/setting-impact.ts` is the single source of truth. Every live value is bound to one
source — a door or a query named there — so no card shows a value without a documented source. The impact text
of a high-impact row lives with the setting's definition there, never as free text in the UI, and is partly
derived from the same impact map as "where used". First coverage is the high-impact rows first (notification
policy, identity, operational limits, retention), then the rest; a binding whose source is not pinned yet is
listed with its source and a null value, never with an invented number.

| Tab | Source | Value |
| --- | --- | --- |
| sla | `sla_rule_sets` | rule sets, and how many are published (`published_by` is not null) |
| workflow | `workflow_versions_json()` | the number of workflow versions |
| registers | `register_definitions` | enabled registers the caller may view |
| documents | `document_types` | document types, and how many need review |
| data | `settings` + `settings_scoped` | global settings keys, and scoped rows |
| mail | `mail_policy_json()` | whether mail is on, and enabled mail kinds |
| alerts | `expiry_radar_json()` | expiry sources switched on, of all sources |
| security | `log_retention_json()` | security log days kept (floor 365) |
| screens | `ui_features_json()` | interface feature sections configured |
| access | `users` | active users |
| identity | `ui_identity_state()` | the default brand |

## Endpoints

- `GET /settings/group-values[?tabs=sla,alerts]` — one aggregated call (no call per card). Returns `{ tabs: { <tab>: { source, derives, kind, value } }, impacts: [...] }`. Each door read is wrapped so a refusal is a null value, never a failure of the whole call; a value the caller may not see is null and the card shows no value line.
- `GET /settings/:key/where-used?scope=portfolio&limit=50&offset=0` — the impact map of one setting: the effective value (via `settings_resolve`, migration 9152), the projects it affects with `inherited` / `overridden` per project (from the scoped layers; the portfolio itself is the global/system layer), and the gates it feeds (declared in the registry; the PMO group binds them to real gates). Paged for large portfolios. Requires `admin.settings` view.

## "Where used" for PMO settings (first coverage)

`pmo.type` (portfolio board, stage gates), `pmo.evm.warning_threshold` and `pmo.evm.critical_threshold` (EVM gate),
`pmo.gate_policy` (stage, benefits, risk gates). Projects are resolved live from the scoped layers; per-project
region filtering applies once projects bind to regions (#2488). PMO settings and the `pmo.*` keys themselves are
built by the PMO group (S2-4/S2-5); this PR codes against the specified contract — a key not set yet resolves to
a null effective value, never an invented one.

## Web

- `apps/web/src/api/settingsLiveValues.ts` — `useGroupValues`, `useSettingWhereUsed`, `formatGroupValue`.
- `SettingsIndex` cards show the live value line when present (`settingsLive.*` in `i18n/en.json` + `ar.json`).
- `TabFrame` renders `SectionImpacts` after `WhereUsed` (`settings.impact_title`): what changes, what it
  affects, when it takes effect.
- `PmoWhereUsed` renders the projects (linked to the scoped settings list) and the gates for one PMO setting.

## Tests

- `pmis/apps/api/test/settings-live-values.test.ts` — registry contract: every tab bound, every impact bilingual
  with an affected surface and an effective time, every PMO key covered with gates and a projects note.
- `pmis/apps/web/src/api/settingsLiveValues.test.ts` — the card line for each value kind, and null when hidden.
