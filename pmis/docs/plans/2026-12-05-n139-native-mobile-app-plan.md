# N-139 plan: native mobile app

Status (checked against main 2026-12-09): 0 of 4 points executed, 4 open.

## Open points (checked 2026-12-09 against main 554222c87aaa)

- 1 Record decisions in the spec and STATUS.md (N-139, HOLD-MOBILE-APP rows): STATUS.md rows exist ("In progress"); owner decisions 1 to 8 not recorded as made
- 2 Option A or C: PWA increments as separate PRs: not started
- 3 Option B: native app PR chain: not started
- 4 Keep qc.web_upload_allowed ON until a native app is live: setting not found in code; only named in the plan


Spec: docs/plans/specs/n139-native-mobile-app.md

This PR is docs only. The plan below starts only after the owner's decisions 1 to 8 in the spec.

1. Record the decisions in the spec (this file's sibling) and in STATUS.md (N-139 and HOLD-MOBILE-APP rows).
2. If option A or C: plan the PWA increments (install manifest and service worker, then push, then the deferred scopes) as separate PRs, each with its own spec.
3. If option B: plan the native app as its own PR chain: ADR for the stack, `bearerAuth` scope and MSAL public client, the outbox and camera against the MB-02/03/04 contract, then distribution. Release HOLD-MOBILE-APP only then.
4. Keep `qc.web_upload_allowed` ON until a native app is live; its flip is an owner decision (spec, question 7).

Rollback: revert the commit. Docs only, nothing else to clean up.
