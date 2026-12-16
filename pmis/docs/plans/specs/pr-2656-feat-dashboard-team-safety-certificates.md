# feat(dashboard): team safety certificates in the alerts strip (FINAL-D3 follow-up, migration 1239, contract 0.15.1097) (BRN-04)

Spec note for PR #2656, written in the verification pass from the diff against its base branch (main). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: feat(dashboard): team safety certificates in the alerts strip (FINAL-D3 follow-up, migration 1239, contract 0.15.1097) (BRN-04)
- Base branch: `main`
- Migration: none
- Contract (`contracts/openapi.yaml`): unchanged
- Strings: no change

## Files
API:
Web:
## Tests
## Docs

## Wave5 audit note (2026-12-16)
The team-certificates implementation is already on main as migration 1239_dash_strip_team_certs (prisma + db/sql). This carrier's only code change reordered the localSignIn hybrid-mode list without adding or removing an entry, so it was dropped at restack to avoid regressing main's longer list. This carrier now carries docs only.
