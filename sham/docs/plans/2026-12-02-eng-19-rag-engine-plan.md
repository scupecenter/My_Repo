# Plan: ENG-19 unified RAG thresholds engine (2026-12-02)

Spec: `docs/specs/eng-19-rag-thresholds-engine.md`. Branch `feat/rag-thresholds-engine` from main, draft PR, migration range 4918-2919 (4918 used).

## Steps
1. Migration `4918_rag_engine` + mirror `db/sql/4918_rag_engine.sql` (byte-identical):
   - `rag_colour(value, green, amber, direction)` (immutable engine);
   - `rag_catalogue()` (the closed context list, grouped);
   - `rag_thresholds_json()`, `rag_contexts_resolved()`, `admin_save_rag_thresholds()`, `rag_thresholds_merge()` (guarded shared writer, audit);
   - guard `rag.thresholds` against direct writes (settings_guarded_keys pattern of 0072);
   - seed carry-over from `dashboard.progress_rag`, `dashboard.settings` thresholds, `contractors.performance`; risk defaults;
   - `sla_colour()` -> engine wrapper;
   - adapters: `progress_rag_json()`, `admin_save_progress_rag()`, `contractor_perf_thresholds_json()`, `admin_set_contractor_perf_thresholds()`, `dashboard_settings_json()` overlay, `admin_save_dashboard_settings` thresholds routing;
   - `kpi_threshold` alert rules: `value` optional, shared-edge fire in `alert_rules_kpi_run`;
   - register rules: optional `rag` rule shape accepted per register;
   - sites board health: SQL helpers computing per-site component colours and worst-of, region worst-of.
2. API: `settings/rag-thresholds.{controller,service,schema}.ts`; contractors levels vocabulary green/amber/red/none; board/pipeline/stock/register payloads gain RAG fields computed through the engine.
3. Web: `lib/rag.ts` (engine, RAG_TONE, worstOf, band derivation); `progressRag.ts` and `riskBands.ts` become adapters; `api/ragThresholds.ts`; `pages/settings/RagThresholds.tsx` grouped editor + route + nav; chips in SitesBoard (site + region), dashboard pipeline, dashboardStock, Warehouse stock table, Register list rag cell.
4. i18n EN+AR (`ragt.*` + changed vocabulary keys), Fusha Arabic.
5. Contract: openapi paths + history line, `npm run gen:api`.
6. Tests: API engine/adapters; web engine lib, settings screen, updated band/contractor tests; scoped tsc; affected vitest suites.
7. Docs: this plan, the spec, HANDOVER row (newest first), Arabic changelog fragment.
8. Push (non-force, pacing), draft PR with spec summary, Rollout section, plug-in interface section, and the new keys/tables/grants list (one settings key, no tables, no grants).

## Verification
- Engine semantics identical in SQL and TS (shared cases in both test suites).
- Nothing changes on deploy: all new contexts off; migrated consumers read the carried values (tests assert old screens show the same numbers).
- `sla_colour` wrapper returns the historic colours for the known cases.
