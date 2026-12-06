# Plan: Restack of #1543: conflict-free (base feat/rate-limits-in-database merged in)

Status: built and pushed as PR #2454; plan written from the diff after the fact, so it records what was done and adds no scope.
Head: `restack/1543`; base: `main`.

## Steps as built
1. dd52599e66 S-3 (migration 0912): ops limits rate.export_per_minute (10), rate.import_per_minute (10), rate.search_per_minute (60), 0 = no limit, enforced per person in the Master export start, the Master import upload and apply, and the global search (in-memory limiter, 429 + Retry-After, System Log row)
2. 92d1c1de7b S-3 nginx: per-address limit_req/limit_conn zones (conf.d/gsdn-pmis-limits.conf); the general API location gets 30 r/s burst 60 and 50 connections per address, and /api/v1/auth, /api/v1/email-in and /api/v1/public get the strict 10/minute zone
3. 83e3e6dac4 S-3 web: catalogue entries and EN/AR labels for the three rate limits in Settings > Security > Limits
4. 529e39f090 S-3 docs: ops/rate-limits.md, spec, HANDOVER line, Arabic changelog fragment
5. cdb2efde28 S-3: renumber the migration 0912 -> 0913 (0912 was taken by #861 while this was built)
6. 851f069f4c fix typecheck: the search rate limit read shadowed by the local limit variable; import it as opsLimit
7. 4c2e8a2456 fix test: historical-reapply starts more than ten imports a minute, the S-3 import limit is off for that file
8. dab6980c1b S-4: the rate limiter keeps its windows in PostgreSQL (migration 1380), not in the API process
9. 9f1224226f S-4: rate-limit table behind definer doors, data-reset coverage (migration 1459)
10. 978ab85a82 S-4: data-reset.md row for rate_limit_events (KEEP)
11. 9ebf261c96 S-4: renumber the rate-limit definer migration to 1460 (1459 is taken on eng17 and wh1)
12. 53f3051440 chore(db): drop approval-claim comment from 1460 rate-limit definer
13. d1f3c7abfe Rate limit store: contract history line 0.15.1380 (migration 1380 had none)
14. 6e7f67537f Rate limiter store: row security forced, access only through five definer doors (fixes RLS coverage, no allowlist change)
15. d3decbecf9 Repair the source files the union merge left syntactically broken: re-merged from the true merge-base (both sides kept, parse-checked, no duplicate declarations)

## Scope
- API files: 25; web files: 3; database files: 6; test files: 8; docs files: 9.
- Migration: yes, see the spec note. Contract: changed.

## Verification
- CI on the PR head is the check. Tests added or changed by this PR are listed in the spec note.

## Not done
- Work outside the files above.
- Merge order for stacked PRs is set by the base branch `main`; this plan does not change it.
