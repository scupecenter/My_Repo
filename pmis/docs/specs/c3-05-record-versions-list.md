# C3-05 Record versions list in the record drawer

Status: built in this PR (web only, no contract change). Source: deep review area 3, C3-05 (verdict: execute).

## Requirement
A user could create a new version of an approved record but never see the versions. The versions list (`GET /registers/{key}/records/{id}/versions`, already live) shows in the record drawer and the record page.

## Decision
- History tab of every register record: a "Versions" block above the steps, newest first. Each row: `v<n>`, the state, "In force" on the approved version in force, and "Shown" or an Open button for the others (opens that version in the same drawer).
- Same visibility as the record (the server already filters by region). No new permission, endpoint, setting or migration. Creating a version is unchanged.
- Covered: all registers (the drawer and the record page share `RegisterRecordBody`), EN and AR. Excluded: a field-by-field comparison of two versions (the change log below the steps already shows field changes).

## Verification
`registersRealShapes.test.tsx` (new-version test lists both versions in the History tab, marks the one in force, offers Open). Rollout: web only; revert the PR to undo.
