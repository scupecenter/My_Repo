# Critical path (CPM) with float

The site timeline computes a full critical-path analysis over the stage
dependencies: dependency types finish-to-start (FS), start-to-start (SS),
finish-to-finish (FF) and start-to-finish (SF), each with a lag in days
(a negative lag is a lead).

For every stage the analysis shows the early and late start/finish, the
**total float** (days it may slip without moving the project finish), the
**free float** (days it may slip without moving any successor), whether it
is on the critical path, and the variance against its baseline finish.
A what-if delay recomputes the network and reports the finish shift and
the stages that become critical. Nothing is saved and no workflow date
changes; dates still move only through the normal change flow.

The calculation is calendar-aware: with the working calendar, durations
and lags count working days only, skipping the configured weekend days
and holidays.

## Settings

The `planning.cpm` setting governs the analysis (migration 8107):
`enabled`, `recalculation` (`on_change`, `manual` or `nightly`),
`calendar` (`working` or `calendar`), `weekendDays`,
`nearCriticalFloatDays` (float at or below this counts as critical), and
the `showFloat`, `showBaselineVariance` and `allowWhatIf` display
switches. Stage links store their dependency type and lag
(`site_stage_links.dep_type`, `lag_days`); links drawn before this change
keep the previous behaviour (FS, lag 0).
