# ENG-19 Unified RAG thresholds engine

Status: built (migration 4918, contract bump, draft PR).

## What
One shared RAG engine and one Settings home for every red/amber/green threshold of the product.

- One engine: `rag(value, thresholds, direction)` gives one of `green`, `amber`, `red`, `none`. It exists twice with identical semantics: SQL `rag_colour(numeric, numeric, numeric, text)` for the database and every server-side consumer, and TypeScript `rag()` in `apps/web/src/lib/rag.ts` for the web. One vocabulary: green/amber/red/none.
- One home: Settings > RAG thresholds. Every threshold context is one row: `enabled` (off by default), `green`, `amber`, `direction` (fixed per context, shown not edited). Stored in the guarded setting `rag.thresholds`; the write is `admin_save_rag_thresholds` (admin.settings edit for all regions, a reason, If-Match, one audit row `rag_thresholds_update` with before and after) — the same door shape as dashboard.progress_rag.

## The five existing implementations, migrated
1. **Task/kanban SLA colour.** `sla_colour(elapsed, min, max)` becomes a thin wrapper of `rag_colour(..., 'lower')`; every caller (task views, boards, my work, approvals, exports) keeps working unchanged. The thresholds stay per SLA rule (Settings > Workflow > SLA rules already edits them), so there is no new context; the unification is computational.
2. **dashboard.progress_rag.** The three figures are the contexts `progress_spi`, `progress_gap`, `progress_velocity`. Stored values and their on/off flags are carried into `rag.thresholds`. `progress_rag_json()` and `admin_save_progress_rag()` remain as adapters over the unified store, so the existing endpoint, screen and audit action name are unchanged. These three keep their legacy rule: a figure is coloured only while enabled.
3. **Dashboard KPI colours (F20).** The ten catalogue KPIs are the contexts `kpi_*`. `dashboard_settings_json()` overlays the thresholds from the unified store; `admin_save_dashboard_settings` still validates and audits the whole dashboard config but routes the thresholds part through the unified merge, so there is one home and the every-catalogue-KPI rule still holds. The pure `kpiColour()` delegates to the engine.
4. **contractors.performance.** The four measures are the contexts `contractor_snag_overdue_pct`, `contractor_snag_return_pct`, `contractor_quality_fail_pct` (lower is better: green/amber = the old amber/red) and `contractor_contract_expiry_days` (higher is better: green/amber = the old amber/red). `min_sample` stays in `contractors.performance`. The threshold doors adapt over the unified store. The report vocabulary becomes green/amber/red/none (`ok` -> `green`, `insufficient` -> `none`); the levels are computed through the engine.
5. **Risk bands (N-077).** The context `risk_matrix` (direction lower, defaults green 4, amber 9) feeds both copies of the bands. `low` is a score at or below green, `medium` at or below amber; `high` (up to 16) and `critical` (20 and above) stay structural to the 5x5 matrix. Band tones come from the engine: low green, medium amber, high red, critical red and bold. `apps/web/src/lib/riskBands.ts` and `apps/api/src/dashboard/dashboard-extras.rules.ts` both derive from the resolved context instead of two hard-coded lists.

## New applications (every context off by default; nothing changes on deploy)
- **Site health**: contexts `site_tasks_late_pct`, `site_open_snags`, `site_docs_missing_pct`, `site_sla_breach_pct`. The sites board payload gains `health`: the worst of the enabled component colours for the site (none are ignored; a site with no enabled, computable component has `null`, no chip). Shown as a chip on the sites board cards.
- **Region rollup**: each board region gains `health`: the worst of its sites' health colours. Same off-by-default rule.
- **Milestone**: context `milestone_late_days` (lower is better, days past the planned date). Dashboard milestone pipeline rows are coloured through the engine when enabled.
- **Register rows**: the existing per-register rules gain an optional `rag` rule `{field, green, amber, direction}`; a register list cell of that numeric field is coloured through the engine. The thresholds live on the rule itself (like SLA rules), the engine is shared.
- **Warehouse**: contexts `warehouse_receive_rate` (higher is better, the share of the period's receipts that name a Procurement order, in percent) and `warehouse_stock_shortage_pct` (lower is better, items under their reorder point in percent). The dashboard stock card and the warehouse stock table show the colour when enabled.
- **Warehouse**: contexts `warehouse_receive_rate` (higher is better, receipts naming a Procurement order, received against ordered in percent) and `warehouse_stock_shortage_pct` (lower is better, items under their reorder point in percent). The dashboard stock card and the warehouse stock table show the colour when enabled.
- **Contractors**: the scorecard and the dashboard ops contractor section read the same four contexts (migration 4 above).
- **Alert rules point at the same thresholds**: the `kpi_threshold` rule kind accepts a missing `value`; a rule without a value fires at the KPI's shared RAG edge (below the green edge for `below`, above it for `above`), so an alert follows the thresholds the admin edits in one place.

## Carry-over
The migration seeds `rag.thresholds` once (idempotent): progress figures with their saved values and flags, the ten KPIs with their stored dashboard thresholds, the four contractor measures with their saved pairs converted, and the risk matrix with the current bands. Nothing is recoloured and nothing is reset on deploy.

## Rules (nothing new)
- No new table, no grant, no permission change: one guarded settings key, read needs a signed-in actor like the other threshold readers, the write is the existing admin.settings door.
- The engine never stores anything; colours are worked out when a figure is drawn.
- Settings UI is EN and AR (Fusha), works on phones, reuses the ProgressRag editor pattern (rows, suggest button, reason dialog, UnsavedGuard).

## Plug-in interface (for N-133, N-137 and later work)
- SQL: `public.rag_colour(value, green, amber, direction)`, `public.rag_contexts_resolved()` (effective per-context thresholds), `public.rag_catalogue()`.
- API: `GET /settings/rag-thresholds` (catalogue + stored + effective), `PUT` with If-Match and reason.
- Web: `apps/web/src/lib/rag.ts`: `rag()`, `RAG_TONE`, `worstOf()`, `useRagThresholds()` in `apps/web/src/api/ragThresholds.ts`. `lib/progressRag.ts` keeps its exports as adapters.
- A new context is one row in `rag_catalogue()` (a migration), nothing else.

## Code
Migration `4918_rag_engine` (+ byte-identical mirror `db/sql/4918_rag_engine.sql`); API module `apps/api/src/settings/rag-thresholds.*`; adapters in dashboard-settings, progress-rag, contractor-performance, dashboard-extras, kanban; web `lib/rag.ts`, `api/ragThresholds.ts`, `pages/settings/RagThresholds.tsx`, SitesBoard/Pipeline/dashboardStock/Warehouse/Register chips; EN+AR keys `ragt.*`. Tests: `apps/api/test/rag-thresholds.test.ts`, web `lib/rag.test.ts`, `pages/settings/ragThresholds.test.tsx`, updated risk band and contractor tests.
