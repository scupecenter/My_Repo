# Outbound connections: connect to the address just checked

Status: built in this PR. API only, no migration, no table, no permission key, no contract change.

## Why

Outbound calls to an address the system does not control (a webhook, a push service) were checked before the call, but the connection itself resolved the host name again a moment later. A DNS answer changed in between (rebinding) would connect to an address that was never checked.

## What

- `apps/api/src/integrations/net-guard.ts`: a shared guard. `guardedLookup(allowed)` resolves the name itself, applies the address rule to every answer and refuses the connection when any answer fails. `guardedHttpsAgent(allowed)` is the same guard as an `https.Agent` for libraries that take an agent (web-push). `staticHostRefused(rawUrl, allowed)` refuses a literal address or a well-known internal name (`localhost`, `.localhost`, `.local`, `.internal`) at save time, without DNS. A redirect is never followed.
- The webhook sender (`outbound.service.ts`) and the Web Push check (`push.service.ts`) connect through the guard.
- A push subscription whose endpoint is an internal or literal refused address is rejected at subscribe time.

## Reuse

The existing address rule of the outbound service (`isBlockedAddress`) is the one rule the guard applies; nothing about what is allowed changes.

## Tests

API: `test/net-guard.test.ts`, `test/web-push.test.ts`. The API suite runs first in CI (not run locally).
