# Widget and KPI registry (ENG-26)

## Audit of the current implementations (read only, before any change)

| # | Where | What it defines | Source of the list |
|---|---|---|---|
| 1 | `db/sql/107_dashboard_settings.sql` `dashboard_settings_catalogue()` (patched by 112, 229, 259, 1234, 886) | dashboard cards per tab and the ten KPI thresholds | SQL function |
| 2 | `apps/api/src/dashboard/custom-widgets.*` + migration 886 (setting `dashboard.custom_widgets`) | custom metric widgets (register, filter, measure, chart); each is a card `custom_<n>` of the catalogue | setting + guarded writer |
| 3 | `apps/api/src/dashboard/dashboard-user-widgets.*` + migration 716/717 (`dash_user_layouts`, `dash_user_templates`) | per-user order, visibility, width, section of cards; named templates | tables |
| 4 | `apps/web/src/pages/dashboardLayout.ts`, `dashboardWidgets.tsx` | the layout model and the arrange panel (one model, used by 3 and by the global tab layout of 1) | web |
| 5 | `apps/web/src/pages/dashboardKpis.tsx` | seven discipline KPI tiles (Design, Procurement, Civil, TE, Handover, Power, Fiber) | hard coded in web |
| 6 | `apps/web/src/pages/dashboardCustomWidget.tsx`, `dashboardPins.tsx`, `dashboardHubCards.tsx`, `dashboardScorecard.tsx`, `dashboardOps.tsx`, `Dashboard.tsx` blocks | card renderers keyed by card code | hard coded in web |
| 7 | `apps/web/src/components/HubWidget.tsx` + `pages/DataHub.tsx` + `api/dataHub.ts` | Data hub widgets (`batches`, `template_changes`, `recent`, `health`, `admin`), on/off in Settings > Screens | web seed + setting |
| 8 | `HubWidget.tsx` + `pages/FinanceHub.tsx` + `api/financeHub.ts` | Finance hub widgets (`advances`, `invoices`, `controls`, `budget`, `outstanding`, `links`, `templates`) | web seed + setting |
| 9 | `apps/web/src/pages/settings/CustomWidgets.tsx`, `DashboardSettings.tsx`, `DataHubSettings.tsx`, `FinanceHubSettings.tsx`, `settingsWhereUsed.ts` | Settings screens that edit 1, 2, 7, 8 | web |

Findings: the card layout model (3 and 4) and the hub widget shell (7 and 8) are already single implementations. What was duplicated is the LIST of what exists (1, 2, 5, 7, 8 each kept its own) and the labels, with no link from a widget or tile to the register it reads.

## Design

One registry, `widget_registry_json()` (migration 3090): entries `{code, kind, surface, label_en, label_ar, register_key, unit, defined_in}` for kinds card, kpi, tile, custom, hub_widget on surfaces dashboard, data_hub, finance_hub. Cards and KPIs come from the catalogue (1), custom widgets and their register from the setting (2); tiles and hub widgets are listed in the function. No table, policy or role is added.

One engine, `apps/web/src/lib/widgetRegistry.ts`: `resolveWidgets`, `registryLabel`, `registryOn`. Switch OFF or registry not loaded: every list is returned unchanged (same reference). Switch ON: the list is put in registry order; items the registry does not know stay after, in their own order. The engine never drops, adds or opens a widget.

Switch: setting `dashboard.widget_registry`, OFF by default, `PUT /settings/widget-registry` (System Admin, reason, If-Match, audited), card in Settings > Dashboard that also lists every entry and its register.

## Interface (published)

- `GET /widget-registry` (dashboard module view) -> `{enabled, version, updated_at, updated_by, entries[]}`.
- `PUT /settings/widget-registry` `{enabled, reason}` + `If-Match`.
- SQL: `widget_registry_enabled()`, `widget_registry_entries()`, `widget_registry_json()`, `admin_save_widget_registry(boolean,text,integer)`.
- Web: `useWidgetRegistry()`, `resolveWidgets(reg, surface, kinds, items, codeOf)`, `registryLabel(reg, surface, code, lang, fallback)`.

## Proof that the per-user layout and the card renderers are already one model

- Per-user layout (3): migration 716 validates card codes against `dashboard_settings_catalogue()` (716 lines 11, 49, 153), the same catalogue the registry reads. It has no second catalogue.
- One layout resolver: `effectiveLayout()` in `dashboardLayout.ts` is called from exactly two places, `Dashboard.tsx` (the page) and `dashboardWidgets.tsx` (the arrange panel).
- One renderer map: `orderBlocks()` in `Dashboard.tsx` is the only place that turns a card code into a block; custom widgets join it from the same catalogue (`custom_<n>`).
A card added to the catalogue appears in the registry, the layouts and the page with no other change.

## Wired

Data hub and Finance hub: grid order and every widget title (`HubGrid`, `HubWidget`, budget card). Dashboard KPI tiles: order and names. Registry labels equal each screen's own EN/AR strings, so the switch changes no wording. Dashboard cards and custom widgets already read the one catalogue (1 and 2), so they are the registry's source, not a second list.

## Permissions

Safest choice taken on each question: read needs the same right as the dashboard catalogue; the switch is System Admin only; the engine cannot show or open anything. No table, RLS, role or permission key is added.
