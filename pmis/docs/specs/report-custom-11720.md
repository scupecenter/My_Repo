# Customized Reports, citations, Ask presence (11720)

Carrier: Report Center ready reports. Conversational building lives in the
report-AI carrier, which consumes this preview; no parallel engine.

## Overlap resolution (no parallel build, nothing closed)
- Source governance / certification / lineage: its own carrier; publish here
  is a definition state, certification stays there.
- Scheduled reports and alerts: delivery, retries and alerts stay there;
  this carrier stores only the schedule definition and next slot.
- PMO metrics dictionary and OData: consumed as a ready-report source; no
  metric is defined here.
- Report layout designer: layout options are consumed; the designer surface
  stays there. Note both carriers use a `report_designs` table name for
  different option stores; union at merge must keep one table per store.
- Ready library, PDF, send, schedules, settings, company contacts: delivery
  and contacts stay there; ready/run/designs/advanced/custom stay here.
  Shared service/controller/catalogue files union into one class at merge.
- Reports settings, source index and library: settings/source/library stay
  there; `reports.custom` is a separate guarded key consumed by preview.

## Evidence labels
Only three labels are used in reports about this work: recorded design
agreement, static code evidence on an exact head, and verified operational
acceptance. A failing, neutral or conflicting check is not operational
acceptance; operational acceptance requires a fully green CI on the exact
head and a re-audit of that head.

## Exact-head audit fixes
- An enabled admin catalogue key (11010) resolves through one definition
  resolver, so it runs, designs, compares, packs and joins like a built-in;
  every admin save is a new stored definition version and a run pin
  (`definition_version`) to any other version is refused.
- PMO metrics and the board pack intersect the requested region with the
  caller's membership regions; a restricted caller never receives an
  all-regions aggregate. A cached snapshot is served only after the current
  grants, regions and advanced switches are re-checked.
- The board pack (11619) is its own assembled report over the catalogue,
  off by default (`GET/PUT /reports/board-pack/settings`), never the PMO
  metrics report again; required sections that cannot be read or were not
  written are named in `missing_required`.
- Data-change proposals are visible to `approve_data` holders; decisions
  follow one state machine (proposed -> approved -> executed, proposed ->
  rejected, executed -> rolled back only when the compensating proposal
  executes), enforced in the service and the database door.
- Publishing is owner-only (or System Admin), never shares by itself and
  respects `share_enabled`; publish QC does not demand the read permission.
- `max_definitions_per_owner`, `max_versions` and `snapshot_retention_days`
  are enforced in the database doors. Ask settings carry show/hide,
  position, size, shortcut, excluded surfaces and mobile position; wide
  screens get a fixed header entry with a contextual panel, mobile/Connect/
  field a restricted bottom or navigation entry with a bottom panel, always
  by role permission and membership scope.

## AI-03 gap closure (2026-12-14)
- Aggregations (sum/count/avg/min/max) are executed deterministically per total and per group, cited with formula and timezone, and the chart series follows the first aggregation with its citation id; table, chart and narrative stay one run.
- `POST /reports/custom/plan` shows the query plan before execution (intent, grain, filters, timezone, joins, cost, definition version); preview marks the same plan executed with actual rows.
- `POST /reports/custom/drill` returns the records composing a cited total/group in the caller's scope with count/sums/aggregates and reconciliation against the citation; `drill_enabled` setting gates it.
- Version diff returns definition diff and result diff (count, group and sum deltas) with before/after plans, citations and QC.
- Template parameters (region, period, limit) narrow a definition at use time and never widen it.
- Schedule next slot is computed from the real cron expression in its timezone and invalid cron is refused; delivery, retries and recipient grant re-checks stay with the schedule carrier (#3989), PDF/send/settings/library with #3474/#3988, layout designer with #3940.
- CSV export guards spreadsheet formula injection; JSON export carries chart, narrative, QC and the citations appendix.
- A data-change proposal is one server-counted record with diff, impact and expiry (`data_change_expiry_hours`); an expired proposal cannot be approved for execution and must be re-proposed with a fresh diff. Publish approval and data approval remain separate kinds.

## Ask draft rounds (item 4)
- `POST /reports/custom/ask-draft` connects the one shared Ask (merged
  #1986, untouched) to ONE report draft definition in this service, by
  reference (`draft.id`) and version. The first round creates the draft
  (`draft` permission); each later round sends `draft_id` +
  `expected_version` and a columns/filters/grouping patch, checks the
  version (409 when it moved), saves the same definition as its next
  version (`edit_definition` permission) and re-previews it (`read`
  permission), so table, chart and narrative move together from the one
  run of the saved version. A filter patch replaces the same column+op,
  never stacks a contradictory twin; a shared draft stays read-only.
- The question is answered by the shared Ask service itself — its switch,
  caps, audit and scope — with the draft as its context entity and the
  round history carried over. While Ask is off there is no fallback
  engine: the preview answers from the draft definition alone and says so.
- An Ask round never publishes (`published: false`, kind stays `draft`),
  never writes source data, and neither requires nor grants the publish,
  propose-data or approve-data permissions.
