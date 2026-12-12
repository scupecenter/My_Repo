# PMO-13: PMO type setting (Supportive / Controlling / Directive / Strategic)

Status: built in this PR (contract 0.15.9629, migration 9629, mirror `db/sql/9629_pmo_type_settings.sql`). Decision PMO-D01 (approved by the owner).

## Requirement

The PMO type is a SETTING: Supportive, Controlling, Directive or Strategic. All features and all settings are available in every type — the type changes GOVERNANCE BEHAVIOR ONLY (who approves, whether compliance is mandatory, whether the office manages directly), NOT the feature set. No type lacks features or settings. The type starts in Controlling, is switchable at any time, and switching must not lose features or settings. This is the setting PMO-01/PMO-02/PMO-03 and every other PMO item read.

## The four types

| Type | Approval routing | Compliance mandatory | Direct management | Decision rights |
|---|---|---|---|---|
| Supportive | the project approves | no (guidance) | no | project |
| Controlling | the PMO approves | yes | no | PMO |
| Directive | the PMO decides | yes | yes | PMO |
| Strategic | the portfolio board approves | yes | no | portfolio board |

- Supportive advises: the project approves and decides; the PMO supports. Compliance is guidance, the office does not manage directly.
- Controlling approves: the PMO reviews and approves; compliance with the method is mandatory; the office does not manage directly.
- Directive decides and manages directly: the PMO decides, compliance is mandatory, the office manages the work.
- Strategic oversees the portfolio: the portfolio board approves, compliance is mandatory, the office does not manage directly.

Every governance record carries `gates_features: false` and `gates_settings: false`: no type ever hides a feature or a setting. Nothing in the system may gate a feature or a setting by PMO type.

## Default settings and decision rights

- Default type: `controlling` (seeded as the global setting `pmo.type` in the `settings` table; a missing or unreadable row reads as the default).
- Decision rights follow the table above: project (Supportive), PMO (Controlling, Directive), portfolio board (Strategic).
- Switching the type needs a reason and writes one audit row (`pmo_type_update`, entity `setting` / `pmo.type`, type before and after). The switch changes the governance behavior and nothing else.

## Built

- Database (migration 9629): `pmo_governance(p_type)` — the governance behavior of one type (pure table); `pmo_types_all()` — the four rows in order; `pmo_type_get()` — the effective type with its governance, its source (`global` or `default`) and the four types; `pmo_type_set(p_type, p_reason)` — the guarded write (`admin.settings` edit, reason, audited). All four are SECURITY DEFINER, owned by pmis_definer, PUBLIC revoked, EXECUTE for pmis_app. The `settings` row `pmo.type` is the global layer; its per-setting door owns it, as the scoped doors leave the global layer to its own doors. The 0072 trigger guards only `calendar.official_confirmed` and `mail.notification_kinds`, so `pmo.type` is unaffected.
- API: `GET /settings/pmo-type` (`admin.settings` view; returns the type, its governance, the source, the four types and `can_edit`) and `PUT /settings/pmo-type` (`admin.settings` edit, reason, returns the new type, its governance and the previous type). Canonical TypeScript definition in `apps/api/src/settings/pmo-type.ts` (`PMO_TYPES`, `PMO_TYPE_DEFAULT`, `PMO_GOVERNANCE`, `pmoGovernance`, `isPmoType`); the API test proves the TypeScript table and `pmo_governance()` agree on all four types.
- Web: Settings > Data > PMO type (`apps/web/src/pages/settings/PmoType.tsx`, route `data/pmo-type`, admin-only section), comparing the four types with their governance and switching with a reason. API hooks in `apps/web/src/api/pmoType.ts`; MSW handlers in `mocks/handlers.settings.ts`.
- Contract: `GET`/`PUT /settings/pmo-type` in `contracts/openapi.yaml` (operations `getPmoType`/`savePmoType`; schemas `PmoType`, `PmoGovernance`, `PmoTypeSetting`, `PmoTypeSaveInput`, `PmoTypeSaveResult`) and the generated `apps/web/src/api/schema.d.ts`.

## Consumers

- PMO-01 (portfolio / project / site structure), PMO-02 and PMO-03 read the effective type and its governance from `GET /settings/pmo-type` (web/API) or from `pmo_type_get()` / `pmo_governance()` (database) or from `PMO_GOVERNANCE` (API code). They read governance behavior only; they must not hide a feature or a setting by type.
- Settings search and where-used: `data/pmo-type` in `settingsWhereUsed.ts`; i18n keys `pmoType.*` and `settings.section_data_pmo-type` in `en.json` and `ar.json`.

## Not changed

No permission key, role or existing grant: the `admin.settings` screen already exists in the permission catalogue and both routes use it. No table, no trigger, no existing setting moves. No feature is gated by type, in any type.

## Governance limits (architecture P5, 2026-12-12)

Financial delegation bands (project/programme manager, PMO, portfolio board; currency; second-approver threshold), management-by-exception tolerances (cost %, schedule days, scope %, benefit %; escalate-to) and risk appetite/reserve (appetite, max single exposure, required reserve %, reserve-release authority) are complete settings in this carrier (`pmo.governance_limits`), edited on the same screen ar/en, reason + audit, If-Match version. Every enforcement switch is OFF by default; while OFF the check doors `pmo_delegation_check` / `pmo_tolerance_check` / `pmo_risk_check` answer `enforced=false` and nothing changes behaviour. Consumers call the check doors, never re-derive a limit (stage gates #3871 first).
