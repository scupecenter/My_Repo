# Portfolio ordering and merge plan (Report 2, opportunity 7)

Process carrier only: this page orders the open-PR portfolio; it changes no code,
no settings and no defaults. Heads below were live-verified 2026-12-06 ~19:22 EET
and MUST be re-verified live (head, base, draft, checks) before any merge — a
head in this page is never merge proof. No merge before CI green on the exact
head plus auditor CLEAN. No deploy.

## Ordering rules (whole portfolio)

1. Holds first, never queued: Entra/M365 activation (registration data missing),
   auth/RLS/grants carriers reserved for the owner, destructive DROP carriers.
2. Foundations before dependents: migrations/schema and shared doors before the
   screens that call them; a stacked PR merges only after its base is `main`
   (or its predecessor merged and the base retargeted and rechecked).
3. One writer per surface: PRs touching the same file/module merge in sequence,
   each rebased/rechecked on the latest `main` after the previous merge; never
   merge two same-surface PRs from stale heads in one wave.
4. Contract before sender: an API door merges before (or with) the client that
   calls it, so no shipped client posts to a missing route.
5. Small, green, auditor-clean first within a wave; dirty/blocked PRs return to
   their lane for rebase/fix instead of blocking the wave.
6. After every merge: re-read the next PR live, rerun its checks on the new
   base, and only then merge. Branch deletion only after 100% merged proof.

## Report 2 lane F + opportunities 5/7 order

| Order | Item | Carrier (live 2026-12-06) | Gate |
|---|---|---|---|
| HOLD | F1 Entra sign-in | adjacent #853 OIDC (dirty), #3093 SAML, #3325 SCIM preset | Explicit blocker: Entra registration data; no activation carrier until supplied |
| 1 | F3 contract drift guard | #3384 ready, checks queued | CI + auditor; allowlist entries removed as promised routes land |
| 2 | Opp5 client-error receiver/alerts | 9113 carrier (this PR) | CI + auditor; merges before/with sender |
| 3 | F4 error boundary + sender | #3382 boundary, #3409 sender/reporting | Same `ErrorBoundary.tsx` surface: merge one, rebase the other on latest main, recheck; do not merge both from stale heads |
| 4 | F5/F6/F7 settings coverage/badges/no-UI registry | #3420 ready, checks queued | CI + auditor; SQL doors first, UI surfaces follow their doors |
| 5 | F8 My Labels entry | #1105 ready but stacked on `feat/shell-record-breadcrumb`, no checks on head | Retarget/rebase to `main` after predecessor, then CI + auditor |
| verify-only | F2 staff registry admin | #3410 ready, checks queued, completion lane may be concurrent | Do not push from this lane; owner/auth gate applies |

## Wave discipline

- Wave = one surface at a time; announce each merge with PR, merged_at and base
  from the live re-read.
- A red or queued check, a moved head, or a non-`main` base stops that PR only,
  not the portfolio; the next independent green PR proceeds.
- Rejected/duplicate carriers are closed only with their unique content proven
  present in the surviving carrier or on `main`.

## Ordered fixes inside the client-error carrier (Report 2, opportunity 5)

Apply and review in this order; each migration is additive and tighten-only,
mirrored byte-identically in `db/sql/`:

1. 9113: the receiver store (`client_error_reports`, `client_error_alerts`, both KEEP in the data reset) and its doors.
2. 9126: the daily quota per signed-in user.
3. 9337: the log text of a client error; the daily purge follows the System Log retention.
4. 9364: `client_error_purge()` refuses any caller except the signed job named `client_error_purge`; the service runs `purgeAll()` (log purge, then client error purge) under the `log_purge` gate.
