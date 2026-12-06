# FT-32 App marketplace (design)

Status: design written first, built in slices on branch `build/ft32-app-marketplace`. The original proposal (Report 2) could not be found; this follows the owner's decision rule: build in full, safest, most complete, most correct, all features, all settings. Any slice that adds a table, a permission key or a public endpoint is merge-held for the owner.

## What it is

One Settings screen, Settings > Screens > Marketplace, where a System Admin sees every optional part of the system as a card, reads what it does, and turns it on or off. It is a catalogue and a switchboard over mechanisms that already exist. It adds no new way to store a switch.

## Catalogue (read from what exists, not typed twice)

| Kind | Source of truth | On/off today |
| --- | --- | --- |
| Built-in module | `permissions/catalogue.ts` module list | grants decide who can use it |
| Custom register | `register_definitions` (`is_custom`) | `enabled` (a hidden one, `is_active` false, reads off) |
| UI feature | `ui.features` sections (Settings > Screens > Interface) | the section's own switch (all new automatic options OFF by default) |
| Optional module with its own switch | module settings (Meetings, Weather overlay, Warehouse valuation, Collaboration) | each module's own switch |

Each card shows: name (English and Arabic), one-line purpose, kind, state (on, off, restricted), who may use it (from the grants, read only), the Settings screen that configures it (a link), and the audit trail of the last change.

## Rules

1. The marketplace never stores a switch of its own. Turning a card on or off calls the owning setting through its existing route, with its reason, If-Match and audit row. One truth, no drift.
2. Off means hidden from the menu and refused by the API by the owning mechanism, never a cosmetic hide on its own.
3. Cards the caller may not change are shown read only with the reason (no hidden cards, no silent gaps).
4. Search, filter by kind and state, Arabic RTL and English, keyboard, narrow screens through the shared table kit.
5. Data is never deleted by turning a card off.

## Slices

1. DONE (contract 0.15.5070): read-only catalogue endpoint `GET /settings/marketplace` (no table): merges the four sources above into one list. Contract entry, docs match code (RULE-63).
2. DONE: the Settings screen (Settings > Screens > Marketplace) with search, filters by kind and state, card states, the read-only note and links to each owning screen. Arabic RTL and English; the built-in module names reuse the menu's translations.
3. DONE: on/off for sources that already expose a switch route (custom registers via `PATCH /custom-registers/{key}` (`is_active`) and `POST /custom-registers/{key}/enable`, ui.features sections via `PUT /settings/ui-features`, module switches via `PUT /settings/weather`, `PUT /settings/integrations/outbound/enabled` and `PUT /admin/document-search-index/ocr-enabled`), each through its existing route with the required reason dialog; the marketplace never calls a route that does not already exist.
4. DONE: menu and API gate reading the same state — verified, no new code: every owning mechanism already gates on the same stored state the catalogue reads (Shell filters the field/timesheet menu entries through the same ui-features hooks; the register catalogue query filters `is_active AND enabled`; the weather forecast DB function returns no rows while off; `outbound_enabled_now()` gates deliveries; the OCR pass reads `documents.ocr_enabled`; each mutation hook invalidates its own query keys, including the register definitions, nav and permissions). One mock fidelity fix: the marketplace mock's OCR card now reads the shared `ocrEnabledNow()` state instead of a hardcoded `false`.
5. DONE: tests — catalogue merge and state mapping (API `marketplace.test.ts`, including a view-only delegate read-only), each switch route (weather, ui features, outbound, OCR, custom register enable/hide), RTL render in Arabic, and the no-permission read-only render via the `setMarketplaceReadOnly` mock knob.

New-table, permission-key or public-endpoint parts, if any appear while building, are split out and merge-held.
