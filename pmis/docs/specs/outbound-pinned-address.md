# Outbound connections: connect to the address just checked

Status: built in this PR. API only, no migration, no table, no permission key, no contract change.

## Why

Outbound calls to an address the system does not control (a webhook, a Slack/Teams chat webhook, a push service) were checked before the call, but the connection itself resolved the host name again a moment later. A DNS answer changed in between (rebinding) would connect to an address that was never checked. A literal address host skips DNS entirely, and an IPv4-mapped IPv6 literal (`[::ffff:127.0.0.1]`, written by a URL parser as `[::ffff:7f00:1]`) was not recognised as loopback by the address rule.

## What

- `apps/api/src/integrations/net-guard.ts`: a shared guard. `guardedLookup(allowed)` resolves the name itself, applies the address rule to every answer and refuses the connection when any answer fails. `guardedHttpsAgent(allowed)` is the same guard as an `https.Agent` for libraries that take an agent (web-push). `staticHostRefused(rawUrl, allowed)` refuses a literal address or a well-known internal name (`localhost`, `.localhost`, `.local`, `.internal`) at save time, without DNS. A redirect is never followed.
- The webhook sender and the chat sender already pin on main (`outbound.service.ts` resolves, checks every answer and connects through its own pinned lookup). This carrier adds the same protection where it was missing: Web Push (`push.service.ts`) connects through `guardedHttpsAgent`, a push subscription with an internal or literal endpoint is refused at subscribe, and `isBlockedAddress` also blocks the IETF special-purpose range 2001::/23. `postGuarded`/`guardedLookup` in `net-guard.ts` are the shared guard the push agent is built on. `postGuarded` and the agent refuse a literal host the rule forbids before any socket opens, so a push endpoint stored before this check is refused at send time too.
- `isBlockedAddress` judges an IPv6 form that embeds an IPv4 address (mapped, translated, NAT64, 6to4) by the embedded address, covers the non-global ranges, and fails closed on a non-address. A trailing-dot internal name (`localhost.`, `db.internal.`) is refused like the bare name.
- Settings and audit are unchanged and already in place: outbound is off by default (`integrations.outbound_enabled`, migration 0613), its doors need `admin.settings`, a reason and are audited; Web Push is off until its VAPID environment is set. This PR adds no setting, table, key or grant.
- A push subscription whose endpoint is an internal or literal refused address is rejected at subscribe time.

## Reuse

The existing address rule of the outbound service (`isBlockedAddress`) is the one rule the guard applies; nothing about what is allowed changes.

## Tests

API: `test/net-guard.test.ts`, `test/web-push.test.ts`. The API suite runs first in CI (not run locally).
