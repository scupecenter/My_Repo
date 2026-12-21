# DB-M: Flow follow-up

Status: historical record. Its dated snapshot line was re-checked for the artifacts it names against main on 2026-12-18 and archived verbatim in [status-snapshots-2026-12-18.md](../archive/status-snapshots-2026-12-18.md); read the code and `sham/HANDOVER.md` for current behavior.

## Scope
The existing Pipeline card gains the animated Flow style and a Flow metrics tab. Rings remains the system default and List remains the phone default. Existing previews and node links remain. No new card, permission, grant, RLS rule or export route.

## A. Flow style
- Reuse the map milestone colour tokens, in workflow order.
- Each node has a steady stage-colour glow. Connectors carry moving dots in reading order, including RTL.
- An applicable stage pulses only when overdue-open sites / applicable sites is strictly greater than 0.20. Exactly 20%, zero denominator and unknown counts do not pulse.
- State text and signs remain, so colour and animation are not the only indicators.
- Reuse Settings > Appearance motion preference and operating-system reduced motion. Reduced motion keeps the glow, removes movement and pulse.
- Keep keyboard buttons, accessible names, current figures and site-list selection.

## B. Flow metrics tab, implementation pending
Inside the same card, alongside the pipeline view. Read existing dated facts only, no stored synthetic history and no external service.

Metric definitions:
- Weekly throughput: sites reaching On-Air per calendar week, with a partial-current-week label.
- Cycle time per stage: working days from the first recorded actual task start in the stage to its milestone completion, completed sites only.
- Lead time: working days from MS4 (RFI) completion to MS6 (On-Air) completion.
- Missing or reversed date pairs are excluded from duration statistics and reported as excluded, never treated as zero. Show sample size and no-data state.
- Reuse the dashboard date, scope, view, override and filter plumbing, without changing access semantics. No alternate access path.
- Settings configuration belongs with existing Dashboard settings. No parallel settings system. Keep the default pipeline view and default styles unchanged.

## Batches
1. Spec and Flow visual style, unit tests and EN/AR hints. No migration.
2. Existing-fact metrics and contract, using the existing dashboard fact path. Check migration numbers across all remote tips before reserving one, if needed.
3. Metrics tab and Settings configuration, integration tests and visual checks.

## Verification
Boundary tests at 20%, unknown/zero counts, reduced motion, RTL direction, node clicks and unchanged defaults. Later metric tests cover date bounds, week boundaries, sample sizes and excluded date pairs. Inspect desktop and phone renders before closing the visual batch.

## B implementation details
- ISO-style Monday to Sunday weeks, ending at the dashboard reference date; the last week is marked partial if its Sunday is later than that date.
- Throughput is distinct On-Air sites; a separate optional toggle uses approved task completions from the same fact set. Never sum the two units.
- Durations show the median, mean, included sample count and excluded pair count. Zero is valid only for a real same-day date pair.
- Stage cycle time uses the earliest actual start in the stage, not only the subset of tasks listed by a view. The stage and site set still follow the selected view.
- Settings: show metrics tab, weekly window 2 to 26 (default 12), offer the task-completions series. Pipeline remains the initially selected view. Motion still uses Appearance.
- SQL routines and adapters are prepared in migration 1379. Application-account execution is limited to dash_flow, flow_settings_json and admin_save_flow_settings. Existing dashboard/Settings guards stay in place.
- The isolated SQL fixture harness tests calculations only. Full PostgreSQL migration replay and real-role integration remain required in CI.

## Final UI checks
The Flow metrics tab is within the Pipeline card, with keyboard tab navigation and a labelled panel. The existing style selector still controls the pipeline view. Metrics keep no stale result across filter changes. Config writes use the existing reason dialog and versioned save. Demo data returns no dated samples instead of fabricated history. Pixel checks cover desktop EN and phone AR; the phone page has no horizontal overflow, while the Flow diagram scrolls inside its card.
