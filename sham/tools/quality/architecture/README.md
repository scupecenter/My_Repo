# Architecture boundary gate (C4-20261215-02/03/04/07/08/09)

Check and documentation only; never part of system operation.

Run from the repository root:

    node sham/tools/quality/architecture/check-architecture.mjs

It fails on: a web import from the API tree; a shared twin in
`sham/packages/contracts/src/shared/` drifting from its API source (the twins
are byte-identical mirrors, the same pattern as the SQL mirrors, because the
API build `rootDir` cannot yet import the contracts package directly without
changing the installed `dist/` layout); ARCHITECTURE.md snapshot drift or a
phantom queue/cache claim; `app.module.ts` growing past its import ceiling;
new raw SQL outside `db/` and `engines/` beyond the shrink-only baseline in
`baseline.json`; a new direct PMO to DbService import beyond the baseline, or
engines importing PMO; an unresolved relative import in api/web source
(generated Prisma client and generated OpenAPI schema exempt); and OpenAPI
paths differing from the generated `schema.d.ts` paths.

Baselines only shrink: when a change removes a violation, remove its baseline
entry in the same change (the gate warns about stale entries). Never raise a
baseline to make a new violation pass; route new database work through
DbCallService or an engine, and wire new areas through an area provider list
instead of growing the root module.
