# Backups: weekly automatic restore tests (database copy and stored files)

Spec note for PR #841, written in the verification pass from the diff against its base branch (main). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: Backups: weekly automatic restore tests (database copy and stored files)
- Base branch: `main`
- Migration: none
- Contract (`contracts/openapi.yaml`): unchanged
- Strings: no change

## Files
API:
Web:
## Tests
## Docs
- `docs/changelog-fragments/2026-11-29-restore-test-timer-b1.md`

## Package 28 resolution (with #3898, 999950)
- Two layers, no scheduler conflict: these service units (no installer
  timers; cadence owned by Settings > Backup) test the infra
  restic/pgBackRest copies weekly; the
  Settings backup connector in #3898 runs its own weekly restore test of the
  newest destination object (local/S3/Drive) from the API scheduler. Each
  tests a different copy; both are lock-guarded one-at-a-time and record
  job_runs / last_restore, so neither double-reports the other.
- Connector activation (destination, sealed secret, schedule, retention,
  field mapping, conflict policy, complete delete) lives only in Settings
  (#3898, central catalogue tab 6, OFF by default). These infra scripts keep
  their server env files because restic/pgBackRest are server tools; no
  connector secret is read from env and no installer step activates the
  Settings connector.
- Repository reads retry with backoff (3 attempts, 5s/15s); a final failure
  is the dead letter (job_runs failed + System Log + alert). Pass/fail emit
  onto the one automation_event_outbox when it exists (guarded, deduped);
  no parallel queue.
