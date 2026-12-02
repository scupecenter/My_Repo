# External integrations completeness audit

Date: 2026-12-02. Scope: every surface where the product talks to, or is read by, an external system. Method: read of the current `main` tree (`pmis/apps/api/src`, tests, `pmis/docs`); each surface checked against the same completeness bar: off-by-default switch, secret handling, audit/logging, rate limits and timeouts, tests, docs, error states.

Completeness bar used for every row:

1. Off by default, configurable in Settings or server config.
2. Secrets stored encrypted or hashed, never returned by an API read.
3. Audit trail without the secret value.
4. Bounded behaviour: timeouts, batch sizes, retry policy, rate limits.
5. Tests covering the off state, the permission boundary and the failure path.
6. Ops or spec documentation.

## 1. Outbound webhooks (record events)

- Entry points: `settings/integrations/outbound` controller (admin only); delivery worker in `integrations/outbound.service.ts` on a 30 s tick, 10 s per-request timeout.
- Switch: off by default; a destination is enabled with an explicit reason (contract 0.15.475).
- Secrets: per-destination signing secret encrypted with the AES envelope helper (`encryptSecret`); API reads never return it; audit entries exclude it.
- Network safety: `isBlockedAddress` SSRF guard; https required (http rejected with 422); the URL is re-checked on every attempt because DNS answers change; redirects are not followed.
- Payload: 14 event kinds.
- Tests: `f20-dashboard-settings.test.ts` covers off-by-default, admin-only (403), https rule (422), secret-free audit, no delivery while off.
- Docs: `docs/spec/record-event-webhooks.md`, `docs/plans/2026-11-27-spec-d8-webhooks-email-out.md`.
- Gaps: retry/backoff schedule and dead-letter handling are implemented in the worker but not described in the ops docs; recommend one ops note covering the delivery lifecycle and how an operator reads failed deliveries.

## 2. SMTP mail

- Entry points: `mail/` module; all sending goes through the outbox (`outbox-mail.ts`); `noop-mail` fallback when unconfigured.
- Switch: off by default; without server config the noop sender is used and mail is logged, not sent.
- Secrets: SMTP credentials in server config only, never in the database or an API response.
- Transport: own client (`smtp.ts`); STARTTLS required with no downgrade; AUTH PLAIN/LOGIN; no external dependency.
- Privacy: sensitive-mail hiding keeps message content out of logs.
- Tests: `mail.test.ts`, `mail-policy.test.ts`.
- Docs: `docs/ops/new-device-mail-failure.md` covers the alerting path; the base mailer is covered in the D8 plan.
- Gaps: none blocking. Optional: a short ops note for the outbox retry schedule, mirroring the webhook note above.

## 3. Personal API tokens

- Entry points: `auth/token-routes.ts` plus `api-token-auth.service.ts` (migration 0890).
- Token shape: `pmt_` prefix; SHA-256 hash stored, plain token shown once.
- Authorization: deny by default; six read scope prefixes; GET/HEAD only; downloads and exports explicitly denied (`READ_DENY`).
- Tests: `api-tokens.test.ts`.
- Docs: `docs/spec/personal-api-tokens.md`.
- Gaps: none found against the bar.

## 4. ICS calendar feed

- Entry points: `me/calendar-feed` endpoints (`me.controller.ts`, `me.service.ts`); builder in `workflow/ics.ts`. Migrations 0600 and 1444 on `main`; the feed-kinds follow-up (migration 1530) is in review.
- Switch: off until the user turns it on; per-user; rotate replaces the link, revoke removes it.
- Secrets: 256-bit random token (43-char base64url), shown once, SHA-256 hash stored; the public read validates the token shape before the hash lookup.
- Read path: public GET by token, no session; returns the feed or null when the link is wrong, off or rotated.
- Tests: `calendar-feed.test.ts`, `my-work-ics.test.ts`.
- Docs: `docs/ops/calendar-feed.md`, `docs/plans/specs/d4-ics-feed.md`, `docs/spec/calendar-feed-kinds.md`.
- Gaps: the public feed endpoint has no request throttle. Token entropy makes guessing impractical, so the risk is low; a per-IP throttle on 404s would still be cheap hardening. No server-side per-feed fetch counter, so a leaked link in active use is invisible; a last-fetched timestamp in the status endpoint would make leaks observable. Both are optional hardening, not defects.

## 5. Web push

- Entry points: `push/` module (`push.controller.ts`, `push.service.ts`); admin status read at `admin/web-push`.
- Switch: off by default (`webPush.enabled` server config); subscribe refuses with 409 when unconfigured.
- Secrets: VAPID keys in server config; the public key is exposed only while enabled; the private key never leaves the server.
- Payload: fully opaque (`{type, url: /inbox}`); no site, task or record content in the push body; the inbox shows detail after sign-in.
- Bounded behaviour: 30 s dispatch tick, batch of 50, TTL 3600; subscriptions must be https endpoints with strict key-shape validation.
- Tests: `web-push.test.ts`.
- Gaps: no ops doc; stale-subscription cleanup behaviour (expired endpoints) is not documented. Recommend one ops note covering enablement, key rotation and cleanup.

## 6. BI / OData register feed (in review, not on main)

- Status: design and build exist on the M208 branch stack (draft PRs #1761, #1790, #1791, #1792, #1793, #1794, #1803); nothing on `main` yet.
- Design as specced: read-only OData per register, off by default per register, token-scoped access reusing the personal-token machinery of row 3, deny-by-default scopes, audit of reads.
- Recommendation: when the stack lands, re-run this bar against the merged result, with attention to query-shape limits (page size caps, `$select` allow-list) so a feed reader cannot pull whole registers in one request.

## 7. Microsoft 365 / OIDC sign-in (designed, not built)

- Status: not available yet; the sign-in path returns an explicit "not available yet" message for the employee-ID link. Design lives on spec branches.
- Completeness criteria for when it lands: off by default; tenant and client secret in server config only; no implicit account linking without the administrator-set employee ID; audit of first link and of every external sign-in; tests for the disabled state and the link flow; ops doc for tenant setup.

## 8. AI provider link (spec only, not built)

- Status: specification branches only (`docs/spec/ai-foundation.md` on the spec branches); no code on `main`.
- Completeness criteria for when it lands: off by default; provider key encrypted at rest with the existing envelope helper and never returned by API reads; outbound calls through the same SSRF-guarded, timeout-bounded path as webhooks; payload masking per the masking spec before anything leaves the server; audit of every external call without prompt or response content; budget caps; tests for the off state and the masking boundary.

## Adjacent surfaces checked

- Guest access (`auth/guest-routes.ts`): not an external integration, but an external-facing access surface. Deny by default with a route allow-list on top of the database role; downloads, exports, people lists, messages and settings are closed. No gaps found.
- Register-to-calculation feeds (`register-feeds.test.ts`): internal data flow, not an external integration. Listed here so the name is not mistaken for an external surface.

## Summary

On `main`, all five live external surfaces (webhooks, SMTP, API tokens, ICS feed, web push) meet the completeness bar. The recurring documentation gap is ops-level: webhook delivery lifecycle, mail outbox retry, and web-push operations have no operator notes. The two designed-but-unbuilt surfaces (M365 sign-in, AI provider link) and the in-review BI feed have explicit criteria above so the same bar is applied when they land.
