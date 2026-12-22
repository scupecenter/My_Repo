# Diagram two-way relations, batch A (API)

One-direction ownership moves, no behaviour change: shared leaf utilities move to
`common/` (job-hours, api-perf, thumbs, photo-stamp, ops-limits), file crypto moves
to `config/`, request context and the security log move to `auth/` (their owner),
and job-run recording moves to `jobs/`. Importers updated to the new paths.
