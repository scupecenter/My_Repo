# ML-06: the geo scan runs as a scheduled tick

Source: deep review area 5, row ML-06. Approved by the owner (Ahmed's standing approval for new functions and grants, relayed by main 2026-12-05).

## Problem
Images stored before the setting `media.geotag` existed, or that missed their upload scan, were read only when a settings admin pressed the scan (`POST` scan, 50 files at a time). The database functions behind it need that admin.

## Design
- Scheduler: a tick `media_geo_scan` in the hourly policy step of `JobsService` (the one scheduler loop), registered in `job_registry` (hourly; an admin can switch it off in Settings > Schedules). Up to 100 images per run, oldest first, in the job's own transaction with an advisory lock. Nothing happens while `media.geotag` is off. The run is a `job_runs` row with detail `{scanned, pending}` (ML-07).
- `GeoService.scanJob(tx, limit)` shares its core with the admin scan (`scan`), which keeps its rights and behaviour.
- Migration 6202, job-gated definer functions (owner pmis_definer, REVOKE PUBLIC, EXECUTE pmis_app): `media_geo_job_gate`, `media_geo_job_state`, `media_geo_pending_job`, `media_geo_put_job` (never replaces an existing row), `media_geo_scan_record` (one audit row `media_geo_scan_job`, no actor, via job, when files were scanned). Each answers only inside the signed job context named `media_geo_scan` with no signed-in person (`log_ctx_values()`); an admin, another job or a plain request is refused (`insufficient_privilege`). No grant on `media_geo`.
- Contract 0.15.6202 (additive, no endpoint change).

## Tests
`ml06-geo-scan-job.test.ts`: refusals for admin, admin in job context, another job, a plain request on every function; the job path; the registry row; no audit row for zero files.
