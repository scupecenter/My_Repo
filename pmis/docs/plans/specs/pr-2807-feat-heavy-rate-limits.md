# PR 2807: S-3 (migration 0912): ops limits rate.export_per_minute (10), rate.import_per_minute (10), rate.search_per_min

Status: built in this draft PR (branch `feat/heavy-rate-limits`). CI is the gate; nothing was run locally by the writer of this note.

## What the PR changes
- docs only

Migrations touched: 0.

## Commits
- restore localSignIn.test.tsx (previous commit wrongly replaced it with main's list)
- fix merge: localSignIn route list is main's list plus this PR's routes, in realApi order
- fix test: historical-reapply starts more than ten imports a minute, the S-3 import limit is off for that file
- fix typecheck: the search rate limit read shadowed by the local limit variable; import it as opsLimit
- S-3: renumber the migration 0912 -> 0913 (0912 was taken by #861 while this was built)
- S-3 docs: ops/rate-limits.md, spec, HANDOVER line, Arabic changelog fragment
- S-3 web: catalogue entries and EN/AR labels for the three rate limits in Settings > Security > Limits
- S-3 nginx: per-address limit_req/limit_conn zones (conf.d/gsdn-pmis-limits.conf); the general API location gets 30 r/s burst 60 and 50 connections per address, and /api/v1/auth, /api/v1/email-in and /api/v1/public get the strict 10/minute zone
- S-3 (migration 0912): ops limits rate.export_per_minute (10), rate.import_per_minute (10), rate.search_per_minute (60), 0 = no limit, enforced per person in the Master export start, the Master import upload and apply, and the global search (in-memory limiter, 429 + Retry-After, System Log row)

## Not covered
This note is derived from the diff and the commit subjects. Behaviour, defaults and owner decisions are those in the code and the PR description.
