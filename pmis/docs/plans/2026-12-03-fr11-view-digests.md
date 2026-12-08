# Plan: view subscriptions and digests (FR-11)

1. Migration 1163 and mirror: table `view_subscriptions` with row security and a limit of 20 per person, functions to subscribe, unsubscribe, list and post a digest; data-reset keep list updated.
2. API: `GET /me/view-subscriptions`, `POST /me/view-subscriptions/digest`, `PUT` and `DELETE /saved-views/{id}/subscription`.
3. Web: digest selector in `SavedViews.tsx`; `ViewDigestRunner.tsx` in the shell posts the counts of due subscriptions, counted as the signed-in person.
4. Tests: API `view-subscriptions.test.ts`, web `viewSubscriptions.test.tsx`, `localSignIn.test.tsx` route list.
5. Not in this change: saved views of screens without a counter endpoint (follows the shared table kit, FR-12).
