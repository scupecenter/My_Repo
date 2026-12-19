# FT-32 App Marketplace / سوق الإضافات (design)

Status: design written first, built in slices on branch `build/ft32-app-marketplace`. The original proposal (Report 2) could not be found; this follows the owner's decision rule: build in full, safest, most complete, most correct, all features, all settings. Security, tables and permissions are permanently approved under rule 3; no merge-hold for those.

## What it is

One Settings screen, Settings > Screens > App Marketplace (سوق الإضافات), where a System Admin sees every optional part of the system as a card, reads what it does, and turns it on or off. It is a catalogue and a switchboard over mechanisms that already exist. It adds no new way to store a switch.

## Catalogue (read from what exists, not typed twice)

| Kind | Source of truth | On/off today |
| --- | --- | --- |
| Built-in module | `permissions/catalogue.ts` module list | grants decide who can use it |
| Custom register | `register_definitions` (`is_custom`) | `enabled` (a hidden one, `is_active` false, reads off) |
| UI feature | `ui.features` sections (Settings > Screens > Interface) | the section's own switch (all new automatic options OFF by default) |
| Optional module with its own switch | module settings (Meetings, Weather overlay, Warehouse valuation, Collaboration) | each module's own switch |

Each card shows: name (English and Arabic), one-line purpose (English and Arabic), kind, state (on, off, restricted — restricted means live but grants limit who may use it), who may use it (from how the owner gates it, read only), the owning setting's live version and a compatibility note, the Settings screen that configures it (a link), and the last change through the owning route (from the audit log). A card's edit right is the right the owning route itself checks (`fields` edit for custom registers, `admin.settings` edit for the settings-table switches, System Admin for the OCR switch), and a card the caller may not change names that right in its read-only note. Cards are a fixed, equal-height column layout (one column on narrow screens, two from md, three from xl): a card is a short summary meant to be scanned, and wider rows would stretch the text past a comfortable line length; the actions row pins to the bottom so the buttons line up across a row. A custom register's switch uses the owner's own action names (show a hidden register, enable a draft, hide a live one) instead of a generic on/off.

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
6. DONE (contract 0.15.5071): the review completion — the restricted state on cards, Arabic names and summaries everywhere, who may use each part, the last change per card from the audit log, the owning version and a compatibility note, the per-card edit right checked against the card owner's permission (`owner_right`), the register switch named with the owner's own verbs (show / enable / hide) instead of a generic pin/unpin wording, equal-height cards with the actions row pinned to the bottom and the 1/2/3-column grid (justified above, covered by a test), and the standard name App Marketplace / سوق الإضافات in the texts.

7. DONE (contract 0.15.5072, migration 7221): the approved extras. E1 permissions disclosure per card; E2 External chip (weather and outbound; external/automatic OFF by default); E3 the global external kill switch `integrations.external_suspended` (default false, System Admin only, `GET`/`PUT /settings/marketplace/external-suspended`, If-Match, reason, audited `external_suspended_update`) gating `outbound_enabled_now()` and the weather due/forecast doors all at once (the OCR pass is local and is not gated); E4 uninstall data-policy line per card (disable/hide keeps all data, never deleted); E5 informational `depends_on` with a warning when a dependency is off (enforcement stays with the owners). Plus admin approval/role separation per card (owner right installs/removes with reason and audit; a System Admin separately controls the kill switch — no separate request queue or table), security-review/vulnerability-scan posture per card (SAST, secrets and dependency scans gate every release), version/compatibility/changelog and rollback (reverse switch through the same owning route) notes, on top of slice 6 restricted state, Arabic name/summary, who-may-use, last-change audit, owner permission per card and the standard name سوق الإضافات / App Marketplace.

8. DONE (migration 12423): install from file. A System Admin tests then installs a `sham-package/1` JSON package (a custom register or a language pack) from the Marketplace screen; the file's SHA-256 checksum covers every field except itself, no code from the file ever runs, and Arabic/English cannot be replaced by a pack. Installed packages are cards in the catalogue and can be enabled, disabled or wiped with a recorded reason and audit (`marketplace_packages_update`); wiping hides a package register and keeps its data. The registry setting `marketplace.packages` carries a stored version counter incremented on every save, so its If-Match value changes even for two saves inside one second. An enabled language pack is applied from the same screen (Apply loads its translations, switches the UI language and direction, and remembers the package), and the next start reloads it while it stays enabled; disabling or wiping it forgets the choice.

New-table, permission-key or public-endpoint parts, if any appear while building, are split out and merge-held.
