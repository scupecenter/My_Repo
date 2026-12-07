# N-139 plan: native mobile app

Spec: docs/plans/specs/n139-native-mobile-app.md

This PR is docs only. The plan below starts only after the owner's decisions 1 to 8 in the spec.

1. Record the decisions in the spec (this file's sibling) and in STATUS.md (N-139 and HOLD-MOBILE-APP rows).
2. If option A or C: plan the PWA increments (install manifest and service worker, then push, then the deferred scopes) as separate PRs, each with its own spec.
3. If option B: plan the native app as its own PR chain: ADR for the stack, `bearerAuth` scope and MSAL public client, the outbox and camera against the MB-02/03/04 contract, then distribution. Release HOLD-MOBILE-APP only then.
4. Keep `qc.web_upload_allowed` ON until a native app is live; its flip is an owner decision (spec, question 7).

Rollback: revert the commit. Docs only, nothing else to clean up.
