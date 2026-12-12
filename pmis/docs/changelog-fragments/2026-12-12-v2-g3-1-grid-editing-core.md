## feat: grid editing core — writeCells, bulk_action_id, undo, guards (G3-1)

### Added
- Migration 10010: `audit_log.bulk_action_id` (ADR 0006 item 3) + index; `reg_audit` reads the transaction-local `app.bulk_action_id` setting; `log_audit_read` filters the column (keeping the `after` fallback); `ui.features` gains the `grid_menus` section (`totals`, `paste_max_cells` default 5,000).
- `PATCH /registers/:key/records/:id` accepts an optional `bulk_action_id` (validated uuid; a PATCH with only a bulk id is refused).
- Shared write core `apps/web/src/lib/writeCells.ts` + hook `useWriteCells`: one PATCH per record, one shared bulk id, per-cell skip reasons, size limit + progress + cancel, pre-confirm above 100 cells, one-step undo by record id, frozen-baseline (approved = frozen) and workflow/gate guards.
- Arabic paste conversion `apps/web/src/lib/rangePaste.ts` (Eastern Arabic digits, `٫`/`٬`, trailing `%`, ISO-only dates with a clear rejection reason, Arabic/English list labels) and `rectCells` in `rangeClip.ts`.
- `grid_menus` in the web `ui.features` seed + `useGridMenus()`; `gridEdit` i18n keys (Arabic + English).
- Tests: vitest for `rangePaste` / `writeCells` / `rectCells` / the hook (MSW), API tests for the bulk-id round-trip and the `grid_menus` section (incl. updated exact expectations in `ui-features.test.ts`).
- Spec `docs/plans/specs/grid-excel-features.md`.

### Decisions / verified facts
- The `NULL::uuid` / `NULL::text` in the registers update call are the site id and record type, NOT bulk slots (verified against the `reg_save_record` definition) — hence the transaction-local setting instead of a new function parameter.
- Paste into a frozen baseline is BLOCKED: an approved record is the frozen baseline on main (no separate baseline object exists yet); change goes through a new version / change control only.
- One `rangeedit` key for copy + paste + fill; ISO dates only in phase 1.

### Follow-ups (not in this PR)
- `contracts/openapi.yaml` + regenerated `web/src/api/schema.d.ts` gain `bulk_action_id` on the record PATCH and the `grid_menus` section (with the totals endpoint in G3-2); the web carries the section via an intersection type until then.
- Paste/fill UI wiring in Register.tsx lands in G3-3 on top of this kernel.
