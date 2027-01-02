# Settings-defaults review (PMO8-20261214-06)

Every PMO features section that ships off by default is classified once in
`pmo-features/settings-defaults.rules.ts`: safe read-only/reporting
sections (programmes, dependencies, roadmap, benefits, comments,
stakeholders, capacity) are recommended on; enforcement, AI, audit-package,
controlled-document, Monte Carlo, optimization and mandatory-lessons
sections need explicit admin activation; the external executive portal
stays off until explicitly granted. Turning a guarded section on without a
recorded admin activation is an error; an unreviewed section is flagged
instead of silently inheriting a default; a safe section left off is a
warning only. Stored settings remain the admin's choice — this review
never flips a stored switch by itself.
