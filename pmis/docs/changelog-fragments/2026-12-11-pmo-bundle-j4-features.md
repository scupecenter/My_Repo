# 2026-12-11 — PMO bundle J-4: the missing features H-01..H-16

## What is new

- **Programme management**: a programme groups any number of projects under one portfolio, with the programme status, its lifecycle phases and its manager, and programme-level rollup of projects and benefits.
- **Cross-project dependencies**: links between projects in their four types with lag in days, a dependency board, and impact propagation across the graph with cycle cutting.
- **Change control and change control board**: boards with named members, auto-numbered change requests, accept, reject, hold or cancel decisions, real execution of hold and cancel, baseline re-freezing, and a portfolio-level change log.
- **Portfolio-level Monte Carlo simulation**: correlated simulation with a fixed seed and deterministic results, with finish-date and cost distributions, fed from manual inputs or from actual data.
- **Portfolio balancing and optimisation**: portfolio scenarios with funded projects and values, and an optimisation run with a budget ceiling the selection never exceeds.
- **Capacity maps and resource forecasting**: weekly hour allocations, four-week heat maps, and future resource forecasting from the average of recent hours.
- **AI-assisted planning**: delay forecasting from progress achieved, suggested next actions, and a project-management assistant that summarises the status from live data; cost forecasting is not available yet and is recorded as such, with no fabricated number.
- **Stakeholders and communications**: a stakeholder register with an influence/interest scale, an influence/interest map, and communication plans with items, channels and frequency.
- **Audit and compliance report packs**: evidence packs for gates, approvals, the audit log and retention, sealed with a secure hash.
- **Interactive roadmap**: roadmap items with draggable dates inside scenarios, with applying the scenario to the dates.
- **Lessons learned**: recording lessons at the gate or at closure, a check that recording is mandatory, and automatic suggestions from recorded lessons.
- **Benefits realisation rollup**: rollup of realised benefits against target at portfolio level, with variances.
- **Comments and mentions**: linking comments and mentions to PMO records.
- **Controlled documents and gate evidence**: gate evidence linked to files, and controlled documents on a draft, then controlled, then superseded path.
- **Read-only executive portal**: grants for executives and funders to view programme and project counts, upcoming milestones and the latest benefits rollup.

## Settings

- The "Settings > Data > PMO features" page holds all behaviour switches and numbers in one versioned document, with a live dependency register showing which of the systems the features depend on exist and which are still absent. All switches are off by default except requiring a board decision and the automatic lesson suggestion.
- Architecture P5: explicit programme entity (sponsor, benefits owner, description ar/en, planned dates, budget) with portfolio-membership consistency and OFF-by-default programme settings.
